import type { CSSProperties } from "react";
import {
  CAPTION_BOX_PADDING_EM,
  CAPTION_FONT_INFO,
  CAPTION_MARGIN_V_PERCENT,
  CAPTION_OUTLINE_PERCENT,
  OUTLINE_SCALE,
  captionIsBold,
  captionText,
  type CaptionPosition,
  type CaptionStyle,
} from "@transcriptcut/shared/captions/style";

/**
 * Vertical placement like libass's numpad alignment. `cqh` ties the inset
 * to the frame's own height (the parent needs `container-type: size`),
 * like the export's MarginV.
 */
const VERTICAL: Record<CaptionPosition, CSSProperties> = {
  top: { top: `${CAPTION_MARGIN_V_PERCENT}cqh` },
  middle: { top: "50%", transform: "translateY(-50%)" },
  bottom: { bottom: `${CAPTION_MARGIN_V_PERCENT}cqh` },
};

function hexToRgba(hex: string, opacity: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${opacity})`;
}

/**
 * One caption, drawn the way libass draws the export's .ass
 * (lib/captions/format.ts#toAssCaptions) from the same style numbers:
 * the em as a percent of the frame height, libass's line height, the
 * outline outside the letters, a box padded in ems, and the words being
 * spoken in the highlight color. Used by the player and by the Captions
 * panel's theme previews, so a theme looks the same in all three places.
 */
export function CaptionText({
  style,
  words,
  activeTime,
  fontSizeCqh,
}: {
  style: CaptionStyle;
  words: { text: string; start: number; end: number }[];
  /** Highlights the words spoken at this time (edited time, like the words). */
  activeTime?: number;
  /** Overrides the size, e.g. to make a small theme preview readable. */
  fontSizeCqh?: number;
}) {
  const outlineWidth = 2 * CAPTION_OUTLINE_PERCENT * OUTLINE_SCALE[style.outlineWidth];
  // A stroke twice the outline width painted under the fill leaves exactly the outline outside the letters.
  const letters: CSSProperties = {
    color: style.textColor,
    ...(outlineWidth > 0
      ? { WebkitTextStroke: `${outlineWidth}cqh ${style.outlineColor}`, paintOrder: "stroke fill" }
      : {}),
  };
  const box: CSSProperties = style.background
    ? {
        backgroundColor: hexToRgba(style.backgroundColor, style.backgroundOpacity),
        padding: `${CAPTION_BOX_PADDING_EM.y}em ${CAPTION_BOX_PADDING_EM.x}em`,
        boxDecorationBreak: "clone",
        WebkitBoxDecorationBreak: "clone",
      }
    : {};

  return (
    <div
      className="pointer-events-none absolute inset-x-0 flex justify-center"
      style={{
        ...VERTICAL[style.position],
        fontFamily: `"${style.font}"`,
        fontSize: `${fontSizeCqh ?? style.fontSize}cqh`,
        fontWeight: captionIsBold(style) ? 700 : 400,
        // Fonts without a bold face stay regular in both renderers.
        fontSynthesis: "none",
        lineHeight: CAPTION_FONT_INFO[style.font].lineEm,
        // The margin is to the edge of the box, as in the export.
        paddingBlock: style.background ? `${CAPTION_BOX_PADDING_EM.y}em` : undefined,
      }}
    >
      <div className="max-w-[90%] text-center">
        <span style={{ ...box, ...letters }}>
          {words.map((w, i) => {
            const active =
              style.wordHighlight && activeTime !== undefined && activeTime >= w.start && activeTime < w.end;
            return (
              <span key={i} style={active ? { color: style.highlightColor } : undefined}>
                {captionText(w.text, style)}
                {i < words.length - 1 ? " " : ""}
              </span>
            );
          })}
        </span>
      </div>
    </div>
  );
}
