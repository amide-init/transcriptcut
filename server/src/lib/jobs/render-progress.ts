import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";

/**
 * The passes a render runs, in order: cutting the program's audio out of
 * the source once (edit), measuring its loudness, cleaning it up into the
 * output audio, and encoding the video. Only the encode touches video
 * frames, so it's nearly all of the time.
 */
export type RenderStage = "edit" | "loudness" | "audio" | "video";

/** Each stage's share of the bar, for a render that runs these stages. */
export function stageWeights(stages: readonly RenderStage[]): Map<RenderStage, number> {
  // Rough shares of wall time: decoding audio alone is fast next to
  // decoding, filtering and encoding the video.
  const cost: Record<RenderStage, number> = stages.includes("video")
    ? { edit: 0.08, loudness: 0.04, audio: 0.03, video: 0.85 }
    : { edit: 0.5, loudness: 0.25, audio: 0.25, video: 0 };
  const total = stages.reduce((sum, s) => sum + cost[s], 0);
  return new Map(stages.map((s) => [s, total > 0 ? cost[s] / total : 1 / stages.length]));
}

/** Overall 0-1 progress: the stages before this one done, plus this one's fraction. */
export function overallProgress(stages: readonly RenderStage[], stage: RenderStage, fraction: number): number {
  const weights = stageWeights(stages);
  let done = 0;
  for (const s of stages) {
    if (s === stage) break;
    done += weights.get(s) ?? 0;
  }
  const clamped = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  return Math.min(1, done + (weights.get(stage) ?? 0) * clamped);
}

/**
 * Seconds left, from how long the render has run and how far it got, or
 * null while that's too early to say (the first seconds go to setup, so an
 * estimate from them is wild).
 */
export function estimateSecondsLeft(elapsedSeconds: number, progress: number): number | null {
  if (elapsedSeconds < 5 || progress < 0.03 || progress >= 1) return null;
  return Math.round((elapsedSeconds * (1 - progress)) / progress);
}

const WRITE_INTERVAL_MS = 1000;

/**
 * Reports one render's progress onto its RenderJob row, at most once a
 * second (ffmpeg reports twice a second, per pass). Writes are fire and
 * forget: a failed progress write must never fail the render.
 */
export function createRenderProgress(jobId: string, stages: readonly RenderStage[]) {
  let lastWrite = 0;
  let lastStage: RenderStage | null = null;

  // Chained, so writes land in order and an older one never overwrites a newer one.
  let pending: Promise<unknown> = Promise.resolve();
  const write = (stage: RenderStage, progress: number) => {
    pending = pending
      .then(() => prisma.renderJob.update({ where: { id: jobId }, data: { stage, progress } }))
      .catch((err) => logger.warn(`Render ${jobId}: could not save progress.`, err));
  };

  /** Reports `fraction` (0-1) of `stage` done. */
  const report = (stage: RenderStage, fraction: number) => {
    const now = Date.now();
    // A new stage is always written, so the label never lags behind.
    if (stage === lastStage && now - lastWrite < WRITE_INTERVAL_MS) return;
    lastWrite = now;
    lastStage = stage;
    write(stage, overallProgress(stages, stage, fraction));
  };

  /**
   * An ffmpeg progress callback for pass `passIndex` of `passCount` in
   * `stage`, which writes `expectedSeconds` of output.
   */
  const ffmpeg = (stage: RenderStage, expectedSeconds: number, passIndex = 0, passCount = 1) => {
    report(stage, passIndex / passCount);
    return (outputSeconds: number) => {
      const passFraction = expectedSeconds > 0 ? Math.min(1, outputSeconds / expectedSeconds) : 0;
      report(stage, (passIndex + passFraction) / passCount);
    };
  };

  return { report, ffmpeg };
}

export type RenderProgress = ReturnType<typeof createRenderProgress>;
