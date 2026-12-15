import { describe, expect, it } from "vitest";
import { displayWords, groupIntoParagraphs, MAX_PARAGRAPH_SENTENCES } from "./paragraphs";
import { cutForWords, shortenPauseCut, wordsBetween } from "./word-range";
import type { TranscriptSegment, TranscriptWord } from "../types/transcript";

let nextId = 0;
/** A segment of one-second words starting at `start`, its text as given (punctuation included). */
function segment(text: string, start: number, speaker?: string): TranscriptSegment {
  const tokens = text.split(" ");
  const words: TranscriptWord[] = tokens.map((t, i) => ({
    id: `w${nextId++}`,
    text: t.replace(/[.,!?]/g, ""),
    start: start + i,
    end: start + i + 0.9,
  }));
  return { id: `s${nextId++}`, start, end: words[words.length - 1].end, text, words, speaker };
}

const texts = (p: ReturnType<typeof groupIntoParagraphs>[number]) =>
  p.sentences.map((s) => s.words.map((w) => w.display).join(" "));

describe("displayWords", () => {
  it("takes punctuation from segment.text when tokens line up with the words", () => {
    expect(displayWords(segment("Hello, world. Bye!", 0)).map((w) => w.display)).toEqual(["Hello,", "world.", "Bye!"]);
  });

  it("falls back to the bare words when the token count differs", () => {
    const seg = segment("Hello world", 0);
    seg.text = "Hello there world";
    expect(displayWords(seg).map((w) => w.display)).toEqual(["Hello", "world"]);
  });
});

describe("groupIntoParagraphs", () => {
  it("joins short segments by the same speaker into one paragraph", () => {
    const paragraphs = groupIntoParagraphs([segment("Hi there.", 0, "A"), segment("How are you?", 2, "A")]);
    expect(paragraphs).toHaveLength(1);
    expect(texts(paragraphs[0])).toEqual(["Hi there.", "How are you?"]);
    expect(paragraphs[0].segmentIds).toHaveLength(2);
    expect(paragraphs[0].id).toBe(paragraphs[0].sentences[0].words[0].id);
  });

  it("breaks when the speaker changes", () => {
    const paragraphs = groupIntoParagraphs([segment("Hi there.", 0, "A"), segment("Hello.", 2, "B")]);
    expect(paragraphs.map((p) => p.speaker)).toEqual(["A", "B"]);
  });

  it("breaks after a long pause", () => {
    const paragraphs = groupIntoParagraphs([segment("Hi there.", 0), segment("Later on.", 10)]);
    expect(paragraphs).toHaveLength(2);
  });

  it("caps the sentences in one paragraph", () => {
    const segments = Array.from({ length: MAX_PARAGRAPH_SENTENCES + 1 }, (_, i) => segment("Yes.", i * 1.5));
    const paragraphs = groupIntoParagraphs(segments);
    expect(paragraphs.map((p) => p.sentences.length)).toEqual([MAX_PARAGRAPH_SENTENCES, 1]);
  });

  it("splits a segment's sentences across a break without losing a word", () => {
    const seg = segment("One. Two. Three. Four. Five. Six. Seven. Eight.", 0);
    const paragraphs = groupIntoParagraphs([seg]);
    expect(paragraphs.flatMap((p) => p.sentences.flatMap((s) => s.words.map((w) => w.id)))).toEqual(
      seg.words.map((w) => w.id)
    );
  });
});

describe("word ranges", () => {
  const words = segment("a b c d e", 0).words;

  it("takes every word between two ids, either way round", () => {
    expect(wordsBetween(words, words[3].id, words[1].id).map((w) => w.text)).toEqual(["b", "c", "d"]);
    expect(wordsBetween(words, "nope", words[1].id)).toEqual([]);
  });

  it("cuts a contiguous run as one range, never past its last word", () => {
    const cut = cutForWords(words.slice(1, 4), words)!;
    expect(cut.end).toBe(words[3].end);
    // Padded into the silence before "b", but not into "a".
    expect(cut.start).toBeGreaterThanOrEqual(words[0].end);
    expect(cut.start).toBeLessThanOrEqual(words[1].start);
    expect(cutForWords([], words)).toBeNull();
  });

  it("shortens a pause around its middle", () => {
    expect(shortenPauseCut(1, 3)).toEqual({ start: 1.15, end: 2.85 });
    expect(shortenPauseCut(1, 1.2)).toBeNull();
  });
});
