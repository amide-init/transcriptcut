"use client";

import { useMemo, useState } from "react";
import { useTranscriptStore } from "@/stores/transcript-store";
import { useTimelineStore } from "@/stores/timeline-store";
import { useProjectStore } from "@/stores/project-store";
import { padCutStart } from "@transcriptcut/shared/timeline/cuts";
import type { CleanupResult, CleanupTask } from "@transcriptcut/shared/types/cleanup";
import { Button } from "@/components/ui/button";
import { api, errorMessage, isAbort, type JobStatus } from "@/lib/api";
import { useJobPolling } from "@/lib/useJobPolling";

type CleanupJob = { status: JobStatus; result: CleanupResult | null; error: string | null };

/**
 * Filler-word, long-pause and repeated-take cleanup. Every button runs the server's cleanup
 * agent (lib/agents/cleanup), which only proposes: flagged words and pauses
 * are highlighted, and nothing is cut until Remove is clicked.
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

  const projectId = useProjectStore((s) => s.id);
  const addCuts = useTimelineStore((s) => s.addCuts);
  const pollJob = useJobPolling({ concurrent: true });

  const [detectingPauses, setDetectingPauses] = useState(false);
  const [detectingRepeats, setDetectingRepeats] = useState(false);
  const [fillersChecked, setFillersChecked] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<CleanupTask, string>>>({});

  const allWords = useMemo(
    () => transcript?.segments.flatMap((seg) => seg.words) ?? [],
    [transcript]
  );

  /** Starts the agent for one task and waits for its proposals. */
  const runCleanup = async (task: CleanupTask): Promise<CleanupResult | null> => {
    if (!projectId) return null;
    setErrors((e) => ({ ...e, [task]: undefined }));
    try {
      const { jobId } = await api.post<{ jobId: string }>(`/api/projects/${projectId}/cleanup`, { tasks: [task] });
      const job = await pollJob<CleanupJob>(`/api/projects/${projectId}/cleanup/${jobId}`);
      if (job.status === "completed" && job.result) return job.result;
      setErrors((e) => ({ ...e, [task]: job.error ?? "The cleanup agent failed. Please try again." }));
    } catch (err) {
      if (!isAbort(err)) setErrors((e) => ({ ...e, [task]: errorMessage(err, "Could not start the cleanup agent.") }));
    }
    return null;
  };

  const handleFindFillerWords = async () => {
    setDetectingFillerWords(true);
    setFillersChecked(false);
    const result = await runCleanup("fillers");
    setFillerWordIds(result?.fillerWordIds ?? []);
    setFillersChecked(result !== null);
    setDetectingFillerWords(false);
  };

  const handleRemoveFillerWords = () => {
    const fillerWordIdSet = new Set(fillerWordIds);
    addCuts(
      allWords
        .filter((word) => fillerWordIdSet.has(word.id))
        .map((word) => ({ start: padCutStart(word.start, allWords), end: word.end, reason: "filler word" }))
    );
    setFillerWordIds([]);
    setFillersChecked(false);
  };

  const handleFindSilences = async () => {
    setDetectingPauses(true);
    const result = await runCleanup("pauses");
    // The transcript and timeline highlight these ranges.
    setSilenceGaps(result ? (result.pauses ?? []) : null);
    setDetectingPauses(false);
  };

  const pauses = silenceGaps ?? [];

  const handleRemoveSilences = () => {
    addCuts(
      pauses.map((p) => ({ start: p.start, end: p.end, reason: p.action === "shorten" ? "shortened pause" : "long pause" }))
    );
    setSilenceGaps(null);
  };

  const handleFindRepeats = async () => {
    setDetectingRepeats(true);
    const result = await runCleanup("repeats");
    // The transcript highlights the takes that would be cut.
    setRepeats(result ? (result.repeats ?? []) : null);
    setDetectingRepeats(false);
  };

  const takesToCut = repeats?.flatMap((r) => r.removed) ?? [];

  const handleRemoveRepeats = () => {
    addCuts(takesToCut.map((s) => ({ start: padCutStart(s.start, allWords), end: s.end, reason: "repeated take" })));
    setRepeats(null);
  };

  const shortened = pauses.filter((p) => p.action === "shorten").length;

  return (
    <div className="flex flex-col gap-5 text-xs">
      <div className="flex flex-col gap-2">
        <span className="text-muted-foreground">Filler words</span>
        {fillerWordIds.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <Button variant="destructive" size="xs" onClick={handleRemoveFillerWords}>
              Remove {fillerWordIds.length === 1 ? "1 filler word" : `${fillerWordIds.length} filler words`}
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setFillerWordIds([])}>
              Dismiss
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            size="xs"
            onClick={handleFindFillerWords}
            disabled={detectingFillerWords || !transcript}
          >
            {detectingFillerWords ? "Scanning…" : fillersChecked ? "No filler words found" : "Find filler words"}
          </Button>
        )}
        {errors.fillers && <p className="text-destructive">{errors.fillers}</p>}
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-muted-foreground">Long pauses</span>
        {pauses.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <Button variant="destructive" size="xs" onClick={handleRemoveSilences}>
              Remove {pauses.length === 1 ? "1 pause" : `${pauses.length} pauses`}
              {shortened > 0 && ` (${shortened} shortened)`}
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setSilenceGaps(null)}>
              Dismiss
            </Button>
          </div>
        ) : (
          <Button variant="outline" size="xs" onClick={handleFindSilences} disabled={detectingPauses || !transcript}>
            {detectingPauses ? "Scanning…" : silenceGaps ? "No pauses to cut" : "Find long pauses"}
          </Button>
        )}
        {errors.pauses && <p className="text-destructive">{errors.pauses}</p>}
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-muted-foreground">Repeated takes</span>
        {takesToCut.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <Button variant="destructive" size="xs" onClick={handleRemoveRepeats}>
              Remove {takesToCut.length === 1 ? "1 repeated take" : `${takesToCut.length} repeated takes`}
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setRepeats(null)}>
              Dismiss
            </Button>
          </div>
        ) : (
          <Button variant="outline" size="xs" onClick={handleFindRepeats} disabled={detectingRepeats || !transcript}>
            {detectingRepeats ? "Scanning…" : repeats ? "No repeats found" : "Find repeats"}
          </Button>
        )}
        {errors.repeats && <p className="text-destructive">{errors.repeats}</p>}
      </div>
    </div>
  );
}
