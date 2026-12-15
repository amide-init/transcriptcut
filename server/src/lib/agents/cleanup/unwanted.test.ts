import { describe, expect, it } from "vitest";
import type { TranscriptSegment } from "@transcriptcut/shared/types/transcript";
import type { CutOperation } from "@transcriptcut/shared/types/edit-operation";
import {
  batchParagraphs,
  formatParagraphs,
  MAX_UNWANTED_WORDS,
  unwantedParagraphs,
  validUnwanted,
  type UnwantedPick,
} from "./unwanted";

/** One segment of half-second words starting at `start`. */
function segment(id: string, text: string, start: number): TranscriptSegment {
  const words = text.split(" ").map((t, i) => ({
    id: `${id}-${i}`,
    text: t.replace(/[.,!?]/g, ""),
    start: start + i * 0.5,
    end: start + i * 0.5 + 0.4,
  }));
  return { id, start, end: words[words.length - 1].end, text, words };
}

const cut = (start: number, end: number): CutOperation => ({ id: `c${start}`, createdAt: 0, type: "cut", start, end });

// Two paragraphs: a 10s silence separates them.
const segments = [
  segment("a", "The price is twelve, sorry, sorry, let me say that again. The price is ten.", 0),
  segment("b", "Are we recording? Okay great.", 20),
];

const pick = (p: Partial<UnwantedPick>): UnwantedPick => ({
  paragraph: 0,
  from: 0,
  to: 0,
  category: "mistake",
  reason: "r",
  ...p,
});

describe("unwantedParagraphs", () => {
  it("numbers paragraphs across the transcript and leaves out cut words", () => {
    const paragraphs = unwantedParagraphs(segments, [cut(0, 0.45)]);
    expect(paragraphs.map((p) => p.index)).toEqual([0, 1]);
    expect(paragraphs[0].words[0].text).toBe("price");
  });

  it("keeps only paragraphs that overlap a range, with their original numbers", () => {
    expect(unwantedParagraphs(segments, [], { start: 19, end: 30 }).map((p) => p.index)).toEqual([1]);
  });

  it("shows the model numbered words", () => {
    expect(formatParagraphs(unwantedParagraphs(segments, []).slice(1))).toBe(
      "P1: [0]Are [1]we [2]recording [3]Okay [4]great"
    );
  });
});

describe("batchParagraphs", () => {
  it("never splits a paragraph and starts a new batch past the word budget", () => {
    const paragraphs = unwantedParagraphs(segments, []);
    expect(batchParagraphs(paragraphs, 10).map((b) => b.map((p) => p.index))).toEqual([[0], [1]]);
    expect(batchParagraphs(paragraphs, 1000)).toHaveLength(1);
  });
});

describe("validUnwanted", () => {
  const paragraphs = unwantedParagraphs(segments, []);

  it("maps picks to the real words and their times", () => {
    // "twelve sorry sorry let me say that again" = words 3..10 of paragraph 0.
    const [span] = validUnwanted(paragraphs, [pick({ from: 3, to: 10, reason: "restart" })]);
    expect(span.text).toBe("twelve sorry sorry let me say that again");
    expect(span.start).toBe(paragraphs[0].words[3].start);
    expect(span.end).toBe(paragraphs[0].words[10].end);
    expect(span.category).toBe("mistake");
  });

  it("drops picks the transcript can't back up", () => {
    const bad = [
      pick({ paragraph: 7 }), // no such paragraph
      pick({ from: 2, to: 1 }), // backwards
      pick({ from: 0, to: 99 }), // past the paragraph
      pick({ from: -1, to: 0 }),
      pick({ from: 0.5, to: 1 }),
    ];
    expect(validUnwanted(paragraphs, bad)).toEqual([]);
  });

  it("drops a stretch too long to be one mistake", () => {
    const long = unwantedParagraphs([segment("x", Array(MAX_UNWANTED_WORDS + 5).fill("word").join(" "), 0)], []);
    expect(validUnwanted(long, [pick({ from: 0, to: MAX_UNWANTED_WORDS })])).toEqual([]);
  });

  it("merges overlapping picks and sorts by time", () => {
    const spans = validUnwanted(paragraphs, [
      pick({ paragraph: 1, from: 0, to: 2, category: "production" }),
      pick({ from: 4, to: 5 }),
      pick({ from: 5, to: 6 }),
    ]);
    expect(spans.map((s) => s.text)).toEqual(["sorry sorry let", "Are we recording"]);
  });
});
