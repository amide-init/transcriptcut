import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import { getOpenAiApiKey } from "@/lib/settings";
import { findFillerCandidates, MAX_HABIT_PHRASES, normalizeHabitPhrases, type FillerCandidate } from "@/lib/ai/filler-words";
import type { TranscriptSegment, TranscriptWord } from "@transcriptcut/shared/types/transcript";
import type { CutOperation } from "@transcriptcut/shared/types/edit-operation";
import {
  REPEAT_WINDOW_SECONDS,
  UNWANTED_CATEGORIES,
  type CleanupRange,
  type CleanupSpan,
  type CleanupPause,
  type CleanupRepeat,
  type CleanupResult,
  type CleanupTask,
} from "@transcriptcut/shared/types/cleanup";
import { findPauseCandidates, judgeInBatches, liveWords, type PauseCandidate } from "./candidates";
import { validFillerWordIds, validPauses, type PauseVerdict } from "./validate";
import { liveSentences, mergeRepeatGroups, repeatWindows, type LiveSentence, type RepeatGroup } from "./repeats";
import {
  batchParagraphs,
  formatParagraphs,
  unwantedParagraphs,
  validUnwanted,
  type UnwantedParagraph,
  type UnwantedPick,
} from "./unwanted";

/**
 * The cleanup agent: finds filler words, long pauses and repeated takes to
 * cut, for the "Find filler words", "Find long pauses" and "Find repeats"
 * buttons.
 *
 *   START -> discoverHabits -> scan -> judgeFillers  --> validate -> END
 *                                  |-> judgePauses   -/
 *                                  |-> judgeRepeats  -/
 *                                  \-> judgeUnwanted -/
 *
 * Agents reason, tools execute (claude.md section 6): the model nodes
 * (discoverHabits, judgeFillers, judgePauses, judgeRepeats) only name words
 * to look for and pick among candidates by key or sentence number. scan and validate are plain code: they
 * find the candidates in the transcript and turn the model's choices into
 * word ids and times. The result is a proposal -- the user reviews it and
 * applies it as ordinary cut operations.
 */
export const CLEANUP_MODEL = "gpt-6-luna";

// Constructed per run, so a key entered on the setup screen applies at once.
function model() {
  return new ChatOpenAI({
    model: CLEANUP_MODEL,
    apiKey: getOpenAiApiKey(),
    reasoning: { effort: "low" },
    maxRetries: 2,
  });
}

/** Keeps the habit-discovery prompt to a sensible size on very long episodes. */
const MAX_TRANSCRIPT_CHARS = 200_000;

const CleanupState = Annotation.Root({
  // Input
  segments: Annotation<TranscriptSegment[]>,
  words: Annotation<TranscriptWord[]>,
  cuts: Annotation<CutOperation[]>,
  tasks: Annotation<CleanupTask[]>,
  /** Silences measured on the speech track, for pauses word timings hide. */
  audioSilences: Annotation<{ start: number; end: number }[]>,
  /** Only look here (a paragraph's "Clean up" button); unset = the whole transcript. */
  range: Annotation<CleanupRange | undefined>,
  // Built along the way
  habitPhrases: Annotation<string[][]>,
  alwaysFillerIds: Annotation<string[]>,
  fillerCandidates: Annotation<FillerCandidate[]>,
  pauseCandidates: Annotation<PauseCandidate[]>,
  confirmedFillerKeys: Annotation<string[]>,
  pauseVerdicts: Annotation<PauseVerdict[]>,
  sentences: Annotation<LiveSentence[]>,
  repeatGroups: Annotation<RepeatGroup[]>,
  unwantedParagraphs: Annotation<UnwantedParagraph[]>,
  unwantedPicks: Annotation<UnwantedPick[]>,
  // Output
  result: Annotation<CleanupResult>,
});
type State = typeof CleanupState.State;

const wants = (state: State, task: CleanupTask) => state.tasks.includes(task);

function spokenText(words: TranscriptWord[]): string {
  return words
    .map((w) => w.text)
    .join(" ")
    .slice(0, MAX_TRANSCRIPT_CHARS);
}

// --- discoverHabits (model) -------------------------------------------------

const habitsSchema = z.object({ habitPhrases: z.array(z.string()) });

