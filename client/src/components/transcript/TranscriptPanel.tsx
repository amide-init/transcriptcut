"use client";

import { Fragment, useMemo, useState } from "react";
import { RotateCcw, Scissors, Search, X } from "lucide-react";
import { useTranscriptStore } from "@/stores/transcript-store";
import { useTimelineStore } from "@/stores/timeline-store";
import { usePlayerStore } from "@/stores/player-store";
import { useProjectStore } from "@/stores/project-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SpeakerLabel } from "@/components/transcript/SpeakerLabel";
import { SpeakersBar } from "@/components/transcript/SpeakersBar";
import { listSpeakers, speakerColor } from "@/lib/transcript/speakers";
import { splitIntoSentences } from "@transcriptcut/shared/timeline/sentences";
import { cutsOf, cutsOverlapping, isFullyCut, isWordCut, padCutStart, wordSpanBounds } from "@transcriptcut/shared/timeline/cuts";
import { gapBefore, sceneColor, type Scene } from "@/lib/timeline/scenes";
import { useScenes } from "@/lib/timeline/useScenes";
import { formatTimecode } from "@/lib/timeline/format";
import type { TranscriptSegment } from "@transcriptcut/shared/types/transcript";
import { api } from "@/lib/api";

export function TranscriptPanel() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");

  const transcript = useTranscriptStore((s) => s.transcript);
  const selectedWordIds = useTranscriptStore((s) => s.selectedWordIds);
  const toggleWordSelection = useTranscriptStore((s) => s.toggleWordSelection);
  const selectWordRange = useTranscriptStore((s) => s.selectWordRange);
  const clearSelection = useTranscriptStore((s) => s.clearSelection);
  const caretWordId = useTranscriptStore((s) => s.caretWordId);
  const setCaret = useTranscriptStore((s) => s.setCaret);
  const fillerWordIds = useTranscriptStore((s) => s.fillerWordIds);
  const setSegmentSpeaker = useTranscriptStore((s) => s.setSegmentSpeaker);

  const projectId = useProjectStore((s) => s.id);

  const operations = useTimelineStore((s) => s.operations);
  const addCut = useTimelineStore((s) => s.addCut);
  const removeOperations = useTimelineStore((s) => s.removeOperations);
  const cuts = useMemo(
    () => cutsOf(operations),
    [operations]
  );

  const currentTime = usePlayerStore((s) => s.currentTime);
  const seek = usePlayerStore((s) => s.seek);

  const allWords = useMemo(
    () => transcript?.segments.flatMap((seg) => seg.words) ?? [],
    [transcript]
  );
  const fillerWordIdSet = useMemo(() => new Set(fillerWordIds), [fillerWordIds]);
  const repeats = useTranscriptStore((s) => s.repeats);
  const repeatWordIdSet = useMemo(
    () => new Set(repeats?.flatMap((r) => r.removed.flatMap((s) => s.wordIds)) ?? []),
    [repeats]
  );

  const { scenes, splitAt } = useScenes();
  /** The scene that starts right before each word, keyed by word id -- where the inline scene markers go. */
  const sceneStartsByWordId = useMemo(() => {
    const byWord = new Map<string, Scene>();
    for (const scene of scenes.slice(1)) {
      const word = allWords.find((w) => w.start >= scene.start);
      if (word && !byWord.has(word.id)) byWord.set(word.id, scene);
    }
    return byWord;
  }, [scenes, allWords]);
  const existingSpeakers = useMemo(() => listSpeakers(transcript), [transcript]);

  if (!transcript) return null;

  const handleWordClick = (wordId: string, e: React.MouseEvent) => {
    if (e.shiftKey && selectedWordIds.length > 0) {
      selectWordRange(selectedWordIds[0], wordId);
    } else {
      toggleWordSelection(wordId);
      setCaret(wordId);
    }
  };

  const handleDeleteSelected = () => {
    const selected = allWords.filter((w) => selectedWordIds.includes(w.id));
    if (selected.length === 0) return;
    const start = Math.min(...selected.map((w) => w.start));
    const end = Math.max(...selected.map((w) => w.end));
    addCut(padCutStart(start, allWords), end, "transcript edit");
    clearSelection();
  };

  const handleDeleteSentence = (start: number, end: number) => {
    addCut(padCutStart(start, allWords), end, "sentence");
  };

  const handleDeleteSegment = (segment: TranscriptSegment) => {
    // Use the segment's own words for the cut boundary, not the raw
    // Whisper segment.start/end -- see wordSpanBounds' doc comment for why.
    const { start, end } = wordSpanBounds(segment.words, { start: segment.start, end: segment.end });
    addCut(padCutStart(start, allWords), end, "segment");
  };

  /**
   * Restores whatever cut(s) overlap [start, end) -- a specific word,
   * sentence, or segment -- instead of only being able to undo the single
   * most recent edit. If those words were cut as part of a bigger
   * operation (e.g. a whole segment delete), this restores that whole
   * operation: a CutOperation is one [start, end) range, not a set of
   * individual words, so there's no way to hand back only part of it.
   */
  const handleRestore = (start: number, end: number) => {
    const overlapping = cutsOverlapping(start, end, cuts);
    if (overlapping.length === 0) return;
    removeOperations(overlapping.map((c) => c.id));
  };

  const handleSpeakerChange = (segmentId: string, speaker: string | null) => {
    setSegmentSpeaker(segmentId, speaker);
    if (!projectId) return;
    api
      .patch(`/api/projects/${projectId}/transcript`, { segmentId, speaker })
      .catch((err) => console.error("Failed to save speaker:", err));
  };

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
        <div className="flex shrink-0 items-center gap-2">
          {selectedWordIds.length > 0 && (
            <Button variant="destructive" size="xs" onClick={handleDeleteSelected}>
              Delete {selectedWordIds.length === 1 ? "word" : `${selectedWordIds.length} words`}
            </Button>
          )}
          {!searchOpen && (
            <Button variant="ghost" size="icon-xs" onClick={() => setSearchOpen(true)} title="Search transcript">
              <Search className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
      {caretWordId && (
        <p className="-mt-1.5 text-[0.7rem] text-muted-foreground">
          Press <kbd className="rounded border border-border px-1 font-mono">/</kbd> to start a new scene at the cursor.
        </p>
      )}
      <SpeakersBar />
      <datalist id="speaker-suggestions">
        {existingSpeakers.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <div className="flex-1 space-y-4 overflow-y-auto pr-1 text-[0.875rem] leading-[1.6]">
        {transcript.segments.map((segment, i) => {
          const previousSpeaker = transcript.segments[i - 1]?.speaker;
          // Unset is never "the same speaker" as another unset segment --
          // only dedupe the label when both are the same real, assigned name.
          const showSpeakerLabel = !segment.speaker || segment.speaker !== previousSpeaker;
          const segmentFullyCut = isFullyCut(segment.words, cuts);
          const segmentActive = currentTime >= segment.start && currentTime < segment.end;
          const sentences = splitIntoSentences(segment);
          return (
            <div
              key={segment.id}
              className={`group/segment -mx-2 flex gap-3 rounded-lg px-2 py-1.5 transition-colors ${
                segmentActive ? "bg-primary/10 ring-1 ring-primary/40" : ""
              }`}
            >
              <button
                type="button"
                onClick={() => seek(segment.start)}
                title="Jump to this moment"
                className="h-fit shrink-0 pt-0.5 font-mono text-[0.7rem] tabular-nums text-muted-foreground hover:text-primary"
              >
                {formatTimecode(segment.start)}
              </button>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex h-5 items-center justify-between">
                  {showSpeakerLabel ? (
                    <SpeakerLabel
                      speaker={segment.speaker}
                      color={segment.speaker ? speakerColor(segment.speaker, existingSpeakers) : undefined}
                      onChange={(speaker) => handleSpeakerChange(segment.id, speaker)}
                    />
                  ) : (
                    <span />
                  )}
                  {segmentFullyCut ? (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="opacity-0 group-hover/segment:opacity-100"
                      onClick={() => {
                        const { start, end } = wordSpanBounds(segment.words, {
                          start: segment.start,
                          end: segment.end,
                        });
                        handleRestore(start, end);
                      }}
                    >
                      Restore segment
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="text-destructive opacity-0 hover:text-destructive group-hover/segment:opacity-100"
                      onClick={() => handleDeleteSegment(segment)}
                    >
                      Delete segment
                    </Button>
                  )}
                </div>
                <p>
                  {sentences.map((sentence) => {
                    const sentenceFullyCut = isFullyCut(sentence.words, cuts);
                    return (
                      <span
                        key={sentence.words[0].id}
                        className="group/sentence rounded hover:bg-muted/40"
                      >
                        {sentence.words.map((word) => {
                          const cut = isWordCut(word.start, word.end, cuts);
                          const selected = selectedWordIds.includes(word.id);
                          const active = currentTime >= word.start && currentTime < word.end;
                          const filler = fillerWordIdSet.has(word.id);
                          const repeat = repeatWordIdSet.has(word.id);
                          const matchesSearch =
                            query.trim().length > 0 &&
                            word.text.toLowerCase().includes(query.trim().toLowerCase());
                          const sceneStart = sceneStartsByWordId.get(word.id);
                          return (
                            <Fragment key={word.id}>
                              {sceneStart && (
                                <button
                                  type="button"
                                  onClick={() => seek(sceneStart.start)}
                                  title="Scene starts here -- rename or remove it in the Scenes panel"
                                  className="mx-0.5 inline-flex -translate-y-px items-center gap-1 rounded-full border border-border px-1.5 align-middle text-[0.65rem] leading-4 text-muted-foreground hover:text-foreground"
                                >
                                  <span className={`size-1.5 rounded-full ${sceneColor(sceneStart.index).dot}`} />
                                  {sceneStart.title}
                                </button>
                              )}
                              {caretWordId === word.id && !cut && (
                                <span
                                  aria-hidden
                                  className="mr-px inline-block h-[1.1em] w-0.5 translate-y-[0.2em] animate-pulse rounded-full bg-primary"
                                />
                              )}
                              <span
                                onClick={(e) => {
                                  if (cut) {
                                    handleRestore(word.start, word.end);
                                    return;
                                  }
                                  seek(word.start);
                                  handleWordClick(word.id, e);
                                }}
                                title={cut ? "Click to restore" : repeat ? "Repeated take: said again nearby" : undefined}
                                className={[
                                  "cursor-pointer rounded px-0.5 transition-colors",
                                  cut
                                    ? "text-muted-foreground/50 line-through decoration-destructive/70 hover:bg-muted/60"
                                    : "",
                                  selected ? "bg-accent/30" : "",
                                  active && !cut ? "bg-primary/25" : "",
                                  filler && !cut
                                    ? "underline decoration-dotted decoration-muted-foreground underline-offset-4"
                                    : "",
                                  repeat && !cut ? "bg-destructive/15" : "",
                                  matchesSearch ? "ring-1 ring-accent/70" : "",
                                ].join(" ")}
                              >
                                {word.text}{" "}
                              </span>
                            </Fragment>
                          );
                        })}
                        {sentenceFullyCut ? (
                          <button
                            onClick={() => handleRestore(sentence.start, sentence.end)}
                            className="hidden size-4 -translate-y-px items-center justify-center rounded text-muted-foreground hover:text-foreground group-hover/sentence:inline-flex"
                            title="Restore sentence"
                          >
                            <RotateCcw className="size-3" />
                          </button>
                        ) : (
                          <button
                            onClick={() => handleDeleteSentence(sentence.start, sentence.end)}
                            className="hidden size-4 -translate-y-px items-center justify-center rounded text-muted-foreground hover:text-destructive group-hover/sentence:inline-flex"
                            title="Delete sentence"
                          >
                            <X className="size-3" />
                          </button>
                        )}
                        {!sceneStartsByWordId.has(sentence.words[0].id) && (
                          <button
                            onClick={() => splitAt(gapBefore(sentence.start, allWords))}
                            className="hidden size-4 -translate-y-px items-center justify-center rounded text-muted-foreground hover:text-foreground group-hover/sentence:inline-flex"
                            title="Start a new scene at this sentence"
                          >
                            <Scissors className="size-3" />
                          </button>
                        )}
                      </span>
                    );
                  })}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
