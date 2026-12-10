"use client";

import { useCallback, useEffect, useState } from "react";
import { BookOpenText, Clapperboard, Sparkles } from "lucide-react";
import { useProjectStore } from "@/stores/project-store";
import { usePlayerStore } from "@/stores/player-store";
import { useTimelineStore } from "@/stores/timeline-store";
import { useTranscriptStore } from "@/stores/transcript-store";
import { useSceneSuggestionStore } from "@/stores/scene-suggestion-store";
import { operationsForSuggestions, suggestionsFromChapters, type SceneSuggestion } from "@/lib/scenes/suggestions";
import { formatTimecode } from "@/lib/timeline/format";
import { Button } from "@/components/ui/button";
import type { ResolvedChapter } from "@transcriptcut/shared/types/publishing";
import { api, errorMessage, isAbort, type JobStatus } from "@/lib/api";
import { useJobPolling } from "@/lib/useJobPolling";

type ShotJob = { id: string; status: JobStatus; shots: number[] | null; error: string | null };

const POLL_MS = 1500;

/**
 * Builds scenes for you, for review: AI suggestions (topic changes, landed
 * on shot changes when detected), or scenes from the episode's chapters.
 * Nothing changes until Apply, which adds the kept scenes -- and, if
 * chosen, a numbered title card for each -- as one undo step.
 */
