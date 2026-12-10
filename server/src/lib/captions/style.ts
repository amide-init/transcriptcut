/**
 * Burned-in caption styling, drawn twice from the same numbers: by the
 * editor's preview (components/video-player/CaptionText.tsx) and by libass
 * in the export (lib/captions/format.ts#toAssCaptions). Every option here
 * is one both can draw the same way. Fonts are a fixed whitelist rather
 * than free text, so FontName never carries characters that would need
 * escaping in the ffmpeg filtergraph (spec section 18).
 */
export const CAPTION_FONTS = [
  // Bundled (server/assets/fonts): the same files in the preview and the export.
  "Poppins",
  "Anton",
  "Bebas Neue",
  // System fonts the Docker image has metric-compatible stand-ins for (Liberation).
  "Arial",
  "Helvetica",
  "Courier New",
  // Older choices, still accepted for saved projects: the Docker image draws them with
  // DejaVu, so the export doesn't look like the preview. Not offered in the picker.
  "Verdana",
  "Georgia",
  "Impact",
] as const;

export type CaptionFont = (typeof CAPTION_FONTS)[number];

export type CaptionFontInfo = {
  /**
   * libass sizes text so a font's whole line (OS/2 usWinAscent +
   * usWinDescent) is `Fontsize` tall, while CSS's font-size is the em, so
   * the export converts with this ratio and the preview uses it as its
   * line height. Measured on the files the export renders with (bundled,
   * Liberation, or DejaVu for the legacy names); bold faces match.
   */
  lineEm: number;
  /** Has a real bold face. Without one, bold is off in both renderers (their faux bolds differ). */
  hasBold: boolean;
  /** Drawn from the same font in the preview and the export. */
  matchesExport: boolean;
  /**
   * The family the .ass names, so libass loads the bundled file itself
   * rather than whatever a name alias resolves to (Helvetica Bold resolved
   * to DejaVu Sans Bold in the Docker image).
   */
  assFamily: string;
};

export const CAPTION_FONT_INFO: Record<CaptionFont, CaptionFontInfo> = {
  Poppins: { lineEm: 1.762, hasBold: true, matchesExport: true, assFamily: "Poppins" },
  Anton: { lineEm: 1.7334, hasBold: false, matchesExport: true, assFamily: "Anton" },
  "Bebas Neue": { lineEm: 1.3, hasBold: false, matchesExport: true, assFamily: "Bebas Neue" },
  Arial: { lineEm: 1.1172, hasBold: true, matchesExport: true, assFamily: "Liberation Sans" },
  Helvetica: { lineEm: 1.1172, hasBold: true, matchesExport: true, assFamily: "Liberation Sans" },
  "Courier New": { lineEm: 1.1328, hasBold: true, matchesExport: true, assFamily: "Liberation Mono" },
  Verdana: { lineEm: 1.1641, hasBold: true, matchesExport: false, assFamily: "Verdana" },
  Georgia: { lineEm: 1.1641, hasBold: true, matchesExport: false, assFamily: "Georgia" },
  Impact: { lineEm: 1.1641, hasBold: false, matchesExport: false, assFamily: "Impact" },
};

/** The fonts offered in the picker. */
export const CAPTION_PICKER_FONTS = CAPTION_FONTS.filter((f) => CAPTION_FONT_INFO[f].matchesExport);

/** Kept for callers that only need the size ratio (title cards). */
export const ASS_LINE_PER_EM = Object.fromEntries(
  CAPTION_FONTS.map((f) => [f, CAPTION_FONT_INFO[f].lineEm])
) as Record<CaptionFont, number>;

export const CAPTION_POSITIONS = ["top", "middle", "bottom"] as const;
export type CaptionPosition = (typeof CAPTION_POSITIONS)[number];

export const CAPTION_OUTLINES = ["none", "thin", "medium", "thick"] as const;
export type CaptionOutline = (typeof CAPTION_OUTLINES)[number];

/** Outline width per setting, in multiples of CAPTION_OUTLINE_PERCENT. */
export const OUTLINE_SCALE: Record<CaptionOutline, number> = { none: 0, thin: 1, medium: 2, thick: 3.5 };

