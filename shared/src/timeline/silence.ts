import type { Transcript } from "../types/transcript";

export type SilenceGap = {
  start: number;
  end: number;
};

export const DEFAULT_SILENCE_THRESHOLD = 1.5;

/**
 * Finds gaps between consecutive transcript words (across segment
 * boundaries too) longer than the threshold, per claude.md section 27 #4.
 * Purely algorithmic: these are only the candidates. The cleanup agent
 * (server/src/lib/agents/cleanup) decides which to remove, shorten or keep.
 */
export function detectSilences(
  transcript: Transcript,
  thresholdSeconds: number = DEFAULT_SILENCE_THRESHOLD
): SilenceGap[] {
  const words = transcript.segments.flatMap((s) => s.words);
  const gaps: SilenceGap[] = [];

  for (let i = 0; i < words.length - 1; i++) {
    const start = words[i].end;
    const end = words[i + 1].start;
    if (end - start >= thresholdSeconds) {
      gaps.push({ start, end });
    }
  }

  return gaps;
}
