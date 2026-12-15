import { useEffect } from "react";
import { usePlayerStore } from "@/stores/player-store";
import { useTimelineStore } from "@/stores/timeline-store";
import { useTranscriptStore } from "@/stores/transcript-store";
import { useScenes } from "@/lib/timeline/useScenes";
import { gapBefore } from "@/lib/timeline/scenes";
import { deleteAtCaret, deleteSelection } from "@/lib/transcript/edit-actions";

/** The transcript's own text surface: editable for the cursor and selection, but its keys are ours. */
function inTranscript(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("[data-transcript-editor]") !== null;
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return true;
  return target.isContentEditable && !inTranscript(target);
}

/**
 * Editor-wide keys: S splits a scene at the playhead, / splits right
 * before the transcript's cursor word (or at the playhead with no cursor),
 * Cmd/Ctrl+Z undoes, Shift+Cmd/Ctrl+Z redoes. In the transcript,
 * Backspace/Delete cut the selection (or the word beside the cursor) and
 * Esc clears it; the cursor itself moves natively (it's contenteditable).
 */
export function useEditorShortcuts() {
  const undo = useTimelineStore((s) => s.undo);
  const redo = useTimelineStore((s) => s.redo);
  const { splitAt } = useScenes();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (!mod && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        splitAt(usePlayerStore.getState().currentTime);
      } else if (!mod && !e.altKey && e.key === "/") {
        // No shiftKey check: on some layouts "/" is itself a shifted key.
        e.preventDefault();
        const { transcript, caretWordId, setCaret, clearSelection } = useTranscriptStore.getState();
        const words = transcript?.segments.flatMap((s) => s.words) ?? [];
        const word = words.find((w) => w.id === caretWordId);
        splitAt(word ? gapBefore(word.start, words) : usePlayerStore.getState().currentTime);
        setCaret(null);
        clearSelection();
      } else if (!mod && (e.key === "Backspace" || e.key === "Delete") && inTranscript(e.target)) {
        // Like a document: cut the selection, or the word beside the cursor.
        e.preventDefault();
        if (!deleteSelection()) deleteAtCaret(e.key === "Backspace" ? "backward" : "forward");
      } else if (e.key === "Escape" && inTranscript(e.target)) {
        window.getSelection()?.removeAllRanges();
        const { clearSelection, setCaret } = useTranscriptStore.getState();
        clearSelection();
        setCaret(null);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [undo, redo, splitAt]);
}
