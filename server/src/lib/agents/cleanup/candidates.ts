import type { TranscriptWord } from "@transcriptcut/shared/types/transcript";
import type { CutOperation } from "@transcriptcut/shared/types/edit-operation";
import { cutsOverlapping, isWordCut } from "@transcriptcut/shared/timeline/cuts";
import { DEFAULT_SILENCE_THRESHOLD } from "@transcriptcut/shared/timeline/silence";

/**
 * Deterministic tools the cleanup agent's graph calls before and after the
 * model: what is still in the edit, which pauses are worth judging, and
 * the context each one is judged in.
 */

/** Words still in the edit, in order -- already-cut speech isn't judged again. */
export function liveWords(words: TranscriptWord[], cuts: CutOperation[]): TranscriptWord[] {
  return words.filter((w) => !isWordCut(w.start, w.end, cuts));
}

export type PauseCandidate = {
  key: string;
  start: number;
  end: number;
  /** "...words before ⟨pause 2.4s⟩ words after..." */
  context: string;
};

const PAUSE_CONTEXT_WORDS = 10;

function pauseContext(words: TranscriptWord[], i: number, seconds: number): string {
  const before = words.slice(Math.max(0, i + 1 - PAUSE_CONTEXT_WORDS), i + 1).map((w) => w.text);
  const after = words.slice(i + 1, i + 1 + PAUSE_CONTEXT_WORDS).map((w) => w.text);
  return `…${before.join(" ")} ⟨pause ${seconds.toFixed(1)}s⟩ ${after.join(" ")}…`;
}

/** Audio silences are trimmed this much at each end, so a cut never clips a word's soft edge. */
const AUDIO_SILENCE_MARGIN = 0.05;

/**
 * Gaps between consecutive words at least `threshold` long, skipping any a
 * cut already touches (its length no longer means anything). `words` is
 * the whole transcript in order: gaps are measured in source time, so
 * removing cut words first would merge speech on both sides of a cut into
 * one false pause.
 *
 * `audioSilences` (ffmpeg silencedetect on the speech track) add the
 * pauses word timings hide: Whisper often stretches a word over the
 * silence after it, so the gap between words looks short. Such a silence
 * counts if it's long enough, isn't already a word gap, and has no whole
 * word inside it (that would be quiet speech, not a pause).
 */
export function findPauseCandidates(
  words: TranscriptWord[],
  cuts: CutOperation[],
  threshold: number = DEFAULT_SILENCE_THRESHOLD,
  audioSilences: { start: number; end: number }[] = []
): PauseCandidate[] {
  const found: Omit<PauseCandidate, "key">[] = [];
  for (let i = 0; i < words.length - 1; i++) {
    const start = words[i].end;
    const end = words[i + 1].start;
    if (end - start < threshold || cutsOverlapping(start, end, cuts).length > 0) continue;
    found.push({ start, end, context: pauseContext(words, i, end - start) });
  }

  const wordGaps = [...found];
  for (const silence of audioSilences) {
    const start = silence.start + AUDIO_SILENCE_MARGIN;
    const end = silence.end - AUDIO_SILENCE_MARGIN;
    if (end - start < threshold || cutsOverlapping(start, end, cuts).length > 0) continue;
    if (wordGaps.some((g) => g.start < end && g.end > start)) continue;
    if (words.some((w) => w.start >= start && w.end <= end)) continue;
    // The last word that starts before the silence: the pause sits after it.
    let i = -1;
    while (i + 1 < words.length && words[i + 1].start < start) i++;
    if (i < 0 || i >= words.length - 1) continue;
    found.push({ start, end, context: pauseContext(words, i, end - start) });
  }

  return found.sort((a, b) => a.start - b.start).map((c, i) => ({ key: `p${i}`, ...c }));
}

/** Candidates per model call: long lists make the model less careful and likelier to skip keys. */
export const JUDGE_BATCH_SIZE = 80;

export function batch<T>(items: T[], size = JUDGE_BATCH_SIZE): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

/** Model calls in flight at once, so a long episode doesn't trip the API's rate limit. */
export const MAX_PARALLEL_CALLS = 6;

/**
 * Runs one model call per batch, up to MAX_PARALLEL_CALLS at a time. A
 * failed batch doesn't throw away the others; only if every batch failed
 * does the run fail.
 */
export async function judgeInBatches<T, R>(
  items: T[],
  judge: (batch: T[]) => Promise<R[]>,
  size = JUDGE_BATCH_SIZE
): Promise<R[]> {
  if (items.length === 0) return [];
  const batches = batch(items, size);
  const results: PromiseSettledResult<R[]>[] = new Array(batches.length);
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const i = next++;
      results[i] = await judge(batches[i]).then(
        (value) => ({ status: "fulfilled", value }) as const,
        (reason) => ({ status: "rejected", reason }) as const
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_CALLS, batches.length) }, worker));
  if (results.every((r) => r.status === "rejected")) throw (results[0] as PromiseRejectedResult).reason;
  return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}
