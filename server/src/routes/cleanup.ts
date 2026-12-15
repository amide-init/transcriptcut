import { Hono } from "hono";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { errorResponse } from "@/lib/http";
import { decodeJson } from "@/lib/db/stored";
import { runCleanupJob } from "@/lib/agents/cleanup/job";
import { CLEANUP_TASKS, type CleanupResult } from "@transcriptcut/shared/types/cleanup";

export const cleanupRoute = new Hono();

const cleanupRequestSchema = z.object({
  tasks: z.array(z.enum(CLEANUP_TASKS)).min(1).max(CLEANUP_TASKS.length),
  /** Only this stretch, in source seconds (a paragraph's "Clean up" button). */
  range: z
    .object({ start: z.number().finite().min(0), end: z.number().finite() })
    .refine((r) => r.end > r.start, "range.end must be after range.start")
    .optional(),
});

type CleanupJob = Awaited<ReturnType<typeof prisma.transcriptionJob.findFirstOrThrow>>;

function cleanupJobJson(job: CleanupJob) {
  return {
    id: job.id,
    status: job.status,
    result: decodeJson<CleanupResult>(job.resultJson),
    error: job.error,
  };
}

/**
 * POST /api/projects/:id/cleanup -- runs the cleanup agent (filler words,
 * long pauses, repeated takes, unwanted stretches; optionally only within
 * `range`) in the background. Proposals only: nothing is cut
 * until the user applies them. Poll GET /cleanup/:jobId.
 */
cleanupRoute.post("/:id/cleanup", async (c) => {
  const id = c.req.param("id");
  const parsed = cleanupRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return errorResponse(c, "INVALID_REQUEST", "Say which cleanup to run: fillers, pauses, repeats and/or unwanted.", 400);
  }

  const transcript = await prisma.transcript.findUnique({ where: { projectId: id }, select: { id: true } });
  if (!transcript) return errorResponse(c, "NO_TRANSCRIPT", "This project has no transcript yet.", 400);

  const tasks = [...new Set(parsed.data.tasks)];
  const job = await prisma.transcriptionJob.create({ data: { projectId: id, kind: "cleanup", status: "queued" } });
  void runCleanupJob(job.id, tasks, parsed.data.range);
  return c.json({ success: true, jobId: job.id }, 202);
});

cleanupRoute.get("/:id/cleanup/:jobId", async (c) => {
  const job = await prisma.transcriptionJob.findUnique({ where: { id: c.req.param("jobId") } });
  if (!job || job.projectId !== c.req.param("id") || job.kind !== "cleanup") {
    return errorResponse(c, "NOT_FOUND", "Cleanup job not found.", 404);
  }
  return c.json({ success: true, job: cleanupJobJson(job) });
});
