"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Check, Sparkles, X } from "lucide-react";
import { useTranscriptStore } from "@/stores/transcript-store";
import { useTimelineStore } from "@/stores/timeline-store";
import { useProjectStore } from "@/stores/project-store";
import { usePlayerStore } from "@/stores/player-store";
import { padCutStart } from "@transcriptcut/shared/timeline/cuts";
import { CLEANUP_TASKS, type CleanupResult, type CleanupTask, type UnwantedCategory } from "@transcriptcut/shared/types/cleanup";
import type { TranscriptWord } from "@transcriptcut/shared/types/transcript";
import { Button } from "@/components/ui/button";
import { errorMessage, isAbort } from "@/lib/api";
import { useJobPolling } from "@/lib/useJobPolling";
import { applyCleanupResult, fillerRuns, runCleanup, type CleanupJob } from "@/lib/cleanup/cleanup-actions";

const CATEGORY_LABEL: Record<UnwantedCategory, string> = {
  mistake: "mistake",
  production: "recording talk",
  profanity: "swearing",
};

type Cut = { start: number; end: number; reason: string };

/** One proposal to review: where it is, what it looks like, and the cut that removes it. */
type Suggestion = { key: string; start: number; label: ReactNode; title?: string; cut: Cut };

/** Words shown either side of a suggestion. */
const CONTEXT_WORDS = 3;

function contextAround(words: TranscriptWord[], from: number, to: number, middle: ReactNode): ReactNode {
  const before = words.slice(Math.max(0, from - CONTEXT_WORDS), from).map((w) => w.text);
  const after = words.slice(to + 1, to + 1 + CONTEXT_WORDS).map((w) => w.text);
  return (
    <>
      <span className="text-muted-foreground">…{before.join(" ")} </span>
      {middle}
      <span className="text-muted-foreground"> {after.join(" ")}…</span>
    </>
  );
}

/**
 * Mistakes and swearing, filler words (and stutters), long pauses and
 * repeated takes. Every
 * search runs the server's cleanup agent (lib/agents/cleanup), which only
 * proposes: each proposal is listed here and highlighted in the transcript,
 * and nothing is cut until it's removed -- one at a time or all at once.
 */
