import { prisma } from "@/lib/db/client";
import { trackAnalysisJob } from "@/lib/jobs/tracked-job";
import { decodeOperations, decodeTranscript } from "@/lib/db/stored";
import { cutsOf } from "@transcriptcut/shared/timeline/cuts";
import type { CleanupTask } from "@transcriptcut/shared/types/cleanup";
import { runCleanupAgent } from "./graph";

/**
 * Runs the cleanup agent on a "cleanup" TranscriptionJob row, storing its
 * proposals in resultJson. A model call can take longer than a request may
 * stay open, so the route returns at once and the client polls.
 */
export function runCleanupJob(jobId: string, tasks: CleanupTask[]): Promise<void> {
  return trackAnalysisJob("Cleanup", jobId, async (job) => {
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: job.projectId },
      include: { transcript: true, editOperations: true },
    });
    if (!project.transcript) throw new Error("This project has no transcript yet.");

    const { segments } = decodeTranscript(project.transcript);
    const cuts = cutsOf(decodeOperations(project.editOperations));
    const result = await runCleanupAgent({ segments, cuts, tasks });
    return { resultJson: JSON.stringify(result) };
  });
}
