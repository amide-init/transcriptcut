import type { TranscriptSegment } from "@transcriptcut/shared/types/transcript";
import type { CutOperation } from "@transcriptcut/shared/types/edit-operation";
import { isWordCut } from "@transcriptcut/shared/timeline/cuts";
import { splitIntoSentences } from "@transcriptcut/shared/timeline/sentences";
import { REPEAT_WINDOW_SECONDS, type CleanupRepeat } from "@transcriptcut/shared/types/cleanup";

/**
 * Deterministic halves of repeated-take detection. The model only groups
 * sentence numbers; which sentences exist, how far apart they are and
 * what gets cut are all decided here.
 */

export type LiveSentence = {
  index: number;
  start: number;
  end: number;
  text: string;
  wordIds: string[];
};

/**
 * Sentences with the words still in the edit, numbered in order. A
 * sentence whose words are all cut is gone; a partly cut one keeps only
 * what's left, so the model judges what the listener actually hears.
 */
export function liveSentences(segments: TranscriptSegment[], cuts: CutOperation[]): LiveSentence[] {
  const out: LiveSentence[] = [];
  for (const segment of segments) {
    for (const sentence of splitIntoSentences(segment)) {
      const words = sentence.words.filter((w) => !isWordCut(w.start, w.end, cuts));
      if (words.length === 0) continue;
      out.push({
        index: out.length,
        start: words[0].start,
        end: words[words.length - 1].end,
        text: words.map((w) => w.text).join(" "),
        wordIds: words.map((w) => w.id),
      });
    }
  }
  return out;
}

/**
 * Overlapping stretches, each two windows long and starting one window
 * apart, so any two sentences starting within `window` seconds of each
 * other are shown to the model together at least once. Stretches with
 * fewer than two sentences have nothing to compare and are skipped.
 */
export function repeatWindows(sentences: LiveSentence[], window = REPEAT_WINDOW_SECONDS): LiveSentence[][] {
  if (sentences.length < 2) return [];
  const last = sentences[sentences.length - 1].start;
  const stretches: LiveSentence[][] = [];
  for (let from = 0; from <= last; from += window) {
    const stretch = sentences.filter((s) => s.start >= from && s.start < from + 2 * window);
    if (stretch.length >= 2) stretches.push(stretch);
  }
  return stretches;
}

export type RepeatGroup = { sentences: number[]; keep: number; reason: string };

/**
 * Turns the model's groups (from every stretch) into repeats to cut:
 *  - unknown sentence numbers are dropped, and the kept take must be in its group;
 *  - groups that share a sentence (overlapping stretches) are merged;
 *  - when stretches disagree on the take to keep, the latest one wins
 *    (speakers usually redo a line until it's right);
 *  - a sentence is only cut if it starts within `window` seconds of the
 *    kept take, however the model grouped it.
 */
export function mergeRepeatGroups(
  sentences: LiveSentence[],
  groups: RepeatGroup[],
  window = REPEAT_WINDOW_SECONDS
): CleanupRepeat[] {
  const byIndex = new Map(sentences.map((s) => [s.index, s]));

  const parent = new Map<number, number>();
  const find = (i: number): number => {
    while (parent.get(i) !== i) i = parent.get(i)!;
    return i;
  };
  const union = (a: number, b: number) => parent.set(find(a), find(b));
  const keepVotes = new Set<number>();
  const reasons = new Map<number, string>();

  for (const group of groups) {
    const members = [...new Set(group.sentences)].filter((i) => byIndex.has(i));
    if (members.length < 2 || !members.includes(group.keep)) continue;
    for (const i of members) if (!parent.has(i)) parent.set(i, i);
    for (const i of members) union(i, group.keep);
    keepVotes.add(group.keep);
    if (!reasons.has(group.keep)) reasons.set(group.keep, group.reason);
  }

  const components = new Map<number, number[]>();
  for (const i of parent.keys()) {
    const root = find(i);
    components.set(root, [...(components.get(root) ?? []), i]);
  }

  const repeats: CleanupRepeat[] = [];
  for (const members of components.values()) {
    members.sort((a, b) => a - b);
    const keptIndex = members.filter((i) => keepVotes.has(i)).at(-1)!;
    const kept = byIndex.get(keptIndex)!;
    const removed = members
      .filter((i) => i !== keptIndex)
      .map((i) => byIndex.get(i)!)
      .filter((s) => Math.abs(s.start - kept.start) <= window);
    if (removed.length === 0) continue;
    const reason = members.map((i) => reasons.get(i)).find(Boolean) ?? "";
    repeats.push({
      kept: { start: kept.start, end: kept.end, text: kept.text },
      removed: removed.map((s) => ({ start: s.start, end: s.end, text: s.text, wordIds: s.wordIds })),
      reason: reason.slice(0, 200),
    });
  }
  return repeats.sort((a, b) => a.kept.start - b.kept.start);
}
