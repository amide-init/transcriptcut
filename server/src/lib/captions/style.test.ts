import { describe, expect, it } from "vitest";
import {
  buildAssStyleFields,
  CAPTION_MARGIN_V_PERCENT,
  ASS_LINE_PER_EM,
  CAPTION_FONT_INFO,
  CAPTION_THEMES,
  normalizeCaptionStyle,
  CAPTION_REFERENCE_HEIGHT,
  DEFAULT_CAPTION_STYLE,
  hexToAssColor,
} from "@/lib/captions/style";

describe("hexToAssColor", () => {
  it("converts #RRGGBB to ASS's &HAABBGGRR (byte-swapped, opaque)", () => {
    expect(hexToAssColor("#FF0000")).toBe("&H000000FF");
    expect(hexToAssColor("#00FF00")).toBe("&H0000FF00");
    expect(hexToAssColor("#0000FF")).toBe("&H00FF0000");
  });
});

describe("buildAssStyleFields", () => {
  it("converts the preview's em (a percent of the reference height) to libass's line height", () => {
    const fields = buildAssStyleFields({ ...DEFAULT_CAPTION_STYLE, fontSize: 2.2 }, 1080);
    expect(fields.fontSize).toBe(Math.round((2.2 / 100) * 1080 * ASS_LINE_PER_EM.Arial));
    expect(fields.fontSize).toBe(27);
  });

  it("uses each font's own line-to-em ratio", () => {
    const arial = buildAssStyleFields({ ...DEFAULT_CAPTION_STYLE, fontSize: 4 }, 1080);
    const verdana = buildAssStyleFields({ ...DEFAULT_CAPTION_STYLE, font: "Verdana", fontSize: 4 }, 1080);
    expect(verdana.fontSize).toBeGreaterThan(arial.fontSize);
  });

  it("scales the outline with the reference height", () => {
    expect(buildAssStyleFields(DEFAULT_CAPTION_STYLE, 1080).outline).toBe(2);
    expect(buildAssStyleFields(DEFAULT_CAPTION_STYLE, 2160).outline).toBe(4);
  });

  it("computes MarginV from CAPTION_MARGIN_V_PERCENT of the reference height", () => {
    const fields = buildAssStyleFields(DEFAULT_CAPTION_STYLE, 1080);
    expect(fields.marginV).toBe(Math.round((CAPTION_MARGIN_V_PERCENT / 100) * 1080));
  });

  it("scales with a different reference height (e.g. the render's actual probed output height)", () => {
    const fields576 = buildAssStyleFields(DEFAULT_CAPTION_STYLE, 576);
    const fields1080 = buildAssStyleFields(DEFAULT_CAPTION_STYLE, CAPTION_REFERENCE_HEIGHT);
    expect(fields576.fontSize).toBeLessThan(fields1080.fontSize);
  });

  it("computes a background alpha corresponding to 70% opacity", () => {
    const fields = buildAssStyleFields(DEFAULT_CAPTION_STYLE, 1080);
    // ASS alpha is inverted (00 = opaque); 70% opaque -> 30% transparent -> ~0x4D.
    expect(fields.backColour).toBe("&H4D000000");
  });
});

describe("normalizeCaptionStyle", () => {
  it("gives a style saved before the newer options the values that keep its look", () => {
    const old = { font: "Georgia", fontSize: 2.6, textColor: "#000000", outlineColor: "#FFFFFF", position: "bottom", background: true, wordHighlight: false, highlightColor: "#FF0000" } as const;
    expect(normalizeCaptionStyle(old)).toEqual({
      ...old,
      bold: false,
      uppercase: false,
      outlineWidth: "thin",
      backgroundColor: "#000000",
      backgroundOpacity: 0.7,
    });
  });
});

describe("CAPTION_THEMES", () => {
  it("only uses fonts the export draws the same way as the preview", () => {
    for (const theme of CAPTION_THEMES) expect(CAPTION_FONT_INFO[theme.style.font].matchesExport).toBe(true);
  });
});

