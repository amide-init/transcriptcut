import { Fragment, memo, useMemo, useState, type ReactNode } from "react";
import { Loader2, RotateCcw, Scissors, Sparkles, X } from "lucide-react";
import { usePlayerStore } from "@/stores/player-store";
import { SpeakerLabel } from "@/components/transcript/SpeakerLabel";
import { formatTimecode } from "@/lib/timeline/format";
import { sceneColor, type Scene } from "@/lib/timeline/scenes";
import { cutsOverlapping, isFullyCut, isWordCut } from "@transcriptcut/shared/timeline/cuts";
import { PAUSE_MARKER_SECONDS } from "@transcriptcut/shared/timeline/word-range";
import type { Paragraph as ParagraphData, ParagraphWord } from "@transcriptcut/shared/timeline/paragraphs";
import type { CutOperation } from "@transcriptcut/shared/types/edit-operation";
import type { CleanupPause } from "@transcriptcut/shared/types/cleanup";

/** Runs of at least this many cut words fold into one "N words deleted" chip. */
const COLLAPSE_RUN_WORDS = 4;

export type ParagraphActions = {
  seek: (time: number) => void;
  deleteSentence: (start: number, end: number) => void;
  restoreRange: (start: number, end: number) => void;
  splitSceneAt: (sentenceStart: number) => void;
  shortenPause: (start: number, end: number) => void;
  setSpeaker: (segmentIds: string[], speaker: string | null) => void;
  /** Runs the cleanup agent on just this stretch; rejects with a message on failure. */
  cleanRange: (start: number, end: number) => Promise<void>;
  /** Cuts every filler and unwanted proposal in this stretch, as one undo step. */
  removeFlagged: (start: number, end: number) => void;
  /** How many filler and unwanted proposals lie in this stretch. */
  flaggedCount: (start: number, end: number) => number;
};

type Props = {
  paragraph: ParagraphData;
  /** First word start of the next paragraph, to mark the pause after this one. */
  nextStart: number | null;
  showSpeaker: boolean;
  speakerColor?: string;
  cuts: CutOperation[];
  fillers: ReadonlySet<string>;
  repeats: ReadonlySet<string>;
  unwanted: ReadonlySet<string>;
  flaggedPauses: readonly CleanupPause[] | null;
  query: string;
  sceneStarts: ReadonlyMap<string, Scene>;
  showDeleted: boolean;
  actions: ParagraphActions;
};

/** The word being spoken, by binary search; null when playback is outside this paragraph. */
function activeWordIn(words: ParagraphWord[], time: number): string | null {
  if (words.length === 0 || time < words[0].start || time >= words[words.length - 1].end) return null;
  let lo = 0;
  let hi = words.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (words[mid].start <= time) lo = mid;
    else hi = mid - 1;
  }
  return time < words[lo].end ? words[lo].id : null;
}

/**
 * One paragraph of the transcript. Memoized, and the only thing that
 * follows the playhead is its own active word, so playback re-renders just
 * the paragraph being spoken instead of the whole transcript.
 */
