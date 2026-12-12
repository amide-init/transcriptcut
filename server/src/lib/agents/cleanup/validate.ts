import type { TranscriptWord } from "@transcriptcut/shared/types/transcript";
import type { CleanupPause, PauseAction } from "@transcriptcut/shared/types/cleanup";
import type { FillerCandidate } from "@/lib/ai/filler-words";
import type { PauseCandidate } from "./candidates";

/**
 * The validator: deterministic, no model. The model only ever returns
 * candidate keys and a choice per pause; every word id and time in the
 * result comes from the transcript, never from model output. Keys the model
 * made up are dropped (claude.md section 23: a bad answer must never
 * corrupt the project).
 */

/** How much of a pause "shorten" leaves, split around the cut. */
export const SHORTENED_PAUSE_SECONDS = 0.5;

export type PauseVerdict = { key: string; action: PauseAction | "keep"; reason: string };

export function validFillerWordIds(
  words: TranscriptWord[],
  alwaysFillerIds: string[],
  candidates: FillerCandidate[],
  confirmedKeys: string[]
): string[] {
  const confirmed = new Set(confirmedKeys);
  const ids = new Set([...alwaysFillerIds, ...candidates.filter((c) => confirmed.has(c.key)).flatMap((c) => c.wordIds)]);
  // Transcript order, and only ids that really exist.
  return words.filter((w) => ids.has(w.id)).map((w) => w.id);
}

export function validPauses(candidates: PauseCandidate[], verdicts: PauseVerdict[]): CleanupPause[] {
  const byKey = new Map(candidates.map((c) => [c.key, c]));
  const decided = new Set<string>();
  const pauses: CleanupPause[] = [];
  for (const verdict of verdicts) {
    const candidate = byKey.get(verdict.key);
    // Unknown key, a repeat, or a pause to keep: nothing to cut.
    if (!candidate || decided.has(verdict.key) || verdict.action === "keep") continue;
    decided.add(verdict.key);

    const half = verdict.action === "shorten" ? SHORTENED_PAUSE_SECONDS / 2 : 0;
    const start = candidate.start + half;
    const end = candidate.end - half;
    if (end - start < 0.05) continue;
    pauses.push({ start, end, action: verdict.action, reason: verdict.reason.slice(0, 200) });
  }
  return pauses.sort((a, b) => a.start - b.start);
}