/** Asks for this speaker's own verbal tics, so the scan isn't limited to a fixed list. */
async function discoverHabits(state: State): Promise<Partial<State>> {
  // A one-paragraph run stays quick: habits need the whole transcript to show.
  if (!wants(state, "fillers") || state.range) return { habitPhrases: [] };
  const live = liveWords(state.words, state.cuts);
  if (live.length === 0) return { habitPhrases: [] };

  const out = await model()
    .withStructuredOutput(habitsSchema, { name: "habit_phrases" })
    .invoke([
      [
        "system",
        `You study a spoken transcript to find the speaker's personal verbal tics: words or short phrases (1-3 words) they repeat out of habit that add no meaning and could be deleted, e.g. "right", "you see", "so yeah", "and stuff". These are already handled, so leave them out: um, uh, erm, like, basically, actually, literally, okay, ok, suppose, I suppose, you know, I mean, kind of, sort of. Only list tics that appear several times. Never list names, topic words, or words that usually carry meaning in this transcript. List at most ${MAX_HABIT_PHRASES}, most frequent first; an empty list is fine. Each occurrence is checked in context later, so a phrase being listed doesn't mean every use is removed.`,
      ],
      ["human", `Transcript:\n"""${spokenText(live)}"""`],
    ]);
  return { habitPhrases: normalizeHabitPhrases(out.habitPhrases) };
}

// --- scan (code) ------------------------------------------------------------

/** Whether [start, end) is inside the run's range, if it has one. */
function inRange(state: State, start: number, end: number): boolean {
  return !state.range || (start < state.range.end && end > state.range.start);
}

function scan(state: State): Partial<State> {
  const live = liveWords(state.words, state.cuts).filter((w) => inRange(state, w.start, w.end));
  const fillers = wants(state, "fillers")
    ? findFillerCandidates(live, state.habitPhrases)
    : { alwaysFillerIds: [], candidates: [] };
  return {
    alwaysFillerIds: fillers.alwaysFillerIds,
    fillerCandidates: fillers.candidates,
    pauseCandidates: wants(state, "pauses")
      ? findPauseCandidates(state.words, state.cuts, undefined, state.audioSilences ?? []).filter((p) =>
          inRange(state, p.start, p.end)
        )
      : [],
    sentences: wants(state, "repeats")
      ? liveSentences(state.segments, state.cuts).filter((s) => inRange(state, s.start, s.end))
      : [],
    unwantedParagraphs: wants(state, "unwanted") ? unwantedParagraphs(state.segments, state.cuts, state.range) : [],
  };
}

// --- judgeFillers (model) ---------------------------------------------------

const fillerVerdictSchema = z.object({ fillerCandidateKeys: z.array(z.string()) });

async function judgeFillers(state: State): Promise<Partial<State>> {
  const habits = state.habitPhrases.map((p) => p.join(" "));
  const confirmedFillerKeys = await judgeInBatches(state.fillerCandidates, async (candidates) => {
    const out = await model()
      .withStructuredOutput(fillerVerdictSchema, { name: "filler_verdicts" })
      .invoke([
        [
          "system",
          "You identify filler words and disfluencies in a spoken-word transcript that can be deleted without changing its meaning. Each candidate shows the word/phrase in question marked with [[double brackets]] inside its local context; judge only that marked span in its own context. Some candidates are marked as a STUTTER: the speaker said the same word(s) twice in a row ('[[the]] the', '[[so what we]] so what we did'); the marked span is the first take. Flag a stutter when it is a stumble or restart; keep it when the repetition is deliberate emphasis or grammar ('very very', 'no, no', 'that that', 'had had'). Only flag genuine fillers. Never flag a candidate that carries real meaning: 'like' as a verb ('I really [[like]] how it turned out') or a comparison ('it looks [[like]] rain'); 'you know' introducing a real fact; 'basically' meaningfully summarizing; 'actually'/'literally' for genuine emphasis or correction. 'Okay'/'ok' is filler when it is a verbal tic: opening or transitioning ('[[Okay]], so today we...'), or repeated ('okay [[okay]]'); keep it when it means something: a predicate or question ('is that [[okay]]?', 'it's [[okay]]'), or a real answer agreeing to something. 'I suppose' is filler when it is an empty hedge ('and that's, [[I suppose]], the main point'); keep 'suppose' when it introduces a hypothetical ('[[suppose]] we ship it') or is a real statement of belief." +
            (habits.length > 0
              ? ` This speaker also has these habits: ${habits.map((h) => `'${h}'`).join(", ")}. Flag them only where they are the habit, not where they carry meaning.`
              : ""),
        ],
        [
          "human",
          `Candidates:\n${candidates.map((c) => `${c.key}${c.kind === "stutter" ? " (STUTTER)" : ""}: ${c.context}`).join("\n")}\n\nList only the keys whose [[marked span]] is a true filler, safe to delete.`,
        ],
      ]);
    return out.fillerCandidateKeys;
  });
  return { confirmedFillerKeys };
}

