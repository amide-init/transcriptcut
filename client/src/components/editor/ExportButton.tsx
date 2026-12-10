"use client";

import { useState } from "react";
import { Download, Upload } from "lucide-react";
import { useProjectStore } from "@/stores/project-store";
import { useCaptionStyleStore } from "@/stores/caption-style-store";
import { Button } from "@/components/ui/button";
import type { ExportFormat } from "@transcriptcut/shared/types/publishing";
import { api, errorMessage, isAbort, type JobStatus } from "@/lib/api";
import { useJobPolling } from "@/lib/useJobPolling";
import { renderProgressLabel, type RenderJob } from "@/lib/render-progress";
import { formatSpeed, PLAYBACK_SPEEDS, toPlaybackSpeed } from "@transcriptcut/shared/timeline/speed";

const FORMAT_OPTIONS: { value: ExportFormat; label: string }[] = [
  { value: "mp4", label: "MP4 video" },
  { value: "mp3", label: "MP3 audio" },
  { value: "wav", label: "WAV audio" },
];

export function ExportButton() {
  const projectId = useProjectStore((s) => s.id);
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The latest poll of a running render, for its progress bar.
  const [job, setJob] = useState<RenderJob | null>(null);
  const [format, setFormat] = useState<ExportFormat>("mp4");
  const burnInCaptions = useCaptionStyleStore((s) => s.burnInCaptions);
  const captionStyle = useCaptionStyleStore((s) => s.style);
  const pollJob = useJobPolling();
  // Saved on the project: the render reads it from there.
  const speed = useProjectStore((s) => s.speed);
  const setSpeed = useProjectStore((s) => s.setSpeed);

  const handleExport = async () => {
    if (!projectId) return;
    setError(null);
    setDownloadUrl(null);
    setJob(null);
    setStatus("queued");

    try {
      const { jobId } = await api.post<{ jobId: string }>(`/api/projects/${projectId}/render`, {
        format,
        burnInCaptions,
        captionStyle: burnInCaptions ? captionStyle : undefined,
      });
      const job = await pollJob<RenderJob>(`/api/projects/${projectId}/render/${jobId}`, (j) => {
        setStatus(j.status);
        setJob(j);
      });
      if (job.status === "completed") setDownloadUrl(job.downloadUrl);
      else setError(job.error ?? "Render failed.");
    } catch (err) {
      if (isAbort(err)) return;
      setError(errorMessage(err, "Could not start the render. Please try again."));
      setStatus("failed");
    }
  };

  const busy = status === "queued" || status === "processing";

  return (
    <div className="flex items-center gap-3">
      {error && <span className="text-xs text-destructive">{error}</span>}
      {busy && (
        <div className="flex min-w-48 flex-col gap-1" role="status" aria-live="polite">
          <span className="text-xs tabular-nums text-muted-foreground">{renderProgressLabel(job)}</span>
          <div
            className="h-1 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Render progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.floor((job?.progress ?? 0) * 100)}
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-700 ease-out"
              style={{ width: `${(job?.progress ?? 0) * 100}%` }}
            />
          </div>
        </div>
      )}
      {status === "completed" && downloadUrl ? (
        <>
          <Button asChild size="sm">
            <a href={downloadUrl} download>
              <Download className="size-3.5" />
              Download
            </a>
          </Button>
          <Button variant="ghost" size="xs" onClick={handleExport}>
            Re-export
          </Button>
        </>
      ) : (
        <>
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as ExportFormat)}
            disabled={busy}
            aria-label="Export format"
            className="h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground"
          >
            {FORMAT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select
            value={speed}
            onChange={(e) => setSpeed(toPlaybackSpeed(Number(e.target.value)))}
            disabled={busy}
            aria-label="Export speed"
            title="The whole export plays this much faster (pitch kept). The preview follows it."
            className="h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground"
          >
            {PLAYBACK_SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s === 1 ? "Normal speed" : `${formatSpeed(s)} speed`}
              </option>
            ))}
          </select>
          <Button size="sm" onClick={handleExport} disabled={busy}>
            <Upload className="size-3.5" />
            {status === "queued" ? "Queued…" : status === "processing" ? "Rendering…" : "Export"}
          </Button>
        </>
      )}
    </div>
  );
}
