import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The bundled caption fonts (server/assets/fonts): passed to ffmpeg's
 * `subtitles` filter as `fontsdir` and served to the browser by
 * routes/fonts.ts, so the preview and the export draw the same files.
 */
export const CAPTION_FONTS_DIR = fileURLToPath(new URL("../../../assets/fonts", import.meta.url));

/** The font files that may be served: only what's in the directory, by exact name. */
export const CAPTION_FONT_FILES: ReadonlySet<string> = new Set(
  readdirSync(CAPTION_FONTS_DIR).filter((name) => /^[A-Za-z0-9-]+\.ttf$/.test(name))
);
