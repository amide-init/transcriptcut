import { describe, expect, it } from "vitest";
import { estimateSecondsLeft, overallProgress, stageWeights } from "./render-progress";

describe("render progress", () => {
  it("weights only the stages a render runs, summing to 1", () => {
    for (const stages of [["edit", "audio", "video"], ["edit", "loudness", "audio", "video"], ["edit", "audio"], ["edit", "loudness", "audio"]] as const) {
      const sum = [...stageWeights(stages).values()].reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1);
    }
    // The encode is most of a video export.
    expect(stageWeights(["edit", "audio", "video"]).get("video")).toBeGreaterThan(0.8);
  });

  it("counts earlier stages as done", () => {
    const stages = ["edit", "loudness", "audio", "video"] as const;
    expect(overallProgress(stages, "edit", 0)).toBe(0);
    expect(overallProgress(stages, "loudness", 0)).toBeCloseTo(0.08);
    expect(overallProgress(stages, "video", 0)).toBeCloseTo(0.15);
    expect(overallProgress(stages, "video", 0.5)).toBeCloseTo(0.575);
    expect(overallProgress(stages, "video", 1)).toBeCloseTo(1);
  });

  it("clamps fractions ffmpeg overshoots or can't report", () => {
    expect(overallProgress(["audio"], "audio", 1.2)).toBe(1);
    expect(overallProgress(["audio"], "audio", -1)).toBe(0);
    expect(overallProgress(["audio"], "audio", NaN)).toBe(0);
  });

  it("estimates time left from the rate so far, once there is one", () => {
    expect(estimateSecondsLeft(60, 0.25)).toBe(180);
    expect(estimateSecondsLeft(2, 0.5)).toBeNull();
    expect(estimateSecondsLeft(60, 0.01)).toBeNull();
    expect(estimateSecondsLeft(60, 1)).toBeNull();
  });
});
