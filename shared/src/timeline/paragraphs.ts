import type { TranscriptSegment, TranscriptWord } from "../types/transcript";
import { splitIntoSentences } from "./sentences";

/** A word as the transcript shows it: `display` carries the punctuation and capitals from segment.text. */
export type ParagraphWord = TranscriptWord & { display: string };

export type ParagraphSentence = { words: ParagraphWord[]; start: number; end: number };

export type Paragraph = {
  /** The first word's id: stable while the transcript is unchanged. */
  id: string;
  speaker?: string;
  /** Every segment with a word in this paragraph, for speaker renames. */
  segmentIds: string[];
  start: number;
  end: number;
  sentences: ParagraphSentence[];
};

/** A silence at least this long between sentences starts a new paragraph. */
export const PARAGRAPH_GAP_SECONDS = 2;
/** A paragraph holds at most this many sentences. */
export const MAX_PARAGRAPH_SENTENCES = 6;

/**
 * The words' text with the punctuation that only segment.text carries
 * (Whisper's word tokens are bare -- see splitIntoSentences). Matched by
 * position, so it is used only when segment.text has exactly one token per
 * word; otherwise the bare words are shown.
 */
export function displayWords(segment: TranscriptSegment): ParagraphWord[] {
  const tokens = segment.text.split(/\s+/).filter(Boolean);
  const aligned =
    tokens.length === segment.words.length &&
    tokens.every((t, i) => bare(t) === bare(segment.words[i].text));
  return segment.words.map((w, i) => ({ ...w, display: aligned ? tokens[i] : w.text.trim() }));
}

function bare(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");
}

/**
 * Groups a transcript into readable paragraphs, the way a person would
 * lay it out: a new paragraph when the speaker changes, after a pause of
 * PARAGRAPH_GAP_SECONDS, or once a paragraph has MAX_PARAGRAPH_SENTENCES
 * sentences. Display only -- the stored segments are untouched, and cuts
 * don't move paragraph breaks (so editing doesn't reflow the text).
 */
export function groupIntoParagraphs(segments: TranscriptSegment[]): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  let current: Paragraph | null = null;

  for (const segment of segments) {
    const words = displayWords(segment);
    const byId = new Map(words.map((w) => [w.id, w]));
    for (const sentence of splitIntoSentences(segment)) {
      const shown: ParagraphSentence = {
        words: sentence.words.map((w) => byId.get(w.id)!),
        start: sentence.start,
        end: sentence.end,
      };
      const breakHere =
        !current ||
        (current.speaker ?? null) !== (segment.speaker ?? null) ||
        sentence.start - current.end >= PARAGRAPH_GAP_SECONDS ||
        current.sentences.length >= MAX_PARAGRAPH_SENTENCES;
      if (breakHere) {
        current = {
          id: shown.words[0].id,
          speaker: segment.speaker,
          segmentIds: [],
          start: shown.start,
          end: shown.end,
          sentences: [],
        };
        paragraphs.push(current);
      }
      current!.sentences.push(shown);
      current!.end = Math.max(current!.end, shown.end);
      if (current!.segmentIds[current!.segmentIds.length - 1] !== segment.id) current!.segmentIds.push(segment.id);
    }
  }
  return paragraphs;
}
