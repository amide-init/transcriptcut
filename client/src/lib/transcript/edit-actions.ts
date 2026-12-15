import { cutsOf, cutsOverlapping, isWordCut } from "@transcriptcut/shared/timeline/cuts";
import { cutForWords, wordsBetween } from "@transcriptcut/shared/timeline/word-range";
import type { TranscriptWord } from "@transcriptcut/shared/types/transcript";
import { useTimelineStore } from "@/stores/timeline-store";
import { useTranscriptStore } from "@/stores/transcript-store";

/**
 * Transcript editing actions shared by the transcript's buttons and the
 * keyboard (useEditorShortcuts): they read the stores when called, so a
 * key handler never works on stale state.
 */

function allWords(): TranscriptWord[] {
  return useTranscriptStore.getState().transcript?.segments.flatMap((s) => s.words) ?? [];
}

function selectedWords(words: TranscriptWord[]): TranscriptWord[] {
  const ids = useTranscriptStore.getState().selectedWordIds;
  if (ids.length === 0) return [];
  return wordsBetween(words, ids[0], ids[ids.length - 1]);
}

/** Cuts the selected words as one undo step. False if nothing was selected. */
export function deleteSelection(): boolean {
  const words = allWords();
  const cut = cutForWords(selectedWords(words), words);
  if (!cut) return false;
  useTimelineStore.getState().addCut(cut.start, cut.end, "transcript edit");
  useTranscriptStore.getState().clearSelection();
  // Leave a cursor where the selection ended, as a text editor does.
  const native = window.getSelection();
  if (native && !native.isCollapsed) native.collapseToEnd();
  return true;
}

/** Whether any of the selected words is already cut. */
export function selectionHasCuts(): boolean {
  const cuts = cutsOf(useTimelineStore.getState().operations);
  return selectedWords(allWords()).some((w) => isWordCut(w.start, w.end, cuts));
}

/** Brings back every cut that touches the selection, as one undo step. */
export function restoreSelection(): void {
  const selected = selectedWords(allWords());
  if (selected.length === 0) return;
  restoreRange(selected[0].start, selected[selected.length - 1].end);
  useTranscriptStore.getState().clearSelection();
}

/**
 * Restores whatever cut(s) overlap [start, end). A cut is one range, not a
 * set of words, so restoring a word inside a bigger cut restores that whole cut.
 */
export function restoreRange(start: number, end: number): void {
  const { operations, removeOperations } = useTimelineStore.getState();
  const overlapping = cutsOverlapping(start, end, cutsOf(operations));
  if (overlapping.length > 0) removeOperations(overlapping.map((c) => c.id));
}

/**
 * Backspace with only a cursor: cuts the last word still in the edit before
 * the cursor (Delete: the one at it), and moves the cursor there, so
 * repeated presses keep eating backwards like a text editor.
 */
export function deleteAtCaret(direction: "backward" | "forward"): boolean {
  const { caretWordId, setCaret } = useTranscriptStore.getState();
  if (!caretWordId) return false;
  const words = allWords();
  const cuts = cutsOf(useTimelineStore.getState().operations);
  const at = words.findIndex((w) => w.id === caretWordId);
  if (at === -1) return false;

  const step = direction === "backward" ? -1 : 1;
  let i = direction === "backward" ? at - 1 : at;
  while (i >= 0 && i < words.length && isWordCut(words[i].start, words[i].end, cuts)) i += step;
  const target = words[i];
  if (!target) return false;

  const cut = cutForWords([target], words)!;
  useTimelineStore.getState().addCut(cut.start, cut.end, "transcript edit");
  // Forward keeps the cursor before the next word; backward leaves it where it was.
  if (direction === "forward") setCaret(words[i + 1]?.id ?? caretWordId);
  return true;
}
