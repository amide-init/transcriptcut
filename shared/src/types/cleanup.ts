/**
 * The cleanup agent's proposals (server/src/lib/agents/cleanup): filler
 * words, long pauses and repeated takes to cut. Nothing here is applied
 * server-side -- the editor highlights them and the user's Remove click
 * turns them into ordinary cut operations.
 */

export const CLEANUP_TASKS = ["fillers", "pauses", "repeats"] as const;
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

export type CleanupResult = {
  /** Words to cut, in transcript order; null when fillers weren't asked for. */
  fillerWordIds: string[] | null;
  /** Pause ranges to cut, in time order; null when pauses weren't asked for. */
  pauses: CleanupPause[] | null;
  /** Repeated takes, in time order; null when repeats weren't asked for. */
  repeats: CleanupRepeat[] | null;
  /** Habit words/phrases the agent found for this speaker, beyond the built-in list. */
  habitPhrases: string[];
};
