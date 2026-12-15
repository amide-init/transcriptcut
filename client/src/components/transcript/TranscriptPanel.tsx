"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eye, EyeOff, Search, X } from "lucide-react";
import { useTranscriptStore } from "@/stores/transcript-store";
import { useTimelineStore } from "@/stores/timeline-store";
import { usePlayerStore } from "@/stores/player-store";
import { useProjectStore } from "@/stores/project-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SpeakersBar } from "@/components/transcript/SpeakersBar";
import { Paragraph, type ParagraphActions } from "@/components/transcript/Paragraph";
import { listSpeakers, speakerColor } from "@/lib/transcript/speakers";
import {
  deleteAtCaret,
  deleteSelection,
  restoreRange,
  restoreSelection,
  selectionHasCuts,
} from "@/lib/transcript/edit-actions";
import { groupIntoParagraphs } from "@transcriptcut/shared/timeline/paragraphs";
import { cutsOf, isWordCut, padCutStart } from "@transcriptcut/shared/timeline/cuts";
import { shortenPauseCut } from "@transcriptcut/shared/timeline/word-range";
import { gapBefore, type Scene } from "@/lib/timeline/scenes";
import { useScenes } from "@/lib/timeline/useScenes";
import { api } from "@/lib/api";
import { useJobPolling } from "@/lib/useJobPolling";
import { applyCleanupResult, flaggedCountIn, removeFlaggedIn, runCleanup, type CleanupJob } from "@/lib/cleanup/cleanup-actions";

/** After the user scrolls the transcript by hand, playback doesn't pull it back for this long. */
const MANUAL_SCROLL_HOLD_MS = 3000;

/** The [data-word-id] a DOM node sits in, if any. */
function wordIdOf(node: Node | null): string | null {
  const el = node instanceof Element ? node : node?.parentElement;
  return el?.closest<HTMLElement>("[data-word-id]")?.dataset.wordId ?? null;
}