// --- judgePauses (model) ----------------------------------------------------

const pauseVerdictSchema = z.object({
  pauses: z.array(
    z.object({
      key: z.string(),
      action: z.enum(["remove", "shorten", "keep"]),
      reason: z.string(),
    })
  ),
});

async function judgePauses(state: State): Promise<Partial<State>> {
  const pauseVerdicts = await judgeInBatches(state.pauseCandidates, async (candidates) => {
    const out = await model()
      .withStructuredOutput(pauseVerdictSchema, { name: "pause_verdicts" })
      .invoke([
        [
          "system",
          "You are a podcast editor deciding what to do with each long silence in a recording. Each pause is shown as ⟨pause N s⟩ between the words around it. Choose:\n- remove: dead air that adds nothing -- hesitating mid-sentence, searching for a word, a technical gap, waiting before restarting.\n- shorten: a natural pause between sentences or thoughts that is just too long; a short breath is left in.\n- keep: a deliberate beat that helps the listener -- a dramatic pause before a reveal or punchline, letting a strong point land, a likely laugh or reaction, an emotional moment.\nWhen unsure, choose shorten. Give every pause a verdict and a short reason.",
        ],
        [
          "human",
          `Pauses:\n${candidates.map((c) => `${c.key}: ${c.context}`).join("\n")}`,
        ],
      ]);
    return out.pauses;
  });
  return { pauseVerdicts };
}

// --- judgeRepeats (model) --------------------------------------------------

const repeatSchema = z.object({
  groups: z.array(
    z.object({
      sentences: z.array(z.number().int()),
      keep: z.number().int(),
      reason: z.string(),
    })
  ),
});

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  return `${m}:${String(Math.floor(seconds - m * 60)).padStart(2, "0")}`;
}

/**
 * One model call per overlapping stretch (repeats.ts#repeatWindows), so
 * every pair of sentences close enough to count is seen together; the
 * stretches run in parallel and their groups are merged in validate.
 */
async function judgeRepeats(state: State): Promise<Partial<State>> {
  const stretches = repeatWindows(state.sentences);
  const repeatGroups = await judgeInBatches(stretches, async ([stretch]) => {
    const out = await model()
      .withStructuredOutput(repeatSchema, { name: "repeat_groups" })
      .invoke([
        [
          "system",
          `You are an editor removing repeated takes from a spoken recording. Find sentences that repeat the same content as another sentence close by: the speaker restarting a line, a retake after a stumble, or making the same point twice in a row. Same meaning counts even when the wording differs -- they don't have to match word for word. Only group sentences that start within ${REPEAT_WINDOW_SECONDS} seconds of each other (see the timestamps). Do not group sentences that only share a topic, build on each other, answer each other, or where the later one adds anything new -- only group them if cutting all but one loses nothing. For each group, keep the most complete and fluent take; if they are equally good, keep the last one. Most stretches have no repeats; an empty list is the usual answer.`,
        ],
        [
          "human",
          `Sentences, as [number] time text:\n${stretch.map((s) => `[${s.index}] ${clock(s.start)} ${s.text}`).join("\n")}\n\nReturn the groups of sentence numbers that repeat each other, each with the number to keep and a short reason.`,
        ],
      ]);
    return out.groups;
  }, 1);
  return { repeatGroups };
}

// --- judgeUnwanted (model) ------------------------------------------------

const unwantedSchema = z.object({
  picks: z.array(
    z.object({
      paragraph: z.number().int(),
      from: z.number().int(),
      to: z.number().int(),
      category: z.enum(UNWANTED_CATEGORIES),
      reason: z.string(),
    })
  ),
});

