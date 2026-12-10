import { z } from "zod";
import { CAPTION_FONTS, CAPTION_OUTLINES, CAPTION_POSITIONS, DEFAULT_CAPTION_STYLE } from "@transcriptcut/shared/captions/style";

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Expected a '#RRGGBB' hex color.");

/**
 * Options added later default to the values that keep an older saved
 * style's look (see lib/captions/style.ts#normalizeCaptionStyle).
 */
export const captionStyleSchema = z.object({
  font: z.enum(CAPTION_FONTS),
  /** Percent of frame height, not raw points -- see lib/captions/style.ts. */
  fontSize: z.number().min(1).max(8),
  bold: z.boolean().default(DEFAULT_CAPTION_STYLE.bold),
  uppercase: z.boolean().default(DEFAULT_CAPTION_STYLE.uppercase),
  textColor: hexColor,
  outlineColor: hexColor,
  outlineWidth: z.enum(CAPTION_OUTLINES).default(DEFAULT_CAPTION_STYLE.outlineWidth),
  position: z.enum(CAPTION_POSITIONS),
  background: z.boolean(),
  backgroundColor: hexColor.default(DEFAULT_CAPTION_STYLE.backgroundColor),
  backgroundOpacity: z.number().min(0.2).max(1).default(DEFAULT_CAPTION_STYLE.backgroundOpacity),
  wordHighlight: z.boolean(),
  highlightColor: hexColor,
});
