import { describe, expect, it } from "vitest";
import { formatSpeed, isPlaybackSpeed, nextQuickSpeed, outputTime, PLAYBACK_SPEEDS, toPlaybackSpeed } from "./speed";

describe("speed", () => {
  it("accepts only the offered speeds", () => {
    expect(toPlaybackSpeed(1.5)).toBe(1.5);
    expect(toPlaybackSpeed(3)).toBe(1);
    expect(toPlaybackSpeed("1.5")).toBe(1);
    expect(toPlaybackSpeed(null)).toBe(1);
    expect(toPlaybackSpeed(1.05)).toBe(1.05);
    expect(toPlaybackSpeed(1.1000000000000003)).toBe(1.1);
    expect(toPlaybackSpeed(1.07)).toBe(1);
    expect(toPlaybackSpeed(0.95)).toBe(1);
    expect(toPlaybackSpeed(2.05)).toBe(1);
  });

  it("offers 1x to 2x in 0.05 steps", () => {
    expect(PLAYBACK_SPEEDS).toHaveLength(21);
    expect(PLAYBACK_SPEEDS[0]).toBe(1);
    expect(PLAYBACK_SPEEDS[1]).toBe(1.05);
    expect(PLAYBACK_SPEEDS[2]).toBe(1.1);
    expect(PLAYBACK_SPEEDS.at(-1)).toBe(2);
    expect(PLAYBACK_SPEEDS.every(isPlaybackSpeed)).toBe(true);
    // Every option survives the <select>'s string round-trip.
    for (const s of PLAYBACK_SPEEDS) expect(toPlaybackSpeed(Number(String(s)))).toBe(s);
  });

  it("cycles the player's quick speeds, from any speed", () => {
    expect(nextQuickSpeed(1)).toBe(1.25);
    expect(nextQuickSpeed(1.1)).toBe(1.25);
    expect(nextQuickSpeed(1.75)).toBe(2);
    expect(nextQuickSpeed(2)).toBe(1);
  });

  it("maps program time onto the faster file", () => {
    expect(outputTime(90, 1.5)).toBe(60);
    expect(outputTime(100, 1.25)).toBe(80);
    expect(outputTime(42, 1)).toBe(42);
    expect(outputTime(42, 7)).toBe(42);
  });

  it("formats", () => {
    expect(formatSpeed(1.25)).toBe("1.25×");
  });
});