export type CaptionStyle = {
  font: CaptionFont;
  /**
   * Percent of frame HEIGHT, not raw points (GitHub issue #22): the
   * preview uses it as `cqh`, the export against the .ass PlayResY.
   */
  fontSize: number;
  /** Uses the font's bold face (ignored for fonts without one). */
  bold: boolean;
  /** Shows the words in capitals. */
  uppercase: boolean;
  /** '#RRGGBB' */
  textColor: string;
  /** '#RRGGBB' */
  outlineColor: string;
  outlineWidth: CaptionOutline;
  position: CaptionPosition;
  /** Draw a box behind the text (the letters keep their outline). */
  background: boolean;
  /** '#RRGGBB' */
  backgroundColor: string;
  /** 0.2-1 */
  backgroundOpacity: number;
  /**
   * Word-by-word highlight (claude.md issue #15): the word being spoken
   * renders in highlightColor, the rest of the cue in textColor.
   */
  wordHighlight: boolean;
  /** '#RRGGBB' -- color of the word currently being spoken when wordHighlight is on. */
  highlightColor: string;
};

/**
 * Default .ass script resolution when no output frame is given. libass
 * rescales a PlayRes-authored layout to the real output frame, but scales
 * X and Y independently, so exports pass their own output size instead.
 */
export const CAPTION_REFERENCE_WIDTH = 1920;
export const CAPTION_REFERENCE_HEIGHT = 1080;

/**
 * A "thin" outline, percent of frame height -- 2px at 1080. The preview
 * draws outlines as a stroke of twice the width behind the fill, so the
 * visible part sits outside the letters like libass's.
 */
export const CAPTION_OUTLINE_PERCENT = (2 / 1080) * 100;

/** Background box padding around the text, in ems of the caption font. */
export const CAPTION_BOX_PADDING_EM = { x: 0.5, y: 0.15 };

const round2 = (n: number) => Number(n.toFixed(2));

/** Vertical inset from the top/bottom edge, percent of frame height. */
export const CAPTION_MARGIN_V_PERCENT = 3;

/** Default opacity of the background box. */
export const CAPTION_BACKGROUND_OPACITY = 0.7;

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  font: "Arial",
  fontSize: 2.2,
  bold: false,
  uppercase: false,
  textColor: "#FFFFFF",
  outlineColor: "#000000",
  outlineWidth: "thin",
  position: "bottom",
  background: false,
  backgroundColor: "#000000",
  backgroundOpacity: CAPTION_BACKGROUND_OPACITY,
  wordHighlight: false,
  highlightColor: "#FF0000",
};

/**
 * Fills options added after a style was saved with the values that keep
 * its old look (thin outline, 70% black box, no bold or capitals).
 */
export function normalizeCaptionStyle(style: Partial<CaptionStyle> & Pick<CaptionStyle, "font">): CaptionStyle {
  return { ...DEFAULT_CAPTION_STYLE, ...style };
}

/** Whether the bold face is used: only fonts that have one. */
export function captionIsBold(style: Pick<CaptionStyle, "font" | "bold">): boolean {
  return style.bold && CAPTION_FONT_INFO[style.font].hasBold;
}

/** The text as both renderers show it. */
export function captionText(text: string, style: Pick<CaptionStyle, "uppercase">): string {
  return style.uppercase ? text.toUpperCase() : text;
}

const theme = (style: Partial<CaptionStyle>): CaptionStyle => ({ ...DEFAULT_CAPTION_STYLE, ...style });

