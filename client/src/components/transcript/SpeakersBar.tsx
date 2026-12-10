"use client";

import { useMemo, useState } from "react";
import { RotateCcw, Scissors, Users } from "lucide-react";
import { useTranscriptStore } from "@/stores/transcript-store";
import { useTimelineStore } from "@/stores/timeline-store";
import { useProjectStore } from "@/stores/project-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listSpeakers, speakerColor } from "@/lib/transcript/speakers";
import { cutsOf, cutsOverlapping, isFullyCut, padCutStart, wordSpanBounds } from "@transcriptcut/shared/timeline/cuts";

import type { Transcript } from "@transcriptcut/shared/types/transcript";
import { api, errorMessage, isAbort, type JobStatus } from "@/lib/api";
import { useJobPolling } from "@/lib/useJobPolling";

type Job = {
  status: JobStatus;
  totalChunks: number;
  completedChunks: number;
  error: string | null;
};

function SpeakerChip({
  name,
  color,
  segmentCount,
  allCut,
  onRename,
  onCutAll,
  onRestoreAll,
}: {
  name: string;
  color: string;
  segmentCount: number;
  allCut: boolean;
  onRename: (to: string) => void;
  onCutAll: () => void;
  onRestoreAll: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const commit = () => {
    setEditing(false);
    const to = draft.trim();
    if (to && to !== name) onRename(to);
  };

  return (
    <div className="flex items-center gap-1 rounded-full bg-muted py-0.5 pl-2 pr-1 text-xs">
      <span className={`size-2 shrink-0 rounded-full ${color}`} />
      {editing ? (
        <Input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setDraft(name);
              setEditing(false);
            }
          }}
          className="h-5 w-28 px-1 text-xs"
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setDraft(name);
            setEditing(true);
          }}
          title="Rename everywhere"
          className={allCut ? "text-muted-foreground line-through" : "hover:text-primary"}
        >
          {name}
        </button>
      )}
      <span className="text-muted-foreground">{segmentCount}</span>
      {allCut ? (
        <button
          type="button"
          onClick={onRestoreAll}
          title={`Restore everything ${name} said`}
          className="rounded-full p-1 text-muted-foreground hover:text-foreground"
        >
          <RotateCcw className="size-3" />
        </button>
      ) : (
        <button
          type="button"
          onClick={onCutAll}
          title={`Cut everything ${name} said`}
          className="rounded-full p-1 text-muted-foreground hover:text-destructive"
        >
          <Scissors className="size-3" />
        </button>
      )}
    </div>
  );
}

/**
 * Speaker tools above the transcript: detect speakers (background job, see
 * server lib/ai/diarization-job.ts), then rename a speaker everywhere, or
 * cut/restore everything they said. Cutting a speaker is ordinary cut
 * operations per segment, so render, captions and chapters all follow.
 */
export function SpeakersBar() {
  const projectId = useProjectStore((s) => s.id);
  const transcript = useTranscriptStore((s) => s.transcript);
  const setTranscript = useTranscriptStore((s) => s.setTranscript);
  const operations = useTimelineStore((s) => s.operations);
  const addCuts = useTimelineStore((s) => s.addCuts);
  const removeOperations = useTimelineStore((s) => s.removeOperations);

  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollJob = useJobPolling();

  const cuts = useMemo(() => cutsOf(operations), [operations]);
  const speakers = useMemo(() => listSpeakers(transcript), [transcript]);
  const allWords = useMemo(() => transcript?.segments.flatMap((s) => s.words) ?? [], [transcript]);

  if (!transcript || !projectId) return null;

  const detect = async () => {
    setError(null);
    setJob({ status: "queued", totalChunks: 0, completedChunks: 0, error: null });
    try {
      const { jobId } = await api.post<{ jobId: string }>(`/api/projects/${projectId}/speakers/detect`);
      const done = await pollJob<Job>(`/api/projects/${projectId}/speakers/detect/${jobId}`, setJob);
      if (done.status === "completed") {
        const { transcript } = await api.get<{ transcript: Transcript }>(`/api/projects/${projectId}/transcript`);
        setTranscript(transcript);
      } else {
        setError("Speakers couldn't be detected. Please try again.");
      }
      setJob(null);
    } catch (err) {
      if (isAbort(err)) return;
      setError(errorMessage(err, "Could not start speaker detection. Try again."));
      setJob(null);
    }
  };

  const rename = async (from: string, to: string) => {
    try {
      const data = await api.post<{ transcript: Transcript }>(`/api/projects/${projectId}/speakers/rename`, { from, to });
      setTranscript(data.transcript);
    } catch (err) {
      setError(errorMessage(err, "Could not rename the speaker. Try again."));
    }
  };

  const segmentsOf = (name: string) => transcript.segments.filter((s) => s.speaker === name && s.words.length > 0);

  const cutAll = (name: string) => {
    addCuts(
      segmentsOf(name)
        .filter((segment) => !isFullyCut(segment.words, cuts))
        .map((segment) => {
          const { start, end } = wordSpanBounds(segment.words, { start: segment.start, end: segment.end });
          return { start: padCutStart(start, allWords), end, reason: `speaker: ${name}` };
        })
    );
  };

  const restoreAll = (name: string) => {
    const ids = new Set<string>();
    for (const segment of segmentsOf(name)) {
      const { start, end } = wordSpanBounds(segment.words, { start: segment.start, end: segment.end });
      for (const cut of cutsOverlapping(start, end, cuts)) ids.add(cut.id);
    }
    removeOperations([...ids]);
  };

  const running = job !== null;
  const progress =
    job && job.totalChunks > 1 ? ` ${job.completedChunks}/${job.totalChunks}` : "";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {speakers.map((name) => {
        const segments = segmentsOf(name);
        return (
          <SpeakerChip
            key={name}
            name={name}
            color={speakerColor(name, speakers)}
            segmentCount={segments.length}
            allCut={segments.length > 0 && segments.every((s) => isFullyCut(s.words, cuts))}
            onRename={(to) => void rename(name, to)}
            onCutAll={() => cutAll(name)}
            onRestoreAll={() => restoreAll(name)}
          />
        );
      })}
      <Button
        variant="ghost"
        size="xs"
        onClick={detect}
        disabled={running}
        title={speakers.length > 0 ? "Re-detect speakers (replaces current labels)" : "Label who is speaking"}
      >
        <Users className="size-3.5" />
        {running ? `Detecting speakers…${progress}` : speakers.length > 0 ? "Re-detect" : "Detect speakers"}
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
}
