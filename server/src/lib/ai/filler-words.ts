import type { TranscriptWord } from "@transcriptcut/shared/types/transcript";

/**
 * The deterministic half of filler-word detection, used as a tool by the
 * cleanup agent (lib/agents/cleanup): it finds the words that might be
 * filler, and the agent's model judges each one in its context. The model
 * never picks words itself -- it can only confirm candidates found here --
 * so it can't flag a word that isn't in the transcript.
 */

// Almost never meaningful on their own -- flagged without asking the model.
const ALWAYS_FILLER = new Set(["um", "umm", "uh", "uhh", "erm"]);

// Multi-word phrases that are often, but not always, filler -- need context.
// Phrases are matched before single words, so "I suppose" is cut whole.
const CONTEXT_PHRASES = ["you know", "i mean", "kind of", "sort of", "i suppose"];

// Single words that are often, but not always, filler -- need context.
// Deliberately a short list: words like "so"/"well"/"right"/"just" are too
// often structurally meaningful to guess at (claude.md section 27's explicit
// warning). The agent can add a speaker's own habits on top of these.
// "okay"/"ok" and "suppose" are common verbal tics ("Okay, so...", "okay
// okay") but also carry meaning ("is that okay?", "suppose we..."), so the
// model decides. "supposed" normalizes to itself and is never a candidate.
const CONTEXT_SINGLE = ["like", "basically", "actually", "literally", "okay", "ok", "suppose"];

/** At most this many speaker-specific habit phrases are added per run. */
export const MAX_HABIT_PHRASES = 10;
const MAX_HABIT_WORDS = 3;

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z']/g, "");
}

/**
 * Turns the model's suggested habit phrases into word lists the scan can
 * match: lower-case, punctuation dropped, 1-3 words, no duplicates, and
 * nothing already on the built-in lists.
 */
export function normalizeHabitPhrases(phrases: string[]): string[][] {
  const builtIn = new Set([...ALWAYS_FILLER, ...CONTEXT_PHRASES, ...CONTEXT_SINGLE]);
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const phrase of phrases) {
    const words = phrase.split(/\s+/).map(normalize).filter(Boolean);
    if (words.length === 0 || words.length > MAX_HABIT_WORDS) continue;
    const key = words.join(" ");
    if (builtIn.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(words);
    if (out.length === MAX_HABIT_PHRASES) break;
  }
  return out;
}

export type FillerCandidate = {
  key: string;
  /** "stutter": the speaker said the same words twice in a row, and this is the first take. */
  kind: "filler" | "stutter";
  wordIds: string[];
  text: string;
  /** Local context with the candidate span marked, e.g. "...I really [[like]] how it turned..." */
  context: string;
};

const CONTEXT_WINDOW = 4;

/** Restarts this long (in words) are looked for: "so what we -- so what we did". */
const MAX_RESTART_WORDS = 4;
/** A restart has to begin again within this many seconds to count as a stumble. */
const MAX_RESTART_SECONDS = 4;

/**
 * How many words starting at `i` are said again straight after (a stutter
 * "the the", or a restart "so what we so what we did"), longest first; 0
 * if none. Only the first take is ever a candidate -- the second one is
 * the one the sentence carries on from.
 */
export function restartLength(words: TranscriptWord[], i: number): number {
  for (let n = MAX_RESTART_WORDS; n >= 1; n--) {
    if (i + 2 * n > words.length) continue;
    if (words[i + n].start - words[i].start > MAX_RESTART_SECONDS) continue;
    let same = true;
    for (let j = 0; j < n && same; j++) {
      const a = normalize(words[i + j].text);
      same = a.length > 0 && a === normalize(words[i + n + j].text);
    }
    if (same) return n;
  }
  return 0;
}

/**
 * A few words of context is not just helpful, it's required: when the same
 * word (e.g. "like") appears more than once, a candidate list with no
 * context forces the model to count occurrences in the full transcript to
 * figure out which "like" is which. Anchoring each candidate to its own
 * local context removes that ambiguity entirely.
 */
function buildContext(words: TranscriptWord[], startIdx: number, endIdx: number): string {
  const before = words.slice(Math.max(0, startIdx - CONTEXT_WINDOW), startIdx).map((w) => w.text);
  const span = words.slice(startIdx, endIdx).map((w) => w.text);
  const after = words.slice(endIdx, endIdx + CONTEXT_WINDOW).map((w) => w.text);
  const prefix = startIdx - CONTEXT_WINDOW > 0 ? "…" : "";
  const suffix = endIdx + CONTEXT_WINDOW < words.length ? "…" : "";
  return `${prefix}${[...before, `[[${span.join(" ")}]]`, ...after].join(" ")}${suffix}`;
}

/**
 * Words that are always filler, plus the context-dependent candidates the
 * model has to judge. `words` is the speech still in the edit, in order;
 * `habitPhrases` come from normalizeHabitPhrases. Keys are unique across
 * the whole scan, so batches never collide.
 */
export function findFillerCandidates(
  words: TranscriptWord[],
  habitPhrases: string[][] = []
): { alwaysFillerIds: string[]; candidates: FillerCandidate[] } {
  // Longest first, so a habit like "you know what" wins over "you know".
  const phrases = [...CONTEXT_PHRASES.map((p) => p.split(" ")), ...habitPhrases.filter((p) => p.length > 1)].sort(
    (a, b) => b.length - a.length
  );
  const singles = new Set([...CONTEXT_SINGLE, ...habitPhrases.filter((p) => p.length === 1).map((p) => p[0])]);

  const alwaysFillerIds: string[] = [];
  const candidates: FillerCandidate[] = [];
  const add = (start: number, end: number, text: string, kind: FillerCandidate["kind"] = "filler") =>
    candidates.push({
      key: `f${candidates.length}`,
      kind,
      wordIds: words.slice(start, end).map((w) => w.id),
      text,
      context: buildContext(words, start, end),
    });

  for (let i = 0; i < words.length; i++) {
    const norm = normalize(words[i].text);

    if (ALWAYS_FILLER.has(norm)) {
      alwaysFillerIds.push(words[i].id);
      continue;
    }

    const restart = restartLength(words, i);
    if (restart > 0) {
      add(i, i + restart, words.slice(i, i + restart).map((w) => w.text).join(" "), "stutter");
      // The repeat itself is the kept take; scanning resumes there.
      i += restart - 1;
      continue;
    }

    const phrase = phrases.find(
      (p) => i + p.length <= words.length && p.every((pw, j) => normalize(words[i + j].text) === pw)
    );
    if (phrase) {
      add(i, i + phrase.length, phrase.join(" "));
      // Skip the phrase's other words, so "I suppose" isn't also a lone "suppose".
      i += phrase.length - 1;
      continue;
    }

    if (singles.has(norm)) add(i, i + 1, words[i].text);
  }

  return { alwaysFillerIds, candidates };
}