/** One-click starting points for the manual style controls -- pick a theme, then fine-tune from there. */
export const CAPTION_THEMES: { id: string; label: string; style: CaptionStyle }[] = [
  { id: "classic", label: "Classic", style: theme({ fontSize: 2.6 }) },
  {
    id: "clean",
    label: "Clean",
    style: theme({ font: "Poppins", fontSize: 2.6, bold: true, outlineWidth: "none", background: true, backgroundOpacity: 0.6 }),
  },
  {
    id: "punch",
    label: "Punch",
    style: theme({
      font: "Anton",
      fontSize: 4.4,
      uppercase: true,
      outlineWidth: "thick",
      wordHighlight: true,
      highlightColor: "#FFE600",
    }),
  },
  {
    id: "bebas",
    label: "Headline",
    style: theme({
      font: "Bebas Neue",
      fontSize: 5.2,
      uppercase: true,
      outlineWidth: "medium",
      wordHighlight: true,
      highlightColor: "#22D3EE",
    }),
  },
  {
    id: "pop",
    label: "Pop",
    style: theme({
      font: "Poppins",
      fontSize: 3.4,
      bold: true,
      outlineWidth: "thick",
      wordHighlight: true,
      highlightColor: "#4ADE80",
    }),
  },
  {
    id: "highlighter",
    label: "Highlighter",
    style: theme({
      font: "Poppins",
      fontSize: 3,
      bold: true,
      textColor: "#111111",
      outlineWidth: "none",
      background: true,
      backgroundColor: "#FFE600",
      backgroundOpacity: 1,
    }),
  },
  {
    id: "neon",
    label: "Neon",
    style: theme({
      font: "Poppins",
      fontSize: 3.2,
      bold: true,
      uppercase: true,
      outlineColor: "#7C3AED",
      outlineWidth: "thick",
      wordHighlight: true,
      highlightColor: "#F0ABFC",
    }),
  },
  {
    id: "karaoke",
    label: "Karaoke",
    style: theme({ fontSize: 2.8, bold: true, outlineWidth: "medium", wordHighlight: true, highlightColor: "#FF3B30" }),
  },
  {
    id: "cinema",
    label: "Cinema",
    style: theme({ fontSize: 2.4, textColor: "#FFE066", outlineWidth: "thin" }),
  },
  {
    id: "news",
    label: "Newsroom",
    style: theme({
      font: "Helvetica",
      fontSize: 2.4,
      bold: true,
      outlineWidth: "none",
      background: true,
      backgroundColor: "#1D4ED8",
      backgroundOpacity: 0.9,
    }),
  },
  {
    id: "typewriter",
    label: "Typewriter",
    style: theme({
      font: "Courier New",
      fontSize: 2.4,
      bold: true,
      outlineWidth: "none",
      background: true,
      backgroundOpacity: 0.85,
    }),
  },
  {
    id: "minimal-top",
    label: "Minimal Top",
    style: theme({ font: "Helvetica", fontSize: 2, position: "top", outlineWidth: "thin" }),
  },
];

/** ASS/libass alignment values (numpad layout, center column only). */
export const ALIGNMENT_BY_POSITION: Record<CaptionPosition, number> = {
  bottom: 2,
  middle: 5,
  top: 8,
};

/** '#RRGGBB' -> ASS '&HAABBGGRR' (opaque, so alpha is always 00). */
export function hexToAssColor(hex: string): string {
  const r = hex.slice(1, 3);
  const g = hex.slice(3, 5);
  const b = hex.slice(5, 7);
  return `&H00${b}${g}${r}`.toUpperCase();
}

/**
 * '#RRGGBB' + a 0-1 opacity fraction -> ASS '&HAABBGGRR'. ASS alpha is
 * inverted from the usual convention (00 = fully opaque, FF = fully
 * transparent), which is easy to get backwards -- this is the one place
 * that conversion happens, so the export agrees with the CSS preview's
 * opacity.
 */
function hexToAssColorWithOpacity(hex: string, opacity: number): string {
  const r = hex.slice(1, 3);
  const g = hex.slice(3, 5);
  const b = hex.slice(5, 7);
  const alpha = Math.round((1 - opacity) * 255)
    .toString(16)
    .padStart(2, "0");
  return `&H${alpha}${b}${g}${r}`.toUpperCase();
}

/**
 * Turns a CaptionStyle into the .ass style lines' numbers.
 * `referenceHeight` is the script's PlayResY: libass rescales the result
 * to the real output height. The font size is the preview's em
 * (`style.fontSize` percent of the frame height, as `cqh`) converted to
 * libass's line height (CAPTION_FONT_INFO.lineEm).
 */
export function buildAssStyleFields(style: CaptionStyle, referenceHeight: number) {
  const em = (style.fontSize / 100) * referenceHeight;
  return {
    fontSize: Math.round(em * CAPTION_FONT_INFO[style.font].lineEm),
    bold: captionIsBold(style),
    marginV: Math.round((CAPTION_MARGIN_V_PERCENT / 100) * referenceHeight),
    outline: round2((CAPTION_OUTLINE_PERCENT / 100) * referenceHeight * OUTLINE_SCALE[style.outlineWidth]),
    boxPaddingX: round2(em * CAPTION_BOX_PADDING_EM.x),
    boxPaddingY: round2(em * CAPTION_BOX_PADDING_EM.y),
    shadow: 0,
    backColour: hexToAssColorWithOpacity(style.backgroundColor, style.backgroundOpacity),
  };
}
