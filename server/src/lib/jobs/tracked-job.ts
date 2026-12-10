import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";

/**
 * The lifecycle every background job shares (claude.md section 14): the
 * route creates a "queued" row and kicks the job off without awaiting it;
 * the job marks itself "processing", does its work, and ends "completed"
 * (with whatever the work returns) or "failed" (with the error's message,
 * which the client shows as-is).
 *
 * A job never throws to its caller: nothing awaits it, so an escaped
 * error would only be an unhandled rejection.
 */

type RenderJobRow = Awaited<ReturnType<typeof prisma.renderJob.findUniqueOrThrow>>;
type AnalysisJobRow = Awaited<ReturnType<typeof prisma.transcriptionJob.findUniqueOrThrow>>;

/** Columns a finished job can fill in on its row. */
type RenderJobResult = { outputPath?: string };
type AnalysisJobResult = { resultJson?: string };

async function track<Row, Result>(
  what: string,
  jobId: string,
  table: {
    start: () => Promise<Row>;
    finish: (data: Result & { status: "completed"; error: null }) => Promise<unknown>;
    fail: (data: { status: "failed"; error: string }) => Promise<unknown>;
  },
  work: (job: Row) => Promise<Result | void>
): Promise<void> {
  try {
    const job = await table.start();
    const result = (await work(job)) ?? ({} as Result);
    await table.finish({ ...result, status: "completed", error: null });
  } catch (err) {
    logger.error(`${what} job ${jobId} failed:`, err);
    const message = err instanceof Error ? err.message : `${what} failed for an unknown reason.`;
    await table.fail({ status: "failed", error: message });
  }
}

/** Runs a job tracked on a RenderJob row (exports, clips, audio previews). */
export function trackRenderJob(
  what: string,
  jobId: string,
  work: (job: RenderJobRow) => Promise<RenderJobResult | void>
): Promise<void> {
  const where = { id: jobId };
  return track(what, jobId, {
    start: () => prisma.renderJob.update({ where, data: { status: "processing", startedAt: new Date() } }),
    finish: (data) => prisma.renderJob.update({ where, data }),
    fail: (data) => prisma.renderJob.update({ where, data }),
  }, work);
}

/** Runs a job tracked on a TranscriptionJob row (transcription, speakers, shots). */
export function trackAnalysisJob(
  what: string,
  jobId: string,
  work: (job: AnalysisJobRow) => Promise<AnalysisJobResult | void>
): Promise<void> {
  const where = { id: jobId };
  return track(what, jobId, {
    start: () => prisma.transcriptionJob.update({ where, data: { status: "processing" } }),
    finish: (data) => prisma.transcriptionJob.update({ where, data }),
    fail: (data) => prisma.transcriptionJob.update({ where, data }),
  }, work);
}