export function TranscriptPanel() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [showDeleted, setShowDeleted] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastManualScroll = useRef(0);

  const transcript = useTranscriptStore((s) => s.transcript);
  const selectedWordIds = useTranscriptStore((s) => s.selectedWordIds);
  const caretWordId = useTranscriptStore((s) => s.caretWordId);
  const fillerWordIds = useTranscriptStore((s) => s.fillerWordIds);
  const repeats = useTranscriptStore((s) => s.repeats);
  const silenceGaps = useTranscriptStore((s) => s.silenceGaps);
  const unwanted = useTranscriptStore((s) => s.unwanted);
  const pollJob = useJobPolling({ concurrent: true });
  const setSegmentSpeaker = useTranscriptStore((s) => s.setSegmentSpeaker);

  const projectId = useProjectStore((s) => s.id);
  const operations = useTimelineStore((s) => s.operations);
  const cuts = useMemo(() => cutsOf(operations), [operations]);

  const allWords = useMemo(() => transcript?.segments.flatMap((seg) => seg.words) ?? [], [transcript]);
  const paragraphs = useMemo(() => groupIntoParagraphs(transcript?.segments ?? []), [transcript]);
  const fillerSet = useMemo(() => new Set(fillerWordIds), [fillerWordIds]);
  const repeatSet = useMemo(
    () => new Set(repeats?.flatMap((r) => r.removed.flatMap((s) => s.wordIds)) ?? []),
    [repeats]
  );
  const unwantedSet = useMemo(() => new Set(unwanted?.flatMap((u) => u.wordIds) ?? []), [unwanted]);
  const existingSpeakers = useMemo(() => listSpeakers(transcript), [transcript]);

  const { scenes, splitAt } = useScenes();
  /** The scene that starts right before each word, keyed by word id -- where the inline scene markers go. */
  const sceneStarts = useMemo(() => {
    const byWord = new Map<string, Scene>();
    for (const scene of scenes.slice(1)) {
      const word = allWords.find((w) => w.start >= scene.start);
      if (word && !byWord.has(word.id)) byWord.set(word.id, scene);
    }
    return byWord;
  }, [scenes, allWords]);

  // Stable for the memoized paragraphs; reads the latest state through refs.
  const latest = useRef({ allWords, projectId, splitAt, pollJob });
  latest.current = { allWords, projectId, splitAt, pollJob };
  const actions = useMemo<ParagraphActions>(
    () => ({
      seek: (time) => usePlayerStore.getState().seek(time),
      deleteSentence: (start, end) =>
        useTimelineStore.getState().addCut(padCutStart(start, latest.current.allWords), end, "sentence"),
      restoreRange,
      splitSceneAt: (start) => latest.current.splitAt(gapBefore(start, latest.current.allWords)),
      shortenPause: (start, end) => {
        const cut = shortenPauseCut(start, end);
        if (cut) useTimelineStore.getState().addCut(cut.start, cut.end, "shortened pause");
      },
      setSpeaker: async (segmentIds, speaker) => {
        for (const id of segmentIds) setSegmentSpeaker(id, speaker);
        const { projectId } = latest.current;
        if (!projectId) return;
        // One at a time: each PATCH rewrites the whole stored transcript.
        try {
          for (const segmentId of segmentIds) {
            await api.patch(`/api/projects/${projectId}/transcript`, { segmentId, speaker });
          }
        } catch (err) {
          console.error("Failed to save speaker:", err);
        }
      },
      cleanRange: async (start, end) => {
        const { projectId, pollJob } = latest.current;
        if (!projectId) return;
        const range = { start, end };
        const result = await runCleanup(projectId, ["fillers", "unwanted"], {
          range,
          poll: (url) => pollJob<CleanupJob>(url),
        });
        applyCleanupResult(result, range);
      },
      removeFlagged: (start, end) => removeFlaggedIn({ start, end }),
      flaggedCount: (start, end) => flaggedCountIn({ start, end }),
    }),
    [setSegmentSpeaker]
  );

  /** A word clicked with nothing selected: play from there. A deleted word: bring it back. */
  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      if (!window.getSelection()?.isCollapsed) return;
      const target = e.target as HTMLElement;
      if (target.closest("button, input")) return;
      const wordId = wordIdOf(target);
      const word = wordId ? allWords.find((w) => w.id === wordId) : undefined;
      if (!word) return;
      if (isWordCut(word.start, word.end, cuts)) restoreRange(word.start, word.end);
      else usePlayerStore.getState().seek(word.start);
    },
    [allWords, cuts]
  );

  /**
   * The transcript is a contenteditable text surface, so the cursor, drag,
   * double-click, shift+arrows and Cmd+A all work as in a document. The text
   * itself never changes: every input is blocked here, and deletions become
   * cuts (Backspace/Delete are handled in useEditorShortcuts before they get
   * this far; this catches the rest, e.g. Cmd+Backspace or a context-menu delete).
   */
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const onBeforeInput = (e: InputEvent) => {
      e.preventDefault();
      if (e.inputType.startsWith("delete")) {
        if (!deleteSelection()) deleteAtCaret(e.inputType.includes("Backward") ? "backward" : "forward");
      }
    };
    const block = (e: Event) => e.preventDefault();
    container.addEventListener("beforeinput", onBeforeInput);
    for (const type of ["paste", "drop", "cut"]) container.addEventListener(type, block);
    return () => {
      container.removeEventListener("beforeinput", onBeforeInput);
      for (const type of ["paste", "drop", "cut"]) container.removeEventListener(type, block);
    };
  }, [transcript]);

  /** Mirrors the browser's selection into the store: a range of words, or a cursor before a word. */
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const words = () => latest.current.allWords;
    const nextWordId = (id: string) => {
      const list = words();
      return list[list.findIndex((w) => w.id === id) + 1]?.id ?? null;
    };
    const previousWordId = (id: string) => {
      const list = words();
      return list[list.findIndex((w) => w.id === id) - 1]?.id ?? null;
    };
    /** The first word whose span starts at or after a point (for points between words, on markers, ...). */
    const wordAfterPoint = (range: Range): string | null => {
      for (const el of container.querySelectorAll<HTMLElement>("[data-word-id]")) {
        if (range.comparePoint(el, 0) >= 0) return el.dataset.wordId!;
      }
      return null;
    };
    /** Where a point sits, as "before this word". */
    const wordAtPoint = (node: Node, offset: number, range: Range): string | null => {
      const id = wordIdOf(node);
      if (!id) return wordAfterPoint(range);
      // Inside or at the end of a word: the cursor is past it, i.e. before the next one.
      return offset === 0 ? id : nextWordId(id);
    };

    const sync = () => {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || !container.contains(selection.anchorNode)) return;
      const store = useTranscriptStore.getState();
      const range = selection.getRangeAt(0);
      if (selection.isCollapsed) {
        store.clearSelection();
        const point = range.cloneRange();
        store.setCaret(wordAtPoint(range.startContainer, range.startOffset, point));
        return;
      }
      const startPoint = range.cloneRange();
      startPoint.collapse(true);
      const endPoint = range.cloneRange();
      endPoint.collapse(false);
      const from = wordAtPoint(range.startContainer, range.startOffset, startPoint);
      const afterEnd = wordAtPoint(range.endContainer, range.endOffset, endPoint);
      // The range ends before `afterEnd`, so its last word is the one before that.
      const to = afterEnd ? previousWordId(afterEnd) : words()[words().length - 1]?.id ?? null;
      if (!from || !to) return;
      const list = words();
      if (list.findIndex((w) => w.id === to) < list.findIndex((w) => w.id === from)) return;
      store.selectWordRange(from, to);
      store.setCaret(null);
    };
    document.addEventListener("selectionchange", sync);
    return () => document.removeEventListener("selectionchange", sync);
  }, [transcript]);

  // Follow the playhead: keep the paragraph being spoken in view.
  const activeParagraphId = usePlayerStore((s) => {
    if (!s.isPlaying) return null;
    let lo = 0;
    let hi = paragraphs.length - 1;
    if (hi < 0 || s.currentTime < paragraphs[0].start) return null;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (paragraphs[mid].start <= s.currentTime) lo = mid;
      else hi = mid - 1;
    }
    return paragraphs[lo].id;
  });
  useEffect(() => {
    if (!activeParagraphId || Date.now() - lastManualScroll.current < MANUAL_SCROLL_HOLD_MS) return;
    scrollRef.current
      ?.querySelector(`[data-paragraph-id="${CSS.escape(activeParagraphId)}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeParagraphId]);

  if (!transcript) return null;

  const hasSelection = selectedWordIds.length > 0;

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className="flex h-7 items-center justify-between gap-2">
        {searchOpen ? (
          <div className="flex flex-1 items-center gap-1.5">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQuery("");
                  setSearchOpen(false);
                }
              }}
              placeholder="Search transcript"
              className="h-7 border-none bg-transparent px-0 text-[0.85rem] shadow-none focus-visible:ring-0"
            />
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => {
                setQuery("");
                setSearchOpen(false);
              }}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        ) : (
          <h2 className="text-[0.8rem] text-muted-foreground">Transcript</h2>
        )}
        <div className="flex shrink-0 items-center gap-1.5">
          {hasSelection && selectionHasCuts() && (
            <Button variant="outline" size="xs" onMouseDown={(e) => e.preventDefault()} onClick={restoreSelection}>
              Restore
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setShowDeleted((v) => !v)}
            title={showDeleted ? "Hide deleted text" : "Show deleted text"}
          >
            {showDeleted ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
          </Button>
          {!searchOpen && (
            <Button variant="ghost" size="icon-xs" onClick={() => setSearchOpen(true)} title="Search transcript">
              <Search className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
      <p className="-mt-1.5 text-[0.7rem] text-muted-foreground">
        {hasSelection ? (
          <>
            <kbd className="rounded border border-border px-1 font-mono">⌫</kbd> deletes the selection ·{" "}
            <kbd className="rounded border border-border px-1 font-mono">Esc</kbd> clears it
          </>
        ) : caretWordId ? (
          <>
            <kbd className="rounded border border-border px-1 font-mono">⌫</kbd> deletes the word before the cursor ·{" "}
            <kbd className="rounded border border-border px-1 font-mono">/</kbd> starts a new scene
          </>
        ) : (
          "Click to place the cursor or drag to select, then press Backspace to cut, like editing a document."
        )}
      </p>
      <SpeakersBar />
      <datalist id="speaker-suggestions">
        {existingSpeakers.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <div
        ref={scrollRef}
        data-transcript-editor
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        role="textbox"
        aria-label="Transcript: select text and press Backspace to cut it from the video"
        onClick={handleClick}
        onWheel={() => (lastManualScroll.current = Date.now())}
        onTouchMove={() => (lastManualScroll.current = Date.now())}
        className="flex-1 space-y-4 overflow-y-auto pr-1 text-[0.9rem] leading-[1.75] caret-primary outline-none selection:bg-primary/30"
      >
        {paragraphs.map((paragraph, i) => {
          const previous = paragraphs[i - 1];
          // Labels only once speakers exist (detected or named in the Speakers bar),
          // and only where the speaker changes.
          const showSpeaker = existingSpeakers.length > 0 && (!paragraph.speaker || paragraph.speaker !== previous?.speaker);
          return (
            <Paragraph
              key={paragraph.id}
              paragraph={paragraph}
              nextStart={paragraphs[i + 1]?.start ?? null}
              showSpeaker={showSpeaker}
              speakerColor={paragraph.speaker ? speakerColor(paragraph.speaker, existingSpeakers) : undefined}
              cuts={cuts}
              fillers={fillerSet}
              repeats={repeatSet}
              unwanted={unwantedSet}
              flaggedPauses={silenceGaps}
              query={query}
              sceneStarts={sceneStarts}
              showDeleted={showDeleted}
              actions={actions}
            />
          );
        })}
      </div>
    </div>
  );
}
