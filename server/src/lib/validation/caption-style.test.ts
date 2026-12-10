import { describe, expect, it } from "vitest";
import { captionStyleSchema } from "@/lib/validation/caption-style";

describe("captionStyleSchema", () => {
  it("accepts a style saved before the newer options, filling them in", () => {
    const parsed = captionStyleSchema.parse({
      font: "Arial",
      fontSize: 2.2,
      textColor: "#FFFFFF",
      outlineColor: "#000000",
      position: "bottom",
      background: false,
      wordHighlight: false,
      highlightColor: "#FF0000",
    });
    expect(parsed).toMatchObject({ bold: false, uppercase: false, outlineWidth: "thin", backgroundOpacity: 0.7 });
  });

  it("refuses an unknown outline width or an out-of-range opacity", () => {
    const base = { font: "Poppins", fontSize: 3, textColor: "#FFFFFF", outlineColor: "#000000", position: "bottom", background: true, wordHighlight: false, highlightColor: "#FF0000" };
    expect(captionStyleSchema.safeParse({ ...base, outlineWidth: "huge" }).success).toBe(false);
    expect(captionStyleSchema.safeParse({ ...base, backgroundOpacity: 0 }).success).toBe(false);
  });
});
