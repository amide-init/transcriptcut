import { describe, expect, it } from "vitest";
import type { TranscriptWord } from "@transcriptcut/shared/types/transcript";
import type { CutOperation } from "@transcriptcut/shared/types/edit-operation";
import { batch, findPauseCandidates, judgeInBatches, liveWords, MAX_PARALLEL_CALLS } from "./candidates";
import { SHORTENED_PAUSE_SECONDS, validFillerWordIds, validPauses } from "./validate";

function w(id: string, text: string, start: number, end: number): TranscriptWord {
  return { id, text, start, end };
}

const cut = (start: number, end: number): CutOperation => ({ id: `c${start}`, createdAt: 0, type: "cut", start, end });

const speech = [
  w("1", "Okay,", 0, 0.4),
  w("2", "so", 0.5, 0.7),
  w("3", "today", 3, 3.4), // 2.3s pause before
  w("4", "we", 3.5, 3.6),
  w("5", "talk.", 3.7, 4),
  w("6", "Next", 8, 8.3), // 4s pause before
];

describe("liveWords", () => {
  it("drops words a cut already covers", () => {
    expect(liveWords(speech, [cut(2.9, 3.65)]).map((x) => x.id)).toEqual(["1", "2", "5", "6"]);
  });
});

describe("findPauseCandidates", () => {
  it("finds gaps over the threshold with the words around them", () => {
    const pauses = findPauseCandidates(speech, []);
    expect(pauses.map((p) => [p.key, p.start, p.end])).toEqual([
      ["p0", 0.7, 3],
      ["p1", 4, 8],
    ]);
    expect(pauses[0].context).toContain("so ⟨pause 2.3s⟩ today");
  });

  it("skips a pause a cut already touches", () => {
    expect(findPauseCandidates(speech, [cut(5, 6)]).map((p) => p.start)).toEqual([0.7]);
  });

  it("adds a silence the word timings hid, trimmed at its edges", () => {
    // "today" is timed 3-3.4 and "we" 3.5-3.6, but say the audio is silent 3.3-5.3 inside a stretched word.
    const stretched = speech.map((x) => (x.id === "4" ? { ...x, end: 5.4 } : x.id === "5" ? { ...x, start: 5.5, end: 5.8 } : x));
    const pauses = findPauseCandidates(stretched, [], undefined, [{ start: 3.6, end: 5.4 }]);
    expect(pauses.map((p) => p.key)).toEqual(["p0", "p1", "p2"]);
    expect(pauses[1].start).toBeCloseTo(3.65);
    expect(pauses[1].end).toBeCloseTo(5.35);
    expect(pauses[2].start).toBe(5.8);
    expect(pauses[1].context).toContain("we ⟨pause 1.7s⟩ talk.");
  });

  it("ignores audio silences that repeat a word gap, hold a whole word, or are too short", () => {
    const silences = [
      { start: 0.6, end: 3.1 }, // the existing gap before "today"
      { start: 3.2, end: 4.1 }, // too short once trimmed
      { start: 3.45, end: 8.5 }, // "we" and "talk." sit inside it
    ];
    expect(findPauseCandidates(speech, [], undefined, silences).map((p) => p.start)).toEqual([0.7, 4]);
  });
});

describe("validFillerWordIds", () => {
  const candidates = [
    { key: "f0", kind: "filler" as const, wordIds: ["1"], text: "Okay,", context: "" },
    { key: "f1", kind: "filler" as const, wordIds: ["2"], text: "so", context: "" },
  ];

  it("keeps confirmed keys plus always-filler ids, in transcript order", () => {
    expect(validFillerWordIds(speech, ["4"], candidates, ["f0"])).toEqual(["1", "4"]);
  });

  it("ignores keys and ids the model or scan made up", () => {
    expect(validFillerWordIds(speech, ["nope"], candidates, ["f9", "zzz"])).toEqual([]);
  });
});

describe("validPauses", () => {
  const candidates = findPauseCandidates(speech, []);

  it("cuts a removed pause whole and leaves a breath in a shortened one", () => {
    const pauses = validPauses(candidates, [
      { key: "p1", action: "shorten", reason: "long gap between thoughts" },
      { key: "p0", action: "remove", reason: "hesitation" },
    ]);
    const half = SHORTENED_PAUSE_SECONDS / 2;
    expect(pauses).toEqual([
      { start: 0.7, end: 3, action: "remove", reason: "hesitation" },
      { start: 4 + half, end: 8 - half, action: "shorten", reason: "long gap between thoughts" },
    ]);
  });

  it("drops kept pauses, unknown keys and repeats", () => {
    const pauses = validPauses(candidates, [
      { key: "p0", action: "keep", reason: "dramatic beat" },
      { key: "p7", action: "remove", reason: "" },
      { key: "p1", action: "remove", reason: "" },
      { key: "p1", action: "shorten", reason: "" },
    ]);
    expect(pauses.map((p) => [p.start, p.action])).toEqual([[4, "remove"]]);
  });
});

describe("judgeInBatches", () => {
  it("splits into batches", () => {
    expect(batch(Array.from({ length: 200 }, (_, i) => i)).map((b) => b.length)).toEqual([80, 80, 40]);
  });

  it("keeps the batches that succeeded when one fails", async () => {
    const items = Array.from({ length: 170 }, (_, i) => i);
    let call = 0;
    const out = await judgeInBatches(items, async (b) => {
      if (call++ === 1) throw new Error("rate limited");
      return b.slice(0, 1);
    });
    expect(out).toEqual([0, 160]);
  });

  it("keeps at most MAX_PARALLEL_CALLS calls in flight, and results in order", async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await judgeInBatches(Array.from({ length: 20 }, (_, i) => i), async (b) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return b;
    }, 1);
    expect(peak).toBe(MAX_PARALLEL_CALLS);
    expect(out).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  it("fails when every batch fails, and makes no call for no items", async () => {
    await expect(judgeInBatches([1], async () => Promise.reject(new Error("bad model")))).rejects.toThrow("bad model");
    await expect(judgeInBatches([], async () => Promise.reject(new Error("never")))).resolves.toEqual([]);
  });
});