export function AiToolsPanel() {
  const transcript = useTranscriptStore((s) => s.transcript);
  const fillerWordIds = useTranscriptStore((s) => s.fillerWordIds);
  const detectingFillerWords = useTranscriptStore((s) => s.detectingFillerWords);
  const setFillerWordIds = useTranscriptStore((s) => s.setFillerWordIds);
  const setDetectingFillerWords = useTranscriptStore((s) => s.setDetectingFillerWords);
  const silenceGaps = useTranscriptStore((s) => s.silenceGaps);
  const setSilenceGaps = useTranscriptStore((s) => s.setSilenceGaps);
  const repeats = useTranscriptStore((s) => s.repeats);
  const setRepeats = useTranscriptStore((s) => s.setRepeats);
  const unwanted = useTranscriptStore((s) => s.unwanted);
  const setUnwanted = useTranscriptStore((s) => s.setUnwanted);

  const projectId = useProjectStore((s) => s.id);
  const addCut = useTimelineStore((s) => s.addCut);
  const addCuts = useTimelineStore((s) => s.addCuts);
  const pollJob = useJobPolling({ concurrent: true });

  const [detectingPauses, setDetectingPauses] = useState(false);
  const [detectingRepeats, setDetectingRepeats] = useState(false);
  const [detectingUnwanted, setDetectingUnwanted] = useState(false);
  const [fillersChecked, setFillersChecked] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<CleanupTask, string>>>({});

  const allWords = useMemo(() => transcript?.segments.flatMap((seg) => seg.words) ?? [], [transcript]);
  const wordIndex = useMemo(() => new Map(allWords.map((w, i) => [w.id, i])), [allWords]);
  const pollCleanup = (url: string) => pollJob<CleanupJob>(url);

  /** Starts the agent for some tasks and waits for its proposals. */
  const run = async (tasks: CleanupTask[]): Promise<CleanupResult | null> => {
    if (!projectId) return null;
    setErrors((e) => ({ ...e, ...Object.fromEntries(tasks.map((t) => [t, undefined])) }));
    try {
      return await runCleanup(projectId, tasks, { poll: pollCleanup });
    } catch (err) {
      if (!isAbort(err)) {
        const message = errorMessage(err, "Could not start the cleanup agent.");
        setErrors((e) => ({ ...e, ...Object.fromEntries(tasks.map((t) => [t, message])) }));
      }
      return null;
    }
  };

  const find = async (tasks: CleanupTask[]) => {
    const has = (t: CleanupTask) => tasks.includes(t);
    const setters: [CleanupTask, (v: boolean) => void][] = [
      ["fillers", setDetectingFillerWords],
      ["pauses", setDetectingPauses],
      ["repeats", setDetectingRepeats],
      ["unwanted", setDetectingUnwanted],
    ];
    if (has("fillers")) setFillersChecked(false);
    for (const [task, set] of setters) if (has(task)) set(true);
    const result = await run(tasks);
    if (result) applyCleanupResult(result);
    if (has("fillers")) setFillersChecked(result !== null);
    for (const [task, set] of setters) if (has(task)) set(false);
  };

  // --- Proposals as reviewable lists -----------------------------------------

  /** Flagged words that sit next to each other ("you know", a stutter) are one suggestion. */
  const fillerSuggestions = useMemo<Suggestion[]>(() => {
    const runs = fillerRuns(fillerWordIds, allWords);
    return runs.map(([from, to]) => {
      const span = allWords.slice(from, to + 1);
      return {
        key: span[0].id,
        start: span[0].start,
        label: contextAround(
          allWords,
          from,
          to,
          <span className="font-medium text-amber-600 line-through decoration-1 dark:text-amber-400">
            {span.map((w) => w.text).join(" ")}
          </span>
        ),
        cut: { start: padCutStart(span[0].start, allWords), end: span[span.length - 1].end, reason: "filler word" },
      };
    });
  }, [fillerWordIds, allWords]);

  const pauses = useMemo(() => silenceGaps ?? [], [silenceGaps]);
  const pauseSuggestions = useMemo<Suggestion[]>(
    () =>
      pauses.map((p) => {
        let before = -1;
        while (before + 1 < allWords.length && allWords[before + 1].start < p.start) before++;
        return {
          key: `${p.start}`,
          start: p.start,
          title: p.reason,
          label: contextAround(
            allWords,
            before + 1,
            before,
            <span className="font-mono text-amber-600 dark:text-amber-400">
              ⏸ {p.action === "shorten" ? "shorten" : "remove"} {(p.end - p.start).toFixed(1)}s
            </span>
          ),
          cut: { start: p.start, end: p.end, reason: p.action === "shorten" ? "shortened pause" : "long pause" },
        };
      }),
    [pauses, allWords]
  );

  const repeatSuggestions = useMemo<Suggestion[]>(
    () =>
      (repeats ?? []).flatMap((group) =>
        group.removed.map((take) => ({
          key: `${take.start}`,
          start: take.start,
          title: `Kept take: “${group.kept.text}” -- ${group.reason}`,
          label: <span className="line-through decoration-destructive/60">{take.text}</span>,
          cut: { start: padCutStart(take.start, allWords), end: take.end, reason: "repeated take" },
        }))
      ),
    [repeats, allWords]
  );

  const unwantedSuggestions = useMemo<Suggestion[]>(
    () =>
      (unwanted ?? []).map((u) => {
        const from = wordIndex.get(u.wordIds[0]) ?? 0;
        const to = wordIndex.get(u.wordIds[u.wordIds.length - 1]) ?? from;
        return {
          key: `${u.start}`,
          start: u.start,
          title: u.reason,
          label: (
            <>
              <span className="mr-1 rounded bg-destructive/15 px-1 text-[0.65rem] text-destructive">
                {CATEGORY_LABEL[u.category]}
              </span>
              {contextAround(
                allWords,
                from,
                to,
                <span className="font-medium text-destructive line-through decoration-1">{u.text}</span>
              )}
            </>
          ),
          cut: { start: padCutStart(u.start, allWords), end: u.end, reason: u.category },
        };
      }),
    [unwanted, wordIndex, allWords]
  );

  // Removing or keeping one suggestion takes it off its list.
  const dropFiller = (s: Suggestion) => {
    const [from, to] = [s.cut.start, s.cut.end];
    setFillerWordIds(
      fillerWordIds.filter((id) => {
        const w = allWords[wordIndex.get(id) ?? -1];
        return !w || w.end <= from || w.start >= to;
      })
    );
  };
  const dropPause = (s: Suggestion) => setSilenceGaps(pauses.filter((p) => `${p.start}` !== s.key));
  const dropRepeat = (s: Suggestion) =>
    setRepeats(
      (repeats ?? [])
        .map((g) => ({ ...g, removed: g.removed.filter((t) => `${t.start}` !== s.key) }))
        .filter((g) => g.removed.length > 0)
    );

  const dropUnwanted = (s: Suggestion) => setUnwanted((unwanted ?? []).filter((u) => `${u.start}` !== s.key));

  const anyRunning = detectingFillerWords || detectingPauses || detectingRepeats || detectingUnwanted;

  return (
    <div className="flex flex-col gap-5 text-xs">
      <Button variant="default" size="xs" onClick={() => find([...CLEANUP_TASKS])} disabled={anyRunning || !transcript}>
        <Sparkles className="size-3.5" />
        {anyRunning ? "Scanning…" : "Clean up all"}
      </Button>

      <SuggestionSection
        title="Mistakes & swearing"
        hint="Apologies and restarts (“sorry, sorry, let me say that again”), talk about the recording, and swear words."
        suggestions={unwantedSuggestions}
        running={detectingUnwanted}
        findLabel={unwanted ? "Nothing unwanted found" : "Find mistakes & swearing"}
        onFind={() => find(["unwanted"])}
        disabled={anyRunning || !transcript}
        error={errors.unwanted}
        onRemove={(s) => {
          addCut(s.cut.start, s.cut.end, s.cut.reason);
          dropUnwanted(s);
        }}
        onKeep={dropUnwanted}
        onRemoveAll={() => {
          addCuts(unwantedSuggestions.map((s) => s.cut));
          setUnwanted(null);
        }}
        onDismiss={() => setUnwanted(null)}
      />

      <SuggestionSection
        title="Filler words & stutters"
        suggestions={fillerSuggestions}
        running={detectingFillerWords}
        findLabel={fillersChecked ? "No filler words found" : "Find filler words"}
        onFind={() => find(["fillers"])}
        disabled={anyRunning || !transcript}
        error={errors.fillers}
        onRemove={(s) => {
          addCut(s.cut.start, s.cut.end, s.cut.reason);
          dropFiller(s);
        }}
        onKeep={dropFiller}
        onRemoveAll={() => {
          addCuts(fillerSuggestions.map((s) => s.cut));
          setFillerWordIds([]);
          setFillersChecked(false);
        }}
        onDismiss={() => setFillerWordIds([])}
      />

      <SuggestionSection
        title="Long pauses"
        suggestions={pauseSuggestions}
        running={detectingPauses}
        findLabel={silenceGaps ? "No pauses to cut" : "Find long pauses"}
        onFind={() => find(["pauses"])}
        disabled={anyRunning || !transcript}
        error={errors.pauses}
        onRemove={(s) => {
          addCut(s.cut.start, s.cut.end, s.cut.reason);
          dropPause(s);
        }}
        onKeep={dropPause}
        onRemoveAll={() => {
          addCuts(pauseSuggestions.map((s) => s.cut));
          setSilenceGaps(null);
        }}
        onDismiss={() => setSilenceGaps(null)}
      />

      <SuggestionSection
        title="Repeated takes"
        suggestions={repeatSuggestions}
        running={detectingRepeats}
        findLabel={repeats ? "No repeats found" : "Find repeats"}
        onFind={() => find(["repeats"])}
        disabled={anyRunning || !transcript}
        error={errors.repeats}
        onRemove={(s) => {
          addCut(s.cut.start, s.cut.end, s.cut.reason);
          dropRepeat(s);
        }}
        onKeep={dropRepeat}
        onRemoveAll={() => {
          addCuts(repeatSuggestions.map((s) => s.cut));
          setRepeats(null);
        }}
        onDismiss={() => setRepeats(null)}
      />
    </div>
  );
}

