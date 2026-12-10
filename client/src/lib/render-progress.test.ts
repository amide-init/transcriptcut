import { describe, expect, it } from "vitest";
import { formatTimeLeft, renderProgressLabel } from "@/lib/render-progress";

describe("render progress label", () => {
  it("formats time left", () => {
    expect(formatTimeLeft(2)).toBe("about 5s left");
    expect(formatTimeLeft(42)).toBe("about 45s left");
    expect(formatTimeLeft(170)).toBe("about 3 min left");
    expect(formatTimeLeft(3900)).toBe("about 1 h 5 min left");
  });

  it("says what's running, how far, and how long", () => {
    expect(renderProgressLabel(null)).toBe("Queued…");
    expect(renderProgressLabel({ status: "processing", progress: 0.426, stage: "video", secondsLeft: 170 })).toBe(
      "Rendering video… 42% · about 3 min left"
    );
    expect(renderProgressLabel({ status: "processing", progress: 0.01, stage: "audio", secondsLeft: null })).toBe(
      "Rendering audio… 1%"
    );
  });
});