export const Paragraph = memo(function Paragraph({
  paragraph,
  nextStart,
  showSpeaker,
  speakerColor,
  cuts,
  fillers,
  repeats,
  unwanted,
  flaggedPauses,
  query,
  sceneStarts,
  showDeleted,
  actions,
}: Props) {
  const words = useMemo(() => paragraph.sentences.flatMap((s) => s.words), [paragraph]);
  const activeWordId = usePlayerStore((s) => activeWordIn(words, s.currentTime));
  const [expandedRuns, setExpandedRuns] = useState<ReadonlySet<string>>(new Set());
  const [cleaning, setCleaning] = useState(false);
  const [cleanError, setCleanError] = useState<string | null>(null);
  const needle = query.trim().toLowerCase();
  const isCut = (w: ParagraphWord) => isWordCut(w.start, w.end, cuts);

  if (!showDeleted && isFullyCut(words, cuts)) return null;
  // Re-counted whenever the filler/unwanted sets change, which re-renders this paragraph.
  const flagged = fillers.size > 0 || unwanted.size > 0 ? actions.flaggedCount(paragraph.start, paragraph.end) : 0;

  const pauseMarker = (start: number, end: number, key: string): ReactNode => {
    if (end - start < PAUSE_MARKER_SECONDS) return null;
    const overlapping = cutsOverlapping(start, end, cuts);
    if (overlapping.some((c) => c.start <= start && c.end >= end)) return null;
    const flagged = flaggedPauses?.some((p) => p.start < end && p.end > start);
    const trimmed = overlapping.length > 0;
    return (
      <button
        key={key}
        type="button"
        contentEditable={false}
        data-pause
        disabled={trimmed}
        onClick={() => actions.shortenPause(start, end)}
        title={trimmed ? "Pause already shortened" : "Click to shorten this pause"}
        className={[
          "mx-0.5 inline-flex -translate-y-px items-center rounded px-1 align-middle font-mono text-[0.65rem] leading-4 select-none",
          flagged
            ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
            : "text-muted-foreground/70 hover:bg-muted hover:text-foreground",
          trimmed ? "opacity-50" : "",
        ].join(" ")}
      >
        ⏸ {(end - start).toFixed(1)}s
      </button>
    );
  };

  const renderWord = (word: ParagraphWord, cut: boolean) => {
    const sceneStart = sceneStarts.get(word.id);
    const filler = fillers.has(word.id);
    const repeat = repeats.has(word.id);
    const bad = unwanted.has(word.id);
    return (
      <Fragment key={word.id}>
        {sceneStart && (
          <button
            type="button"
            contentEditable={false}
            onClick={() => actions.seek(sceneStart.start)}
            title="Scene starts here -- rename or remove it in the Scenes panel"
            className="mx-0.5 inline-flex -translate-y-px items-center gap-1 rounded-full border border-border px-1.5 align-middle text-[0.65rem] leading-4 text-muted-foreground select-none hover:text-foreground"
          >
            <span className={`size-1.5 rounded-full ${sceneColor(sceneStart.index).dot}`} />
            {sceneStart.title}
          </button>
        )}
        <span
          data-word-id={word.id}
          title={
            cut
              ? "Click to restore"
              : bad
                ? "Unwanted: a mistake, recording talk or swearing"
                : repeat
                  ? "Repeated take: said again nearby"
                  : undefined
          }
          className={[
            "cursor-text rounded-sm transition-colors",
            cut ? "cursor-pointer text-muted-foreground/50 line-through decoration-destructive/70 hover:bg-muted/60" : "",
            activeWordId === word.id && !cut ? "bg-primary/20 text-foreground" : "",
            filler && !cut ? "underline decoration-amber-500 decoration-dotted decoration-2 underline-offset-4" : "",
            repeat && !cut ? "bg-destructive/15" : "",
            bad && !cut ? "bg-destructive/10 underline decoration-destructive decoration-wavy underline-offset-4" : "",
            needle && word.text.toLowerCase().includes(needle) ? "ring-1 ring-accent/70" : "",
          ].join(" ")}
        >
          {word.display}{" "}
        </span>
      </Fragment>
    );
  };

  /** A sentence's words, with pauses marked and long deleted runs folded. */
  const renderSentenceWords = (sentenceWords: ParagraphWord[], firstIndex: number) => {
    const out: ReactNode[] = [];
    let i = 0;
    while (i < sentenceWords.length) {
      const word = sentenceWords[i];
      const prev = words[firstIndex + i - 1];
      if (prev && !isCut(prev) && !isCut(word)) out.push(pauseMarker(prev.end, word.start, `pause-${word.id}`));

      if (!isCut(word)) {
        out.push(renderWord(word, false));
        i++;
        continue;
      }
      let j = i;
      while (j < sentenceWords.length && isCut(sentenceWords[j])) j++;
      const run = sentenceWords.slice(i, j);
      if (!showDeleted) {
        // Hidden: cut words aren't shown at all.
      } else if (run.length >= COLLAPSE_RUN_WORDS && !expandedRuns.has(run[0].id)) {
        out.push(
          <button
            key={`run-${run[0].id}`}
            type="button"
            contentEditable={false}
            onClick={() => setExpandedRuns((s) => new Set(s).add(run[0].id))}
            title={run.map((w) => w.display).join(" ")}
            className="mx-0.5 inline-flex -translate-y-px items-center rounded px-1.5 align-middle text-[0.7rem] leading-4 text-muted-foreground/70 line-through decoration-destructive/60 select-none hover:bg-muted hover:text-foreground"
          >
            ⋯ {run.length} words deleted
          </button>
        );
      } else {
        for (const w of run) out.push(renderWord(w, true));
      }
      i = j;
    }
    return out;
  };

  let wordIndex = 0;
  const trailingPause =
    nextStart !== null && words.length > 0 && !isCut(words[words.length - 1])
      ? pauseMarker(words[words.length - 1].end, nextStart, "pause-end")
      : null;

  return (
    <div data-paragraph-id={paragraph.id} className="group/paragraph flex gap-3">
      <div contentEditable={false} className="flex w-10 shrink-0 flex-col items-start gap-1 pt-[0.2rem] select-none">
        <button
          type="button"
          onClick={() => actions.seek(paragraph.start)}
          title="Jump to this moment"
          className="font-mono text-[0.7rem] tabular-nums text-muted-foreground/70 hover:text-primary"
        >
          {formatTimecode(paragraph.start)}
        </button>
        <button
          type="button"
          disabled={cleaning}
          onClick={async () => {
            setCleaning(true);
            setCleanError(null);
            try {
              await actions.cleanRange(paragraph.start, paragraph.end);
            } catch (err) {
              setCleanError(err instanceof Error ? err.message : "Cleanup failed.");
            } finally {
              setCleaning(false);
            }
          }}
          title={cleanError ?? "Find filler words, stutters, mistakes and swearing in this paragraph"}
          className={[
            "rounded p-0.5 hover:bg-muted hover:text-primary",
            cleaning || cleanError ? "" : "opacity-0 group-hover/paragraph:opacity-100",
            cleanError ? "text-destructive" : "text-muted-foreground",
          ].join(" ")}
        >
          {cleaning ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
        </button>
        {flagged > 0 && (
          <button
            type="button"
            onClick={() => actions.removeFlagged(paragraph.start, paragraph.end)}
            title={`Remove the ${flagged} flagged ${flagged === 1 ? "word or phrase" : "words and phrases"} in this paragraph`}
            className="rounded-full bg-destructive px-1.5 text-[0.65rem] leading-4 font-medium text-white hover:bg-destructive/85"
          >
            −{flagged}
          </button>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {showSpeaker && (
          <div contentEditable={false} className="mb-0.5 flex h-5 items-center select-none">
            <SpeakerLabel
              speaker={paragraph.speaker}
              color={speakerColor}
              onChange={(speaker) => actions.setSpeaker(paragraph.segmentIds, speaker)}
            />
          </div>
        )}
        <p>
          {paragraph.sentences.map((sentence) => {
            const first = wordIndex;
            wordIndex += sentence.words.length;
            const fullyCut = isFullyCut(sentence.words, cuts);
            if (fullyCut && !showDeleted) return null;
            return (
              <span key={sentence.words[0].id} className="group/sentence">
                {renderSentenceWords(sentence.words, first)}
                <span contentEditable={false} className="hidden select-none group-hover/sentence:inline">
                  {fullyCut ? (
                    <button
                      type="button"
                      onClick={() => actions.restoreRange(sentence.start, sentence.end)}
                      className="inline-flex size-4 -translate-y-px items-center justify-center rounded align-middle text-muted-foreground hover:text-foreground"
                      title="Restore sentence"
                    >
                      <RotateCcw className="size-3" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => actions.deleteSentence(sentence.start, sentence.end)}
                      className="inline-flex size-4 -translate-y-px items-center justify-center rounded align-middle text-muted-foreground hover:text-destructive"
                      title="Delete sentence"
                    >
                      <X className="size-3" />
                    </button>
                  )}
                  {!sceneStarts.has(sentence.words[0].id) && (
                    <button
                      type="button"
                      onClick={() => actions.splitSceneAt(sentence.start)}
                      className="inline-flex size-4 -translate-y-px items-center justify-center rounded align-middle text-muted-foreground hover:text-foreground"
                      title="Start a new scene at this sentence"
                    >
                      <Scissors className="size-3" />
                    </button>
                  )}
                </span>{" "}
              </span>
            );
          })}
          {trailingPause}
        </p>
      </div>
    </div>
  );
});
