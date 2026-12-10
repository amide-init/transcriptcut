import path from "node:path";
import { Hono } from "hono";
import { CAPTION_FONT_FILES, CAPTION_FONTS_DIR } from "@/lib/captions/fonts";
import { errorResponse } from "@/lib/http";

export const fontsRoute = new Hono();

// GET /api/fonts/:file -- a bundled caption font, for the preview's @font-face.
fontsRoute.get("/:file", (c) => {
  const file = c.req.param("file");
  if (!CAPTION_FONT_FILES.has(file)) return errorResponse(c, "NOT_FOUND", "No such font.", 404);
  return new Response(Bun.file(path.join(CAPTION_FONTS_DIR, file)), {
    headers: { "Content-Type": "font/ttf", "Cache-Control": "public, max-age=86400" },
  });
});
