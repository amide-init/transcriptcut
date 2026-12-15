import type { TranscriptWord } from "../types/transcript";
import { padCutStart } from "./cuts";

/**
 * The words from one id to another, inclusive and in transcript order,
 * whichever way round they were given (a drag can run backwards). Empty if
 * either id is unknown.
 */
export function wordsBetween(allWords: TranscriptWord[], fromId: string, toId: string): TranscriptWord[] {
  const from = allWords.findIndex((w) => w.id === fromId);
  const to = allWords.findIndex((w) => w.id === toId);
  if (from === -1 || to === -1) return [];
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  return allWords.slice(lo, hi + 1);
}

/**
 * The cut that removes a contiguous run of words: from just before the
 * first (padded into the silence before it, see padCutStart) to the end of
 * the last. Null for no words.
 */
export function cutForWords(
  words: TranscriptWord[],
  allWords: TranscriptWord[]
): { start: number; end: number } | null {
  if (words.length === 0) return null;
  return { start: padCutStart(words[0].start, allWords), end: words[words.length - 1].end };
}

/** Pauses at least this long are marked in the transcript. */
export const PAUSE_MARKER_SECONDS = 1;
/** Shortening a pause from the transcript leaves this much silence. */
export const SHORTENED_PAUSE_SECONDS = 0.3;

/** The range to cut so a pause from `start` to `end` keeps SHORTENED_PAUSE_SECONDS, centred. */
export function shortenPauseCut(start: number, end: number): { start: number; end: number } | null {
  const excess = end - start - SHORTENED_PAUSE_SECONDS;
  if (excess <= 0) return null;
  const keep = SHORTENED_PAUSE_SECONDS / 2;
  return { start: start + keep, end: end - keep };
}
