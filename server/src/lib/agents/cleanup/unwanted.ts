import type { TranscriptSegment, TranscriptWord } from "@transcriptcut/shared/types/transcript";
import type { CutOperation } from "@transcriptcut/shared/types/edit-operation";
import type { CleanupRange, CleanupSpan, UnwantedCategory } from "@transcriptcut/shared/types/cleanup";
import { groupIntoParagraphs } from "@transcriptcut/shared/timeline/paragraphs";
import { isWordCut } from "@transcriptcut/shared/timeline/cuts";

/**
 * Tools for the cleanup agent's "unwanted" task: the model reads whole
 * paragraphs (the same ones the editor shows) and points at stretches to
 * cut by word number. Everything else -- which words those are, their
 * times, whether a pick makes sense -- is decided here.
 */

/** A paragraph as the model sees it: its live words, numbered from 0. */
export type UnwantedParagraph = { index: number; words: TranscriptWord[] };

/** The model's answer: words `from`..`to` (inclusive) of paragraph `paragraph`. */
export type UnwantedPick = { paragraph: number; from: number; to: number; category: UnwantedCategory; reason: string };

/** Words per model call: enough context to see a mistake and its retake, small enough to stay careful. */
export const UNWANTED_BATCH_WORDS = 600;
/** A pick longer than this is more likely a misread than a mistake; it's dropped. */
export const MAX_UNWANTED_WORDS = 40;

/**
 * The transcript's paragraphs with cut words left out, numbered across the
 * whole transcript. With a range, only paragraphs that overlap it.
 */
export function unwantedParagraphs(
  segments: TranscriptSegment[],
  cuts: CutOperation[],
  range?: CleanupRange
): UnwantedParagraph[] {
  return groupIntoParagraphs(segments)
    .map((p, index) => ({
      index,
      start: p.start,
      end: p.end,
      words: p.sentences.flatMap((s) => s.words).filter((w) => !isWordCut(w.start, w.end, cuts)),
    }))
    .filter((p) => p.words.length > 0 && (!range || (p.start < range.end && p.end > range.start)))
    .map(({ index, words }) => ({
      index,
      // Only the plain word fields: `display` stays an editor concern.
      words: words.map(({ id, text, start, end }) => ({ id, text, start, end })),
    }));
}

/** Groups paragraphs into model calls of about UNWANTED_BATCH_WORDS words, never splitting one. */
export function batchParagraphs(paragraphs: UnwantedParagraph[], maxWords = UNWANTED_BATCH_WORDS): UnwantedParagraph[][] {
  const batches: UnwantedParagraph[][] = [];
  let current: UnwantedParagraph[] = [];
  let count = 0;
  for (const p of paragraphs) {
    if (current.length > 0 && count + p.words.length > maxWords) {
      batches.push(current);
      current = [];
      count = 0;
    }
    current.push(p);
    count += p.words.length;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/** "P4: [0]Sorry [1]sorry [2]let [3]me ..." -- numbered so the model never has to quote or count. */
export function formatParagraphs(paragraphs: UnwantedParagraph[]): string {
  return paragraphs.map((p) => `P${p.index}: ${p.words.map((w, i) => `[${i}]${w.text}`).join(" ")}`).join("\n\n");
}

/**
 * Turns the model's picks into spans of real words. Picks naming an unknown
 * paragraph, words out of range, backwards ranges or overlong stretches are
 * dropped; overlapping picks are merged (the first one's label wins).
 */
export function validUnwanted(paragraphs: UnwantedParagraph[], picks: UnwantedPick[]): CleanupSpan[] {
  const byIndex = new Map(paragraphs.map((p) => [p.index, p]));
  const spans: (CleanupSpan & { order: number })[] = [];
  for (const pick of picks) {
    const paragraph = byIndex.get(pick.paragraph);
    if (!paragraph) continue;
    const { from, to } = pick;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= paragraph.words.length) continue;
    if (to - from + 1 > MAX_UNWANTED_WORDS) continue;
    const words = paragraph.words.slice(from, to + 1);
    spans.push({
      wordIds: words.map((w) => w.id),
      start: words[0].start,
      end: words[words.length - 1].end,
      text: words.map((w) => w.text).join(" "),
      category: pick.category,
      reason: pick.reason.slice(0, 200),
      order: spans.length,
    });
  }

  spans.sort((a, b) => a.start - b.start || a.order - b.order);
  const wordById = new Map(paragraphs.flatMap((p) => p.words.map((w) => [w.id, w] as const)));
  const merged: CleanupSpan[] = [];
  for (const { order: _order, ...span } of spans) {
    const last = merged[merged.length - 1];
    if (last && span.start < last.end) {
      // Overlapping picks become one span over every word either named, in order.
      const ids = [...new Set([...last.wordIds, ...span.wordIds])]
        .map((id) => wordById.get(id)!)
        .sort((a, b) => a.start - b.start);
      last.wordIds = ids.map((w) => w.id);
      last.text = ids.map((w) => w.text).join(" ");
      last.end = Math.max(last.end, span.end);
    } else {
      merged.push(span);
    }
  }
  return merged;
}
