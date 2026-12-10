"use client";

import { useRef, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { ArrowDown, ArrowUp, ChevronLeft, Plus, X } from "lucide-react";
import { useProjectStore } from "@/stores/project-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, errorMessage, waitForJob, type JobStatus } from "@/lib/api";

type UploadAnswer<T = object> = (T & { success: true }) | { success: false; error: { message: string } };

type TranscriptionJob = {
  status: JobStatus;
  totalChunks: number;
  completedChunks: number;
  error: string | null;
};

const POLL_INTERVAL_MS = 1500;

/**
 * XHR rather than fetch: fetch has no upload-progress events, and a
 * multi-GB podcast upload with no progress bar looks hung.
 */
function uploadWithProgress<T = object>(
  url: string,
  file: File,
  onProgress: (fraction: number) => void
): Promise<UploadAnswer<T>> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      try {
        resolve(JSON.parse(xhr.responseText));
      } catch {
        reject(new Error("Invalid upload response"));
      }
    };
    xhr.onerror = () => reject(new Error("Upload failed"));
    xhr.send(file);
  });
}

type PickedFile = { key: string; file: File };

function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/**
 * New project: pick one video, or several to be played one after another
 * (put in order here, then joined into one video on the server before
 * transcription), so the editor always opens on a single source.
 */
