import { create } from "zustand";
import type { Transcript } from "@transcriptcut/shared/types/transcript";
import type { CleanupPause, CleanupRepeat, CleanupSpan } from "@transcriptcut/shared/types/cleanup";

type TranscriptStore = {
  transcript: Transcript | null;
  /**
   * The selected words, always one contiguous run in transcript order
   * (a drag, a shift-click or shift+arrows). Deleting it is one cut.
   */
  selectedWordIds: string[];
  /** Where the selection started: shift-click and shift+arrows extend from here. */
  selectionAnchorId: string | null;
  /** The last word clicked: pressing "/" starts a new scene right before it (useEditorShortcuts). */
  caretWordId: string | null;
  /** ids of words flagged as filler by the last detection pass */
  fillerWordIds: string[];
  detectingFillerWords: boolean;
  /** Pauses the cleanup agent proposed cutting on the last "Find long pauses" (AiToolsPanel), null = not run yet. */
  silenceGaps: CleanupPause[] | null;
  /** Repeated takes the cleanup agent proposed cutting on the last "Find repeats", null = not run yet. */
  repeats: CleanupRepeat[] | null;
  /** Mistakes, recording talk and swearing the cleanup agent proposed cutting, null = not run yet. */
  unwanted: CleanupSpan[] | null;

  setTranscript: (transcript: Transcript | null) => void;
  /** Selects every word from the anchor `fromWordId` to `toWordId`, inclusive. */
  selectWordRange: (fromWordId: string, toWordId: string) => void;
  clearSelection: () => void;
  setCaret: (wordId: string | null) => void;
  setFillerWordIds: (ids: string[]) => void;
  setDetectingFillerWords: (detecting: boolean) => void;
  setSilenceGaps: (gaps: CleanupPause[] | null) => void;
  setRepeats: (repeats: CleanupRepeat[] | null) => void;
  setUnwanted: (unwanted: CleanupSpan[] | null) => void;
  /** Local-only update; persisting to the backend is the caller's job (see TranscriptPanel). */
  setSegmentSpeaker: (segmentId: string, speaker: string | null) => void;
};

export const useTranscriptStore = create<TranscriptStore>((set, get) => ({
  transcript: null,
  selectedWordIds: [],
  selectionAnchorId: null,
  caretWordId: null,
  fillerWordIds: [],
  detectingFillerWords: false,
  silenceGaps: null,
  repeats: null,
  unwanted: null,

  setTranscript: (transcript) =>
    set({ transcript, selectedWordIds: [], selectionAnchorId: null, caretWordId: null, fillerWordIds: [], silenceGaps: null, repeats: null, unwanted: null }),

  selectWordRange: (fromWordId, toWordId) => {
    const { transcript } = get();
    if (!transcript) return;
    const allWords = transcript.segments.flatMap((seg) => seg.words);
    const fromIdx = allWords.findIndex((w) => w.id === fromWordId);
    const toIdx = allWords.findIndex((w) => w.id === toWordId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [lo, hi] = fromIdx <= toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx];
    set({ selectedWordIds: allWords.slice(lo, hi + 1).map((w) => w.id), selectionAnchorId: fromWordId });
  },

  clearSelection: () => set({ selectedWordIds: [], selectionAnchorId: null }),
  setCaret: (caretWordId) => set({ caretWordId }),

  setFillerWordIds: (fillerWordIds) => set({ fillerWordIds }),
  setDetectingFillerWords: (detectingFillerWords) => set({ detectingFillerWords }),
  setSilenceGaps: (silenceGaps) => set({ silenceGaps }),
  setRepeats: (repeats) => set({ repeats }),
  setUnwanted: (unwanted) => set({ unwanted }),

  setSegmentSpeaker: (segmentId, speaker) =>
    set((s) => {
      if (!s.transcript) return s;
      return {
        transcript: {
          ...s.transcript,
          segments: s.transcript.segments.map((seg) =>
            seg.id === segmentId ? { ...seg, speaker: speaker ?? undefined } : seg
          ),
        },
      };
    }),
}));
