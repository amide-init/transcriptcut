import { describe, expect, it } from "vitest";
import type { TranscriptSegment } from "@transcriptcut/shared/types/transcript";
import type { CutOperation } from "@transcriptcut/shared/types/edit-operation";
import { liveSentences, mergeRepeatGroups, repeatWindows, type LiveSentence } from "./repeats";

/** One segment per sentence, words 0.3s apart. */
function segments(...sentences: [start: number, text: string][]): TranscriptSegment[] {
  return sentences.map(([start, text], s) => {
    const words = text.split(" ").map((t, i) => ({
      id: `s${s}w${i}`,
      text: t.replace(/[.!?]$/, ""),
      start: start + i * 0.3,
      end: start + i * 0.3 + 0.25,
    }));
    return { id: `s${s}`, start, end: words.at(-1)!.end, text, words };
  });
}

const sentence = (index: number, start: number): LiveSentence => ({
  index,
  start,
  end: start + 2,
  text: `sentence ${index}`,
  wordIds: [`w${index}`],
});

describe("liveSentences", () => {
  const segs = segments([0, "So the main thing is."], [5, "So the main thing is pricing."]);

  it("numbers sentences in order with their words", () => {
    const out = liveSentences(segs, []);
    expect(out.map((s) => [s.index, s.text])).toEqual([
      [0, "So the main thing is"],
      [1, "So the main thing is pricing"],
    ]);
    expect(out[0].wordIds).toEqual(["s0w0", "s0w1", "s0w2", "s0w3", "s0w4"]);
  });

  it("drops a fully cut sentence and trims a partly cut one", () => {
    const cuts: CutOperation[] = [
      { id: "a", createdAt: 0, type: "cut", start: 0, end: 2 },
      { id: "b", createdAt: 0, type: "cut", start: 5, end: 5.3 },
    ];
    expect(liveSentences(segs, cuts).map((s) => [s.index, s.text, s.start])).toEqual([[0, "the main thing is pricing", 5.3]]);
  });
});

describe("repeatWindows", () => {
  it("shows every pair within the window together at least once", () => {
    const all = [0, 50, 89, 100, 170, 260, 400].map((t, i) => sentence(i, t));
    const stretches = repeatWindows(all, 90);
    for (const a of all) {
      for (const b of all) {
        if (a.index < b.index && b.start - a.start <= 90) {
          expect(stretches.some((st) => st.includes(a) && st.includes(b))).toBe(true);
        }
      }
    }
  });

  it("skips stretches with nothing to compare", () => {
    expect(repeatWindows([sentence(0, 0)], 90)).toEqual([]);
    expect(repeatWindows([sentence(0, 0), sentence(1, 500)], 90)).toEqual([]);
  });
});

describe("mergeRepeatGroups", () => {
  const all = [0, 10, 20, 60, 200].map((t, i) => sentence(i, t));

  it("cuts every take but the kept one", () => {
    const out = mergeRepeatGroups(all, [{ sentences: [0, 1], keep: 1, reason: "retake" }]);
    expect(out).toEqual([
      {
        kept: { start: 10, end: 12, text: "sentence 1" },
        removed: [{ start: 0, end: 2, text: "sentence 0", wordIds: ["w0"] }],
        reason: "retake",
      },
    ]);
  });

  it("merges groups from overlapping stretches and keeps the latest kept take", () => {
    const out = mergeRepeatGroups(all, [
      { sentences: [0, 1], keep: 1, reason: "a" },
      { sentences: [1, 2], keep: 2, reason: "b" },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].kept.start).toBe(20);
    expect(out[0].removed.map((r) => r.start)).toEqual([0, 10]);
  });

  it("never cuts a sentence more than 90s from the kept take", () => {
    const out = mergeRepeatGroups(all, [{ sentences: [3, 4], keep: 4, reason: "" }]);
    expect(out).toEqual([]);
  });

  it("ignores made-up numbers and groups whose kept take isn't in them", () => {
    expect(
      mergeRepeatGroups(all, [
        { sentences: [0, 99], keep: 0, reason: "" },
        { sentences: [0, 1], keep: 2, reason: "" },
      ])
    ).toEqual([]);
  });
});
