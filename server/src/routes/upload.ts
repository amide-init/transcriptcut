import { Hono, type Context } from "hono";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { writeAssetStream } from "@/lib/storage/local";
import { errorResponse } from "@/lib/http";
import { getMaxUploadBytes } from "@/lib/limits";
import { generateProxy } from "@/lib/ffmpeg/proxy-job";
import { runJoinJob } from "@/lib/ffmpeg/join-job";

export const uploadRoute = new Hono();

/**
 * Checks an upload request (project, filename, type, size) and returns
 * either an error response or what's needed to stream the body to disk.
 */
async function readUpload(c: Context) {
  const id = c.req.param("id")!;

  const project = await prisma.project.findUnique({ where: { id }, select: { id: true } });
  if (!project) {
    return errorResponse(c, "NOT_FOUND", "Project not found.", 404);
  }

  const filename = c.req.query("filename");
  if (!filename) {
    return errorResponse(c, "MISSING_FILENAME", "A ?filename= query param is required.", 400);
  }

  const contentType = c.req.header("content-type") ?? "";
  if (!contentType.startsWith("video/")) {
    return errorResponse(c, "INVALID_FILE_TYPE", "Only video files are supported.", 400);
  }

  const contentLengthHeader = c.req.header("content-length");
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : NaN;
  if (!Number.isFinite(contentLength) || contentLength <= 0) {
    return errorResponse(c, "MISSING_CONTENT_LENGTH", "A Content-Length header is required.", 400);
  }
  const maxBytes = getMaxUploadBytes();
  if (contentLength > maxBytes) {
    return errorResponse(
      c,
      "FILE_TOO_LARGE",
      `File exceeds the ${Math.round(maxBytes / (1024 * 1024))}MB upload limit.`,
      413
    );
  }

  const body = c.req.raw.body;
  if (!body) {
    return errorResponse(c, "EMPTY_FILE", "The uploaded file is empty.", 400);
  }

  return { id, filename, contentType, body };
}

/**
 * POST /api/projects/:id/upload?filename=video.mp4
 *
 * Deliberate wire-contract change from the old Next route: the request
 * body is the raw video bytes (Content-Type: video/*), not
 * multipart/form-data. This lets the server stream straight to disk via
 * Bun.write(path, request.body) without ever buffering the whole file in
 * memory -- the old route's request.formData()/file.arrayBuffer() approach
 * held the entire upload in RAM, a real problem for large videos.
 */
uploadRoute.post("/:id/upload", async (c) => {
  const upload = await readUpload(c);
  if (upload instanceof Response) return upload;
  const { id, filename, contentType, body } = upload;

  const { relativePath, sizeBytes } = await writeAssetStream(id, "original", filename, body);

  // Only one "original" asset per project for v1 -- replace any previous one,
  // along with the proxy/audio derived from it.
  await prisma.asset.deleteMany({ where: { projectId: id, kind: { in: ["original", "proxy", "audio"] } } });
  const asset = await prisma.asset.create({
    data: {
      projectId: id,
      kind: "original",
      filePath: relativePath,
      mimeType: contentType,
      sizeBytes,
    },
  });

  // Background, best-effort: the editor plays the original until it's ready.
  void generateProxy(id, asset.id);

  return c.json({ success: true, asset, videoUrl: `/api/projects/${id}/video` });
});

/** At most this many videos joined into one project. */
const MAX_PARTS = 20;

/**
 * POST /api/projects/:id/upload/parts?filename=part.mp4
 *
 * One of several videos a new project starts from, same raw-body contract
 * as /upload. It's stored as a "part" until POST /upload/join puts the
 * parts together, in order, into the project's original.
 */
uploadRoute.post("/:id/upload/parts", async (c) => {
  const upload = await readUpload(c);
  if (upload instanceof Response) return upload;
  const { id, filename, contentType, body } = upload;

  const parts = await prisma.asset.count({ where: { projectId: id, kind: "part" } });
  if (parts >= MAX_PARTS) {
    return errorResponse(c, "TOO_MANY_PARTS", `A project can join at most ${MAX_PARTS} videos.`, 400);
  }

  // A unique prefix: two parts may well share a filename.
  const stored = `${crypto.randomUUID()}-${filename}`;
  const { relativePath, sizeBytes } = await writeAssetStream(id, "part", stored, body);
  const asset = await prisma.asset.create({
    data: { projectId: id, kind: "part", filePath: relativePath, mimeType: contentType, sizeBytes, name: filename.slice(0, 200) },
  });
  return c.json({ success: true, partId: asset.id });
});

const joinSchema = z.object({
  partIds: z.array(z.string().min(1).max(64)).min(2).max(MAX_PARTS),
});

/**
 * POST /api/projects/:id/upload/join  { partIds: [...] }  (202 + jobId)
 *
 * Joins the uploaded parts, in the order given, into the project's
 * original video, in the background (lib/ffmpeg/join-job.ts). Poll
 * GET /upload/join/:jobId, then transcribe as after a single upload.
 */
uploadRoute.post("/:id/upload/join", async (c) => {
  const id = c.req.param("id");
  const parsed = joinSchema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) {
    return errorResponse(c, "INVALID_PARTS", "Give the uploaded videos to join, in order (2 or more).", 400);
  }
  const { partIds } = parsed.data;
  if (new Set(partIds).size !== partIds.length) {
    return errorResponse(c, "INVALID_PARTS", "Each video can only be joined once.", 400);
  }

  const found = await prisma.asset.count({ where: { projectId: id, kind: "part", id: { in: partIds } } });
  if (found !== partIds.length) {
    return errorResponse(c, "NOT_FOUND", "One of the uploaded videos was not found.", 404);
  }

  const running = await prisma.transcriptionJob.findFirst({
    where: { projectId: id, kind: "join", status: { in: ["queued", "processing"] } },
  });
  if (running) {
    return errorResponse(c, "ALREADY_JOINING", "This project's videos are already being joined.", 409);
  }

  const job = await prisma.transcriptionJob.create({
    data: { projectId: id, kind: "join", status: "queued", totalChunks: partIds.length },
  });
  void runJoinJob(job.id, id, partIds);
  return c.json({ success: true, jobId: job.id }, 202);
});

uploadRoute.get("/:id/upload/join/:jobId", async (c) => {
  const job = await prisma.transcriptionJob.findUnique({ where: { id: c.req.param("jobId") } });
  if (!job || job.projectId !== c.req.param("id") || job.kind !== "join") {
    return errorResponse(c, "NOT_FOUND", "Join job not found.", 404);
  }
  return c.json({ success: true, job: { id: job.id, status: job.status, error: job.error } });
});
