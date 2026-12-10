import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/db/client";
import { trackAnalysisJob } from "@/lib/jobs/tracked-job";
import { resolveInDataDir, statAsset } from "@/lib/storage/local";
import { runFfmpeg } from "@/lib/ffmpeg/run";
import { probeJoinPart } from "@/lib/ffmpeg/probe";
import { buildConcatList, buildCopyJoinArgs, buildReencodeJoinArgs, canStreamCopy } from "@/lib/ffmpeg/join";
import { generateProxy } from "@/lib/ffmpeg/proxy-job";

/**
 * Joins a new project's uploaded parts, in the given order, into its one
 * "original" video (lib/ffmpeg/join.ts), in the background. On success the
 * parts are removed (the joined file holds all of them) and a proxy is
 * started, exactly as after a single upload. On failure the parts are kept
 * and the project has no original, so the user can try again.
 */
export function runJoinJob(jobId: string, projectId: string, partIds: string[]): Promise<void> {
  const originalDir = path.posix.join("projects", projectId, "original");
  const outputRelative = path.posix.join(originalDir, `joined-${jobId}.mp4`);
  const tempPath = resolveInDataDir(path.posix.join(originalDir, `joined-${jobId}.tmp.mp4`));
  const listPath = resolveInDataDir(path.posix.join(originalDir, `joined-${jobId}.txt`));

  return trackAnalysisJob("Join", jobId, async () => {
    try {
      const rows = await prisma.asset.findMany({ where: { projectId, kind: "part", id: { in: partIds } } });
      const parts = partIds.map((id) => {
        const row = rows.find((r) => r.id === id);
        if (!row) throw new Error("One of the uploaded videos is missing. Upload them again.");
        return row;
      });

      const inputs = await Promise.all(
        parts.map(async (part) => {
          const inputPath = resolveInDataDir(part.filePath);
          try {
            return { path: inputPath, info: await probeJoinPart(inputPath) };
          } catch (err) {
            const why = err instanceof Error ? err.message : "unreadable";
            throw new Error(`"${part.name ?? "A video"}" could not be read: ${why}`);
          }
        })
      );

      const started = Date.now();
      let copied = false;
      if (canStreamCopy(inputs.map((i) => i.info))) {
        try {
          await writeFile(listPath, buildConcatList(inputs.map((i) => i.path)));
          await runFfmpeg(buildCopyJoinArgs(listPath, tempPath));
          copied = true;
        } catch (err) {
          logger.warn(`Stream-copy join failed for project ${projectId}; re-encoding instead.`, err);
        }
      }
      if (!copied) await runFfmpeg(buildReencodeJoinArgs(inputs, tempPath));

      await rename(tempPath, resolveInDataDir(outputRelative));
      const stats = await statAsset(outputRelative);

      await prisma.asset.deleteMany({
        where: { projectId, OR: [{ kind: { in: ["original", "proxy", "audio"] } }, { id: { in: partIds } }] },
      });
      const original = await prisma.asset.create({
        data: { projectId, kind: "original", filePath: outputRelative, mimeType: "video/mp4", sizeBytes: stats.size },
      });
      await Promise.all(parts.map((p) => rm(resolveInDataDir(p.filePath), { force: true })));

      logger.info(
        `Joined ${parts.length} videos for project ${projectId} (${copied ? "stream copy" : "re-encoded"}) in ${Math.round((Date.now() - started) / 1000)}s`
      );
      void generateProxy(projectId, original.id);
    } finally {
      await rm(tempPath, { force: true });
      await rm(listPath, { force: true });
    }
  });
}
