"use client";

import { useState } from "react";
import { Download, Upload } from "lucide-react";
import { useProjectStore } from "@/stores/project-store";
import { useCaptionStyleStore } from "@/stores/caption-style-store";
import { Button } from "@/components/ui/button";
import type { ExportFormat } from "@transcriptcut/shared/types/publishing";
import { api, errorMessage, isAbort, type JobStatus } from "@/lib/api";
import { useJobPolling } from "@/lib/useJobPolling";

const FORMAT_OPTIONS: { value: ExportFormat; label: string }[] = [
  { value: "mp4", label: "MP4 video" },
  { value: "mp3", label: "MP3 audio" },
  { value: "wav", label: "WAV audio" },
];

type RenderJob = { status: JobStatus; error: string | null; downloadUrl: string | null };

export function ExportButton() {
  const projectId = useProjectStore((s) => s.id);
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [format, setFormat] = useState<ExportFormat>("mp4");
  const burnInCaptions = useCaptionStyleStore((s) => s.burnInCaptions);
  const captionStyle = useCaptionStyleStore((s) => s.style);
  const pollJob = useJobPolling();

  const handleExport = async () => {
    if (!projectId) return;
    setError(null);
    setDownloadUrl(null);
    setStatus("queued");

    try {
      const { jobId } = await api.post<{ jobId: string }>(`/api/projects/${projectId}/render`, {
        format,
        burnInCaptions,
        captionStyle: burnInCaptions ? captionStyle : undefined,
      });
      const job = await pollJob<RenderJob>(`/api/projects/${projectId}/render/${jobId}`, (j) => setStatus(j.status));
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
          <Button size="sm" onClick={handleExport} disabled={busy}>
            <Upload className="size-3.5" />
            {status === "queued" ? "Queued…" : status === "processing" ? "Rendering…" : "Export"}
          </Button>
        </>
      )}
    </div>
  );
}
