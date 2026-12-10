import { Hono } from "hono";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/db/client";
import { detectFillerWords } from "@/lib/ai/filler-words";
import { errorResponse } from "@/lib/http";
import type { Transcript } from "@transcriptcut/shared/types/transcript";
import { decodeTranscript } from "@/lib/db/stored";

export const fillerWordsRoute = new Hono();

fillerWordsRoute.post("/:id/filler-words", async (c) => {
  const id = c.req.param("id");

  const record = await prisma.transcript.findUnique({ where: { projectId: id } });
  if (!record) {
    return errorResponse(c, "NO_TRANSCRIPT", "This project has no transcript yet.", 400);
  }

  const transcript: Transcript = decodeTranscript(record);

  try {
    const fillerWordIds = await detectFillerWords(transcript);
    return c.json({ success: true, fillerWordIds });
  } catch (err) {
    logger.error("Filler word detection failed:", err);
    return errorResponse(c, "DETECTION_FAILED", "Could not analyze the transcript for filler words.", 502);
  }
});
