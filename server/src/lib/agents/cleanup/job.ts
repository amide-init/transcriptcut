import { prisma } from "@/lib/db/client";
import { trackAnalysisJob } from "@/lib/jobs/tracked-job";
import { decodeOperations, decodeTranscript } from "@/lib/db/stored";
import { cutsOf } from "@transcriptcut/shared/timeline/cuts";
import type { CleanupRange, CleanupTask } from "@transcriptcut/shared/types/cleanup";
import { runCleanupAgent } from "./graph";
import { buildSilenceDetectArgs, parseSilenceDetectOutput, type SilenceSpan } from "@/lib/ffmpeg/audio";
import { runFfmpegCapturingStderr } from "@/lib/ffmpeg/run";
import { resolveInDataDir } from "@/lib/storage/local";

/**
 * Silences in the project's extracted speech track, or none if it's
 * missing or ffmpeg fails -- the pause scan then works from word timings
 * alone, as it always could.
 */
async function speechSilences(projectId: string): Promise<SilenceSpan[]> {
  const audio = await prisma.asset.findFirst({ where: { projectId, kind: "audio" } });
  if (!audio) return [];
  try {
    return parseSilenceDetectOutput(await runFfmpegCapturingStderr(buildSilenceDetectArgs(resolveInDataDir(audio.filePath))));
  } catch (err) {
    console.warn("Cleanup: silence detection failed, using word timings only:", err);
    return [];
  }
}

/**
 * Runs the cleanup agent on a "cleanup" TranscriptionJob row, storing its
 * proposals in resultJson. A model call can take longer than a request may
 * stay open, so the route returns at once and the client polls.
 */
export function runCleanupJob(jobId: string, tasks: CleanupTask[], range?: CleanupRange): Promise<void> {
  return trackAnalysisJob("Cleanup", jobId, async (job) => {
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: job.projectId },
      include: { transcript: true, editOperations: true },
    });
    if (!project.transcript) throw new Error("This project has no transcript yet.");

    const { segments } = decodeTranscript(project.transcript);
    const cuts = cutsOf(decodeOperations(project.editOperations));
    const audioSilences = tasks.includes("pauses") ? await speechSilences(job.projectId) : [];
    const result = await runCleanupAgent({ segments, cuts, tasks, audioSilences, range });
    return { resultJson: JSON.stringify(result) };
  });
}