function SuggestionSection({
  title,
  hint,
  suggestions,
  running,
  findLabel,
  onFind,
  disabled,
  error,
  onRemove,
  onKeep,
  onRemoveAll,
  onDismiss,
}: {
  title: string;
  hint?: string;
  suggestions: Suggestion[];
  running: boolean;
  findLabel: string;
  onFind: () => void;
  disabled: boolean;
  error?: string;
  onRemove: (s: Suggestion) => void;
  onKeep: (s: Suggestion) => void;
  onRemoveAll: () => void;
  onDismiss: () => void;
}) {
  const seek = usePlayerStore((s) => s.seek);
  return (
    <div className="flex flex-col gap-2">
      <span className="text-muted-foreground" title={hint}>
        {title}
      </span>
      {suggestions.length > 0 ? (
        <>
          <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto rounded-md border border-border p-1">
            {suggestions.map((s) => (
              <li key={s.key} className="group flex items-start gap-1 rounded px-1.5 py-1 hover:bg-muted/60">
                <button
                  type="button"
                  onClick={() => seek(Math.max(0, s.start - 1))}
                  title={s.title ?? "Play from just before this"}
                  className="min-w-0 flex-1 text-left leading-snug"
                >
                  {s.label}
                </button>
                <button
                  type="button"
                  onClick={() => onKeep(s)}
                  title="Keep (not a cut)"
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(s)}
                  title="Remove this"
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-destructive"
                >
                  <Check className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <div className="flex gap-1.5">
            <Button variant="destructive" size="xs" className="flex-1" onClick={onRemoveAll}>
              Remove all {suggestions.length}
            </Button>
            <Button variant="ghost" size="xs" onClick={onDismiss}>
              Dismiss
            </Button>
          </div>
        </>
      ) : (
        <Button variant="outline" size="xs" onClick={onFind} disabled={disabled}>
          {running ? "Scanning…" : findLabel}
        </Button>
      )}
      {error && <p className="text-destructive">{error}</p>}
    </div>
  );
}