export function SceneSuggestions() {
  const projectId = useProjectStore((s) => s.id);
  const seek = usePlayerStore((s) => s.seek);
  const operations = useTimelineStore((s) => s.operations);
  const applyChange = useTimelineStore((s) => s.applyChange);
  const transcript = useTranscriptStore((s) => s.transcript);
  const { suggestions, source, shots, setSuggestions, update, clear, setShots } = useSceneSuggestionStore();

  const [busy, setBusy] = useState<"suggest" | "chapters" | "shots" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [withCards, setWithCards] = useState(true);
  const pollJob = useJobPolling({ intervalMs: POLL_MS });

  const followShots = useCallback(
    async (jobId: string) => {
      setBusy("shots");
      try {
        const job = await pollJob<ShotJob>(`/api/projects/${projectId}/scenes/shots/${jobId}`);
        if (job.status === "completed") setShots(job.shots ?? []);
        else setError(job.error ?? "Shot detection failed.");
        setBusy(null);
      } catch (err) {
        if (isAbort(err)) return;
        setError(errorMessage(err, "Shot detection stopped responding. Try again."));
        setBusy(null);
      }
    },
    [projectId, pollJob, setShots]
  );

  // Pick up the last detection (or one still running) when the panel opens.
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    api
      .get<{ job: ShotJob | null }>(`/api/projects/${projectId}/scenes/shots`)
      .then(({ job }) => {
        if (cancelled || !job) return;
        if (job.status === "completed") setShots(job.shots ?? []);
        else if (job.status === "queued" || job.status === "processing") void followShots(job.id);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId, followShots, setShots]);

  /** Runs one panel action, showing its error (the server's, or `fallback` if it didn't answer). */
  const run = async (kind: "suggest" | "chapters", fallback: string, action: () => Promise<void>) => {
    if (!projectId) return;
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err, fallback));
    } finally {
      setBusy(null);
    }
  };

  const detectShots = async () => {
    if (!projectId) return;
    setError(null);
    try {
      const { jobId } = await api.post<{ jobId: string }>(`/api/projects/${projectId}/scenes/shots`);
      void followShots(jobId);
    } catch (err) {
      setError(errorMessage(err, "Could not start shot detection. Try again."));
    }
  };

  const suggest = () =>
    run("suggest", "Could not reach the server. Try again.", async () => {
      const { suggestions } = await api.post<{ suggestions: SceneSuggestion[] }>(`/api/projects/${projectId}/scenes/suggest`);
      if (suggestions.length === 0) setError("No clear topic changes were found.");
      else setSuggestions(suggestions, "ai");
    });

  const fromChapters = () =>
    run("chapters", "Could not reach the server. Try again.", async () => {
      const { chapters } = await api.get<{ chapters: ResolvedChapter[] }>(`/api/projects/${projectId}/publishing`);
      if (chapters.length < 2) setError("Generate chapters in the Publish panel first.");
      else setSuggestions(suggestionsFromChapters(chapters, transcript?.segments.flatMap((s) => s.words) ?? []), "manual");
    });

  const apply = () => {
    const kept = (suggestions ?? []).filter((s) => s.keep && s.title.trim());
    if (kept.length === 0) return;
    const { added, removedIds } = operationsForSuggestions(
      kept.map((s) => ({ ...s, title: s.title.trim() })),
      operations,
      { withCards, source }
    );
    applyChange(added, removedIds);
    clear();
  };

  const keptCount = suggestions?.filter((s) => s.keep).length ?? 0;

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-1.5">
        <Button variant="outline" size="sm" onClick={() => void suggest()} disabled={busy !== null || !transcript}>
          <Sparkles className="size-3.5" />
          {busy === "suggest" ? "Thinking…" : "Suggest scenes"}
        </Button>
        <Button variant="outline" size="sm" onClick={() => void fromChapters()} disabled={busy !== null}>
          <BookOpenText className="size-3.5" />
          From chapters
        </Button>
      </div>
      <div className="flex items-center justify-between gap-2 text-muted-foreground">
        <span>
          {busy === "shots"
            ? "Finding shot changes…"
            : shots === null
              ? "Find camera cuts to line scenes up with them."
              : `${shots.length} shot change${shots.length === 1 ? "" : "s"} found${shots.length > 0 ? " -- suggestions snap to them" : ""}.`}
        </span>
        <Button variant="ghost" size="xs" onClick={() => void detectShots()} disabled={busy !== null}>
          <Clapperboard className="size-3" />
          {shots === null ? "Find" : "Again"}
        </Button>
      </div>
      {error && <p className="rounded-md bg-destructive/10 p-2 text-destructive">{error}</p>}

      {suggestions && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-primary/40 bg-primary/5 p-2">
          <span className="font-medium">
            {source === "ai" ? "Suggested scenes" : "Scenes from chapters"} -- review, then apply
          </span>
          <ol className="flex flex-col gap-1">
            {suggestions.map((s) => (
              <li key={s.key} className="flex items-start gap-1.5">
                <input
                  type="checkbox"
                  checked={s.keep}
                  onChange={(e) => update(s.key, { keep: e.target.checked })}
                  aria-label={`Keep ${s.title}`}
                  className="mt-1.5 accent-primary"
                />
                <div className="min-w-0 flex-1">
                  <input
                    value={s.title}
                    maxLength={60}
                    onChange={(e) => update(s.key, { title: e.target.value.replace(/[{}\\]/g, "") })}
                    aria-label="Scene name"
                    className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 hover:border-border focus:border-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => seek(s.at)}
                    className="flex w-full items-baseline gap-1.5 px-1 text-left text-muted-foreground hover:text-foreground"
                    title="Jump here"
                  >
                    <span className="font-mono tabular-nums">{formatTimecode(s.at)}</span>
                    {s.onShot && <span className="rounded bg-primary/15 px-1 text-primary">on a cut</span>}
                    {s.excerpt && <span className="truncate">{s.excerpt}</span>}
                  </button>
                </div>
              </li>
            ))}
          </ol>
          <label className="flex items-center gap-1.5 text-muted-foreground">
            <input type="checkbox" checked={withCards} onChange={(e) => setWithCards(e.target.checked)} className="accent-primary" />
            Add a numbered title card to each scene
          </label>
          <div className="flex justify-end gap-1.5">
            <Button variant="ghost" size="xs" onClick={clear}>
              Dismiss
            </Button>
            <Button size="xs" onClick={apply} disabled={keptCount === 0}>
              Apply {keptCount} scene{keptCount === 1 ? "" : "s"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
