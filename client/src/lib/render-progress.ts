import type { JobStatus } from "@/lib/api";

/** GET /api/projects/:id/render/:jobId, as the export and clip buttons read it. */
export type RenderJob = {
  status: JobStatus;
  error: string | null;
  downloadUrl: string | null;
  /** 0-1 across the render's passes. */
  progress: number;
  /** The pass running now, while processing. */
  stage: "edit" | "loudness" | "audio" | "video" | null;
  /** The server's estimate, or null while it's too early to say. */
  secondsLeft: number | null;
};

const STAGE_LABELS: Record<NonNullable<RenderJob["stage"]>, string> = {
  edit: "Cutting audio",
  loudness: "Measuring loudness",
  audio: "Rendering audio",
  video: "Rendering video",
};

/** "about 40s left", "about 3 min left", "about 1 h 5 min left". */
export function formatTimeLeft(seconds: number): string {
  if (seconds < 60) return `about ${Math.max(5, Math.ceil(seconds / 5) * 5)}s left`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `about ${minutes} min left`;
  return `about ${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
}

/** What a render button says while its job runs: "Rendering video… 42% · about 3 min left". */
export function renderProgressLabel(job: Pick<RenderJob, "status" | "progress" | "stage" | "secondsLeft"> | null): string {
  if (!job || job.status === "queued") return "Queued…";
  const stage = job.stage ? STAGE_LABELS[job.stage] : "Rendering";
  const percent = `${Math.floor(Math.min(1, Math.max(0, job.progress)) * 100)}%`;
  const left = job.secondsLeft !== null ? ` · ${formatTimeLeft(job.secondsLeft)}` : "";
  return `${stage}… ${percent}${left}`;
}
