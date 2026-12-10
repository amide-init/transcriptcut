import type { CaptionCue } from "@transcriptcut/shared/captions/generate";
import {
  ALIGNMENT_BY_POSITION,
  buildAssStyleFields,
  CAPTION_FONT_INFO,
  captionText,
  CAPTION_REFERENCE_HEIGHT,
  CAPTION_REFERENCE_WIDTH,
  hexToAssColor,
  type CaptionStyle,
} from "@transcriptcut/shared/captions/style";

function pad(n: number, width = 2): string {
  return n.toString().padStart(width, "0");
}

function splitTime(seconds: number): { h: number; m: number; s: number; ms: number } {
  const totalMs = Math.round(seconds * 1000);
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return { h, m, s, ms };
}

function srtTimestamp(seconds: number): string {
  const { h, m, s, ms } = splitTime(seconds);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

function vttTimestamp(seconds: number): string {
  const { h, m, s, ms } = splitTime(seconds);
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms, 3)}`;
}

export function toSrt(cues: CaptionCue[]): string {
  return cues
    .map((cue, i) => `${i + 1}\n${srtTimestamp(cue.start)} --> ${srtTimestamp(cue.end)}\n${cue.text}`)
    .join("\n\n");
}

export function toVtt(cues: CaptionCue[]): string {
  const body = cues
    .map((cue) => `${vttTimestamp(cue.start)} --> ${vttTimestamp(cue.end)}\n${cue.text}`)
    .join("\n\n");
  return `WEBVTT\n\n${body}`;
}

export function assTimestamp(seconds: number): string {
  const { h, m, s, ms } = splitTime(seconds);
  // ASS wants centiseconds (2 digits), not milliseconds (3).
  return `${h}:${pad(m)}:${pad(s)}.${pad(Math.floor(ms / 10))}`;
}

/** Strips characters that would break the {\...} override-tag syntax if they appeared in transcript text. */
export function escapeAssText(text: string): string {
  return text.replace(/[{}\\]/g, "");
}

/** '#RRGGBB' -> an inline ASS colour override (&HBBGGRR&). */
function assInlineColor(hex: string): string {
  return `&H${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}&`.toUpperCase();
}

/**
 * A word-highlight cue as consecutive events, one per stretch in which the
 * same words are being spoken, so only those render in highlightColor --
 * exactly what the preview shows (VideoPlayer.tsx: start <= t < end).
 * Karaoke (\k) tags can't do this: they keep every word already sung
 * highlighted.
 */
function highlightEvents(cue: CaptionCue, style: CaptionStyle): string[] {
  const times = [cue.start, cue.end, ...cue.words.flatMap((w) => [w.start, w.end])]
    .filter((t) => t >= cue.start && t <= cue.end)
    .sort((a, b) => a - b);
  // The words lit in each stretch between consecutive word boundaries; equal neighbours merge.
  const spans: { start: number; end: number; text: string }[] = [];
  for (let i = 0; i < times.length - 1; i++) {
    const [t, next] = [times[i], times[i + 1]];
    if (next <= t) continue;
    const text = cue.words
      .map((w) => {
        const word = escapeAssText(captionText(w.text, style));
        return t >= w.start && t < w.end
          ? `{\\1c${assInlineColor(style.highlightColor)}}${word}{\\1c${assInlineColor(style.textColor)}}`
          : word;
      })
      .join(" ");
    const last = spans.at(-1);
    if (last?.text === text) last.end = next;
    else spans.push({ start: t, end: next, text });
  }
  const events = spans
    .filter((span) => assTimestamp(span.start) !== assTimestamp(span.end))
    .map((span) => `Dialogue: 1,${assTimestamp(span.start)},${assTimestamp(span.end)},Default,,0,0,0,,${span.text}`);
  return events;
}

/**
 * Builds the .ass file every caption burn-in uses, with the style
 * (font/size/colors/position/background) in its own [V4+ Styles] line and
 * a script resolution of the output frame, so libass draws what the
 * preview (VideoPlayer.tsx) shows: same em size, outline, box padding,
 * wrap width, and with style.wordHighlight only the word being spoken in
 * highlightColor.
 *
 * Plain captions use this too, not SRT + force_style: ffmpeg turns an SRT
 * into a script with PlayResY 288, so libass scaled force_style's FontSize
 * by height/288 (3.75x too big at 1080p).
 */
export function toAssCaptions(
  cues: CaptionCue[],
  style: CaptionStyle,
  /**
   * Script resolution, which must match the output's aspect ratio: libass
   * scales PlayResX and PlayResY independently, so a 16:9 script on a 9:16
   * clip would stretch every glyph: pass the output size. Defaults to 1920x1080.
   * marginVPercent / marginHPercent override the default margins (Shorts
   * keep captions clear of the app UI along the bottom and right edges);
   * outline overrides the outline width in script pixels.
   */
  frame: { width: number; height: number; marginVPercent?: number; marginHPercent?: number; outline?: number } = {
    width: CAPTION_REFERENCE_WIDTH,
    height: CAPTION_REFERENCE_HEIGHT,
  }
): string {
  const fields = buildAssStyleFields(style, frame.height);
  // The box is its own layer under the text, like the preview's span background: libass's
  // BorderStyle 3 box replaces the letters' outline, so one style can't have both. Same text,
  // font and margins, so the box lands exactly around the letters; \xbord pads its sides.
  const boxes = style.background
    ? cues.map(
        (cue) =>
          `Dialogue: 0,${assTimestamp(cue.start)},${assTimestamp(cue.end)},Box,,0,0,0,,{\\xbord${fields.boxPaddingX}}${escapeAssText(captionText(cue.text, style))}`
      )
    : [];
  const texts = cues.flatMap((cue) =>
    style.wordHighlight
      ? highlightEvents(cue, style)
      : [`Dialogue: 1,${assTimestamp(cue.start)},${assTimestamp(cue.end)},Default,,0,0,0,,${escapeAssText(captionText(cue.text, style))}`]
  );
  const events = [...boxes, ...texts].join("\n");

  // The preview's margin is to the edge of the box; libass's is to the text, with the box padding outside it.
  const marginV =
    (frame.marginVPercent !== undefined ? Math.round((frame.marginVPercent / 100) * frame.height) : fields.marginV) +
    (style.background ? Math.round(fields.boxPaddingY) : 0);
  // The preview caps a caption at 90% of the frame's width (VideoPlayer.tsx), so it wraps at the same
  // place; WrapStyle 1 fills each line like the browser, where libass's default balances them.
  const marginH = Math.round(((frame.marginHPercent ?? 5) / 100) * frame.width);
  // Shorts' thicker outline only replaces an outline the style has.
  const outline = style.outlineWidth === "none" ? 0 : (frame.outline ?? fields.outline);
  const bold = fields.bold ? -1 : 0;

  return `[Script Info]
ScriptType: v4.00+
Collisions: Normal
WrapStyle: 1
PlayResX: ${frame.width}
PlayResY: ${frame.height}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${CAPTION_FONT_INFO[style.font].assFamily},${fields.fontSize},${hexToAssColor(style.textColor)},${hexToAssColor(style.textColor)},${hexToAssColor(style.outlineColor)},&H00000000,${bold},0,0,0,100,100,0,0,1,${outline},${fields.shadow},${ALIGNMENT_BY_POSITION[style.position]},${marginH},${marginH},${marginV},1
Style: Box,${CAPTION_FONT_INFO[style.font].assFamily},${fields.fontSize},&HFF000000,&HFF000000,${fields.backColour},&H00000000,${bold},0,0,0,100,100,0,0,3,${fields.boxPaddingY},0,${ALIGNMENT_BY_POSITION[style.position]},${marginH},${marginH},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events}
`;
}
