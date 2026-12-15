import { describe, expect, it } from "vitest";
import { findFillerCandidates, MAX_HABIT_PHRASES, normalizeHabitPhrases } from "@/lib/ai/filler-words";
import type { TranscriptWord } from "@transcriptcut/shared/types/transcript";

function words(...texts: string[]): TranscriptWord[] {
  return texts.map((text, i) => ({ id: String(i + 1), text, start: i, end: i + 0.5 }));
}

describe("stutters and restarts", () => {
  it("sends the first take of a repeated word as a stutter", () => {
    const { candidates } = findFillerCandidates(words("the", "the", "plan"));
    expect(candidates).toEqual([expect.objectContaining({ kind: "stutter", wordIds: ["1"] })]);
  });

  it("finds a restarted phrase, longest first, and only its first take", () => {
    const { candidates } = findFillerCandidates(words("so", "what", "we", "so", "what", "we", "did"));
    expect(candidates.map((c) => [c.kind, c.wordIds])).toEqual([["stutter", ["1", "2", "3"]]]);
  });

  it("ignores a repeat that starts again too late to be a stumble", () => {
    const late = words("we", "tried", "we", "tried").map((w, i) => (i >= 2 ? { ...w, start: w.start + 10, end: w.end + 10 } : w));
    expect(findFillerCandidates(late).candidates).toEqual([]);
  });

  it("compares words without case or punctuation", () => {
    const { candidates } = findFillerCandidates(words("I,", "I", "think"));
    expect(candidates.map((c) => c.wordIds)).toEqual([["1"]]);
  });
});

describe("findFillerCandidates", () => {
  it("flags standalone um/uh variants directly, in any case", () => {
    const { alwaysFillerIds, candidates } = findFillerCandidates(words("Um", "Hello", "UHH", "world"));
    expect(alwaysFillerIds).toEqual(["1", "3"]);
    expect(candidates).toEqual([]);
  });

  it("sends okay/ok to the model in any case and punctuation", () => {
    const { candidates } = findFillerCandidates(words("Okay,", "so", "OK.", "okay"));
    expect(candidates.map((c) => c.wordIds)).toEqual([["1"], ["3"], ["4"]]);
  });

  it("treats 'I suppose' as one candidate, not 'I' plus a lone 'suppose'", () => {
    const { candidates } = findFillerCandidates(words("that's,", "I", "suppose,", "it"));
    expect(candidates).toHaveLength(1);
    expect(candidates[0].wordIds).toEqual(["2", "3"]);
  });

  it("still sends a lone 'suppose' but never 'supposed'", () => {
    const { candidates } = findFillerCandidates(words("suppose", "we're", "supposed", "to"));
    expect(candidates.map((c) => c.wordIds)).toEqual([["1"]]);
  });

  it("marks the candidate inside its context", () => {
    const { candidates } = findFillerCandidates(words("I", "really", "like", "it"));
    expect(candidates[0].context).toBe("I really [[like]] it");
  });

  it("adds the speaker's habit phrases, longest match first", () => {
    const habits = normalizeHabitPhrases(["you know what", "right"]);
    const { candidates } = findFillerCandidates(words("you", "know", "what,", "right?", "you", "know"), habits);
    expect(candidates.map((c) => c.wordIds)).toEqual([["1", "2", "3"], ["4"], ["5", "6"]]);
  });

  it("gives every candidate a unique key", () => {
    const { candidates } = findFillerCandidates(words(...Array.from({ length: 200 }, (_, i) => ["okay", "w".repeat(i + 1)]).flat()));
    expect(new Set(candidates.map((c) => c.key)).size).toBe(200);
  });
});

describe("normalizeHabitPhrases", () => {
  it("cleans, dedupes and drops built-ins and over-long phrases", () => {
    expect(normalizeHabitPhrases(["Right?", "right", "Okay", "you know", "so yeah", "a b c d", "  "])).toEqual([
      ["right"],
      ["so", "yeah"],
    ]);
  });

  it("caps the list", () => {
    const many = Array.from({ length: 30 }, (_, i) => `tic${String.fromCharCode(97 + (i % 26))}${i}`);
    expect(normalizeHabitPhrases(many)).toHaveLength(MAX_HABIT_PHRASES);
  });
});
