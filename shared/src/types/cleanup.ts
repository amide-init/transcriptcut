/**
 * The cleanup agent's proposals (server/src/lib/agents/cleanup): filler
 * words, long pauses and repeated takes to cut. Nothing here is applied
 * server-side -- the editor highlights them and the user's Remove click
 * turns them into ordinary cut operations.
 */

export const CLEANUP_TASKS = ["fillers", "pauses", "repeats", "unwanted"] as const;
export type CleanupTask = (typeof CLEANUP_TASKS)[number];

/** "remove" cuts the whole pause; "shorten" leaves a natural breath. */
export type PauseAction = "remove" | "shorten";

export type CleanupPause = {
  /** The range to cut, in source seconds. */
  start: number;
  end: number;
  action: PauseAction;
  reason: string;
};

/**
 * Only sentences this close together (start to start, in source seconds)
 * count as repeats: a point made again much later is usually deliberate.
 */
export const REPEAT_WINDOW_SECONDS = 90;

export type RepeatSentence = { start: number; end: number; text: string };

/** Sentences that say the same thing: one take stays, the others are cut. */
export type CleanupRepeat = {
  kept: RepeatSentence;
  removed: (RepeatSentence & { wordIds: string[] })[];
  reason: string;
};

/**
 * What an unwanted stretch is:
 * - mistake: an apology or restart aimed at the recording ("sorry, sorry",
 *   "let me say that again") and the botched words it abandons;
 * - production: talk about the recording itself ("are we rolling?", "cut that");
 * - profanity: swearing.
 */
export const UNWANTED_CATEGORIES = ["mistake", "production", "profanity"] as const;
export type UnwantedCategory = (typeof UNWANTED_CATEGORIES)[number];

/** A stretch of words the cleanup agent proposes cutting, found by reading a whole paragraph. */
export type CleanupSpan = {
  wordIds: string[];
  /** Source seconds: the first word's start and the last word's end. */
  start: number;
  end: number;
  text: string;
  category: UnwantedCategory;
  reason: string;
};

/** Limits a cleanup run to part of the transcript (a paragraph), in source seconds. */
export type CleanupRange = { start: number; end: number };

export type CleanupResult = {
  /** Words to cut, in transcript order; null when fillers weren't asked for. */
  fillerWordIds: string[] | null;
  /** Pause ranges to cut, in time order; null when pauses weren't asked for. */
  pauses: CleanupPause[] | null;
  /** Repeated takes, in time order; null when repeats weren't asked for. */
  repeats: CleanupRepeat[] | null;
  /** Mistakes, recording talk and swearing, in time order; null when unwanted wasn't asked for. */
  unwanted: CleanupSpan[] | null;
  /** Habit words/phrases the agent found for this speaker, beyond the built-in list. */
  habitPhrases: string[];
};