export function UploadScreen() {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [nameDraft, setNameDraft] = useState("Untitled Project");
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploadFraction, setUploadFraction] = useState(0);
  const [uploadIndex, setUploadIndex] = useState(0);
  const [chunkProgress, setChunkProgress] = useState<{ done: number; total: number } | null>(null);

  const status = useProjectStore((s) => s.status);
  const error = useProjectStore((s) => s.error);
  const setStatus = useProjectStore((s) => s.setStatus);
  const setErrorState = useProjectStore((s) => s.setError);

  const addFiles = (list: FileList | null) => {
    const videos = Array.from(list ?? []).filter((f) => f.type.startsWith("video/"));
    if (videos.length === 0) return;
    setFiles((prev) => [...prev, ...videos.map((file) => ({ key: crypto.randomUUID(), file }))]);
    if (nameDraft === "Untitled Project" && files.length === 0) {
      setNameDraft(videos[0].name.replace(/\.[^.]+$/, "") || "Untitled Project");
    }
  };

  const move = (index: number, by: -1 | 1) => {
    setFiles((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item);
      return next;
    });
  };

  const remove = (key: string) => setFiles((prev) => prev.filter((f) => f.key !== key));

  /** Uploads the files and, for more than one, joins them; false if it failed (the error is already shown). */
  const uploadAll = async (projectId: string): Promise<boolean> => {
    setStatus("uploading");
    setUploadFraction(0);
    setUploadIndex(0);

    if (files.length === 1) {
      const { file } = files[0];
      try {
        const uploaded = await uploadWithProgress(
          `/api/projects/${projectId}/upload?filename=${encodeURIComponent(file.name)}`,
          file,
          setUploadFraction
        );
        if (!uploaded.success) {
          setErrorState(uploaded.error.message);
          return false;
        }
        return true;
      } catch {
        setErrorState("Could not upload the video. Try again.");
        return false;
      }
    }

    const partIds: string[] = [];
    for (const [index, { file }] of files.entries()) {
      setUploadIndex(index);
      setUploadFraction(0);
      try {
        const uploaded = await uploadWithProgress<{ partId: string }>(
          `/api/projects/${projectId}/upload/parts?filename=${encodeURIComponent(file.name)}`,
          file,
          setUploadFraction
        );
        if (!uploaded.success) {
          setErrorState(`${file.name}: ${uploaded.error.message}`);
          return false;
        }
        partIds.push(uploaded.partId);
      } catch {
        setErrorState(`Could not upload ${file.name}. Try again.`);
        return false;
      }
    }

    setStatus("joining");
    try {
      const { jobId } = await api.post<{ jobId: string }>(`/api/projects/${projectId}/upload/join`, { partIds });
      const job = await waitForJob<{ status: JobStatus; error: string | null }>(
        `/api/projects/${projectId}/upload/join/${jobId}`,
        { intervalMs: POLL_INTERVAL_MS }
      );
      if (job.status === "failed") {
        setErrorState(job.error ?? "The videos could not be joined. Please try again.");
        return false;
      }
      return true;
    } catch (err) {
      setErrorState(errorMessage(err, "Could not join the videos. Try again."));
      return false;
    }
  };

  const handleCreate = async () => {
    if (files.length === 0) return;
    setStatus("creating");

    let projectId: string;
    try {
      const created = await api.post<{ project: { id: string } }>("/api/projects", {
        name: nameDraft || "Untitled Project",
      });
      projectId = created.project.id;
    } catch (err) {
      setErrorState(errorMessage(err, "Could not create the project. Is the server running?"));
      return;
    }

    if (!(await uploadAll(projectId))) return;

    setStatus("transcribing");
    setChunkProgress(null);
    try {
      const { jobId } = await api.post<{ jobId: string }>(`/api/projects/${projectId}/transcribe`, {});
      const job = await waitForJob<TranscriptionJob>(`/api/projects/${projectId}/transcribe/${jobId}`, {
        intervalMs: POLL_INTERVAL_MS,
        onProgress: (j) =>
          setChunkProgress(j.totalChunks > 0 ? { done: j.completedChunks, total: j.totalChunks } : null),
      });
      if (job.status === "failed") {
        setErrorState("The video could not be transcribed. Please try again.");
        return;
      }
    } catch (err) {
      setErrorState(errorMessage(err, "Could not reach the transcription service. Try again."));
      return;
    }

    navigate(`/editor/${projectId}`);
  };

  const busy = status === "creating" || status === "uploading" || status === "joining" || status === "transcribing";

  const buttonLabel =
    status === "creating"
      ? "Creating project…"
      : status === "uploading"
        ? files.length > 1
          ? `Uploading ${uploadIndex + 1} of ${files.length}… ${Math.round(uploadFraction * 100)}%`
          : `Uploading… ${Math.round(uploadFraction * 100)}%`
        : status === "joining"
          ? `Joining ${files.length} videos…`
          : status === "transcribing"
            ? chunkProgress && chunkProgress.total > 1
              ? `Transcribing… ${chunkProgress.done}/${chunkProgress.total}`
              : "Transcribing…"
            : files.length > 1
              ? `Create project from ${files.length} videos`
              : "Create project";

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        {!busy && (
          <Link
            to="/"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="size-4" />
            Projects
          </Link>
        )}

        <div className="space-y-1.5">
          <h1 className="text-xl font-medium">New project</h1>
          <p className="text-[0.9rem] leading-relaxed text-muted-foreground">
            Upload a video and its transcript appears automatically. Add more
            than one and they play one after another, in the order below.
          </p>
        </div>

        <div className="space-y-3">
          <Input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            placeholder="Project name"
            disabled={busy}
          />

          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            multiple
            className="hidden"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />

          {files.length === 0 ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                addFiles(e.dataTransfer.files);
              }}
              className={`flex w-full flex-col items-center gap-1 rounded-md border border-dashed px-4 py-8 text-sm transition-colors ${
                dragging ? "border-foreground bg-muted" : "border-border hover:bg-muted/50"
              }`}
            >
              <span className="font-medium">Choose videos</span>
              <span className="text-xs text-muted-foreground">or drop them here — one or several</span>
            </button>
          ) : (
            <ol
              className="divide-y rounded-md border"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (!busy) addFiles(e.dataTransfer.files);
              }}
            >
              {files.map(({ key, file }, index) => (
                <li key={key} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="w-5 shrink-0 font-mono text-xs text-muted-foreground">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate" title={file.name}>
                    {file.name}
                  </span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{formatSize(file.size)}</span>
                  <div className="flex shrink-0 items-center">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${file.name} up`}
                      disabled={busy || index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${file.name} down`}
                      disabled={busy || index === files.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${file.name}`}
                      disabled={busy}
                      onClick={() => remove(key)}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
            </ol>
          )}

          {files.length > 0 && (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={busy}>
                <Plus className="size-4" />
                Add video
              </Button>
              <Button onClick={() => void handleCreate()} disabled={busy} className="flex-1">
                {buttonLabel}
              </Button>
            </div>
          )}
        </div>

        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : (
          <p className="font-mono text-xs text-muted-foreground">
            mp4, mov, webm — long episodes welcome; transcription runs in chunks
          </p>
        )}
      </div>
    </div>
  );
}
