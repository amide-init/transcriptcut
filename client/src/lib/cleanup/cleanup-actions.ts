import { padCutStart } from "@transcriptcut/shared/timeline/cuts";
import type { CleanupRange, CleanupResult, CleanupTask } from "@transcriptcut/shared/types/cleanup";
import type { TranscriptWord } from "@transcriptcut/shared/types/transcript";
import { api, waitForJob, type JobStatus } from "@/lib/api";
import { useTimelineStore } from "@/stores/timeline-store";
import { useTranscriptStore } from "@/stores/transcript-store";

/**
 * Running the cleanup agent and acting on its proposals, shared by the AI
 * tools panel (whole transcript) and each paragraph's "Clean up" button
 * (just that paragraph).
 */

export type CleanupJob = { status: JobStatus; result: CleanupResult | null; error: string | null };

/** Runs the agent and waits for its proposals. Throws with the server's message on failure. */
export async function runCleanup(
  projectId: string,
  tasks: CleanupTask[],
  options: {
    range?: CleanupRange;
    signal?: AbortSignal;
    /** How to wait for the job; components pass useJobPolling's, so leaving the page stops polling. */
    poll?: (url: string) => Promise<CleanupJob>;
  } = {}
): Promise<CleanupResult> {
  const { jobId } = await api.post<{ jobId: string }>(`/api/projects/${projectId}/cleanup`, {
    tasks,
    range: options.range,
  });
  const url = `/api/projects/${projectId}/cleanup/${jobId}`;
  const job = options.poll ? await options.poll(url) : await waitForJob<CleanupJob>(url, { signal: options.signal });
  if (job.status !== "completed" || !job.result) throw new Error(job.error ?? "The cleanup agent failed. Please try again.");
  return job.result;
}

const overlaps = (a: { start: number; end: number }, b: CleanupRange) => a.start < b.end && a.end > b.start;

/**
 * Puts a run's proposals in the store. A whole-transcript run replaces each
 * list it covered; a ranged run replaces only what lay inside its range, so
 * cleaning one paragraph keeps the proposals already listed for the rest.
 */
export function applyCleanupResult(result: CleanupResult, range?: CleanupRange): void {
  const store = useTranscriptStore.getState();
  const words = store.transcript?.segments.flatMap((s) => s.words) ?? [];
  const wordById = new Map(words.map((w) => [w.id, w]));
  const outside = <T extends { start: number; end: number }>(items: T[] | null): T[] =>
    range ? (items ?? []).filter((i) => !overlaps(i, range)) : [];

  if (result.fillerWordIds) {
    const kept = store.fillerWordIds.filter((id) => {
      const w = wordById.get(id);
      return range && w && !overlaps(w, range);
    });
    const ids = new Set([...kept, ...result.fillerWordIds]);
    store.setFillerWordIds(words.filter((w) => ids.has(w.id)).map((w) => w.id));
  }
  if (result.pauses) {
    store.setSilenceGaps([...outside(store.silenceGaps), ...result.pauses].sort((a, b) => a.start - b.start));
  }
  if (result.repeats) {
    const kept = range
      ? (store.repeats ?? [])
          .map((g) => ({ ...g, removed: g.removed.filter((t) => !overlaps(t, range)) }))
          .filter((g) => g.removed.length > 0)
      : [];
    store.setRepeats([...kept, ...result.repeats]);
  }
  if (result.unwanted) {
    store.setUnwanted([...outside(store.unwanted), ...result.unwanted].sort((a, b) => a.start - b.start));
  }
}

/** Flagged words next to each other ("you know", a stutter) as [first, last] indices into `words`. */
export function fillerRuns(fillerWordIds: string[], words: TranscriptWord[]): [number, number][] {
  const index = new Map(words.map((w, i) => [w.id, i]));
  const indices = fillerWordIds
    .map((id) => index.get(id))
    .filter((i): i is number => i !== undefined)
    .sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const i of indices) {
    const last = runs[runs.length - 1];
    if (last && i === last[1] + 1) last[1] = i;
    else runs.push([i, i]);
  }
  return runs;
}

/** How many filler and unwanted proposals lie inside a range (a paragraph's "Remove N"). */
export function flaggedCountIn(range: CleanupRange): number {
  const { transcript, fillerWordIds, unwanted } = useTranscriptStore.getState();
  const words = transcript?.segments.flatMap((s) => s.words) ?? [];
  const runs = fillerRuns(fillerWordIds, words).filter(([a, b]) =>
    overlaps({ start: words[a].start, end: words[b].end }, range)
  );
  return runs.length + (unwanted ?? []).filter((u) => overlaps(u, range)).length;
}

/**
 * Cuts every filler and unwanted proposal inside a range, as one undo
 * step, and takes them off their lists.
 */
export function removeFlaggedIn(range: CleanupRange): void {
  const store = useTranscriptStore.getState();
  const words = store.transcript?.segments.flatMap((s) => s.words) ?? [];
  const cuts: { start: number; end: number; reason: string }[] = [];
  const removedIds = new Set<string>();

  for (const [a, b] of fillerRuns(store.fillerWordIds, words)) {
    if (!overlaps({ start: words[a].start, end: words[b].end }, range)) continue;
    cuts.push({ start: padCutStart(words[a].start, words), end: words[b].end, reason: "filler word" });
    for (const w of words.slice(a, b + 1)) removedIds.add(w.id);
  }
  const unwantedHere = (store.unwanted ?? []).filter((u) => overlaps(u, range));
  for (const u of unwantedHere) {
    cuts.push({ start: padCutStart(u.start, words), end: u.end, reason: u.category });
  }
  if (cuts.length === 0) return;

  useTimelineStore.getState().addCuts(cuts);
  store.setFillerWordIds(store.fillerWordIds.filter((id) => !removedIds.has(id)));
  if (store.unwanted) store.setUnwanted(store.unwanted.filter((u) => !unwantedHere.includes(u)));
}