/**
 * Reads whole paragraphs, so it can see what a word list can't: an
 * apology to the recording, the botched words a restart abandons, talk
 * about the recording itself, swearing. One call per batch of paragraphs.
 */
async function judgeUnwanted(state: State): Promise<Partial<State>> {
  const unwantedPicks = await judgeInBatches(
    batchParagraphs(state.unwantedParagraphs),
    async ([paragraphs]) => {
      const out = await model()
        .withStructuredOutput(unwantedSchema, { name: "unwanted_spans" })
        .invoke([
          [
            "system",
            `You are a video editor cleaning up a spoken recording so the finished video sounds clean. You get numbered paragraphs of its transcript, each word numbered as [n]. Point at stretches of words that should not be in the final video:
- mistake: the speaker apologising for or correcting their own delivery ("sorry, sorry", "oops", "wait, no", "let me say that again", "let me start over", "hang on, let me rephrase"), together with the botched words they abandon right before restarting -- but never the corrected version that follows. Keep a real apology to a person or the audience ("sorry to hear that", "sorry for the late upload").
- production: talk about making the recording rather than its content ("are we recording?", "can you hear me?", "cut that out", "let me check my notes", "one second", "is this thing on?").
- profanity: swear words and slurs -- just the word or short phrase, not the sentence around it.
Leave ordinary filler words (um, uh, like, you know) and a single repeated word ("the the") alone: they are handled separately. Never flag content just because it is weak, off topic or informal. Each pick gives the paragraph number, the first and last word numbers (inclusive), a category and a short reason. When unsure, leave it out. Most paragraphs need nothing; an empty list is the usual answer.`,
          ],
          ["human", `Paragraphs:\n\n${formatParagraphs(paragraphs)}`],
        ]);
      return out.picks;
    },
    1
  );
  return { unwantedPicks };
}

// --- validate (code) --------------------------------------------------------

function validate(state: State): Partial<State> {
  const fillerWordIds = wants(state, "fillers")
    ? validFillerWordIds(state.words, state.alwaysFillerIds, state.fillerCandidates, state.confirmedFillerKeys ?? [])
    : null;
  const pauses: CleanupPause[] | null = wants(state, "pauses")
    ? validPauses(state.pauseCandidates, state.pauseVerdicts ?? [])
    : null;
  const repeats: CleanupRepeat[] | null = wants(state, "repeats")
    ? mergeRepeatGroups(state.sentences, state.repeatGroups ?? [])
    : null;
  const unwanted: CleanupSpan[] | null = wants(state, "unwanted")
    ? validUnwanted(state.unwantedParagraphs, state.unwantedPicks ?? [])
    : null;
  return { result: { fillerWordIds, pauses, repeats, unwanted, habitPhrases: state.habitPhrases.map((p) => p.join(" ")) } };
}

const cleanupGraph = new StateGraph(CleanupState)
  .addNode("discoverHabits", discoverHabits)
  .addNode("scan", scan)
  .addNode("judgeFillers", judgeFillers)
  .addNode("judgePauses", judgePauses)
  .addNode("judgeRepeats", judgeRepeats)
  .addNode("judgeUnwanted", judgeUnwanted)
  .addNode("validate", validate)
  .addEdge(START, "discoverHabits")
  .addEdge("discoverHabits", "scan")
  // The judges run in parallel; each has nothing to do when its task wasn't asked for.
  .addEdge("scan", "judgeFillers")
  .addEdge("scan", "judgePauses")
  .addEdge("scan", "judgeRepeats")
  .addEdge("scan", "judgeUnwanted")
  .addEdge(["judgeFillers", "judgePauses", "judgeRepeats", "judgeUnwanted"], "validate")
  .addEdge("validate", END)
  .compile();

export async function runCleanupAgent(input: {
  segments: TranscriptSegment[];
  cuts: CutOperation[];
  tasks: CleanupTask[];
  audioSilences?: { start: number; end: number }[];
  range?: CleanupRange;
}): Promise<CleanupResult> {
  const state = await cleanupGraph.invoke({ ...input, words: input.segments.flatMap((s) => s.words) });
  return state.result;
}
