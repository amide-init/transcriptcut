import { describe, expect, it } from "vitest";
import { logoPositionToCss } from "./logo";

describe("logoPositionToCss", () => {
  it("anchors bottom-right using percent (frame-relative, not px)", () => {
    const style = logoPositionToCss("bottom-right", 3, 4, 100);
    expect(style).toMatchObject({ position: "absolute", bottom: "4%", right: "3%" });
    expect(style.top).toBeUndefined();
    expect(style.left).toBeUndefined();
  });

  it("anchors top-left", () => {
    const style = logoPositionToCss("top-left", 3, 4, 100);
    expect(style).toMatchObject({ top: "4%", left: "3%" });
  });

  it("converts opacity 0-100 to CSS 0-1", () => {
    expect(logoPositionToCss("top-left", 0, 0, 51).opacity).toBe(0.51);
  });

  it("defaults to fully opaque when opacity is omitted", () => {
    expect(logoPositionToCss("top-left", 0, 0).opacity).toBe(1);
  });
});
