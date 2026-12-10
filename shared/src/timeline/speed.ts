/**
 * Playback speed. A project's export speed plays the whole finished
 * program faster (pitch kept): the render applies it as its very last step
 * (lib/ffmpeg/plan/), so everything laid out on program time -- captions,
 * cards, B-roll, transitions -- speeds up with it and needs no changes.
 * Only times written into or next to the file (chapters, SRT/VTT, the
 * transcript export) are divided by it, through outputTime.
 *
 * The editor keeps working in program time at 1x; the player's own speed
 * is a preview setting that starts at the export speed.
 */

export const MIN_SPEED = 1;
export const MAX_SPEED = 2;
export const SPEED_STEP = 0.05;

/** Every offered speed: 1x to 2x in 0.05 steps (1, 1.05, 1.1, ... 2). */
export const PLAYBACK_SPEEDS: readonly number[] = Array.from(
  { length: Math.round((MAX_SPEED - MIN_SPEED) / SPEED_STEP) + 1 },
  (_, i) => roundToStep(MIN_SPEED + i * SPEED_STEP)
);

/** A few common speeds for the player's click-to-cycle button. */
export const QUICK_SPEEDS: readonly number[] = [1, 1.25, 1.5, 1.75, 2];

/** One of PLAYBACK_SPEEDS; a plain number at runtime, branded for intent. */
export type PlaybackSpeed = number;

function roundToStep(value: number): number {
  return Number((Math.round(value / SPEED_STEP) * SPEED_STEP).toFixed(2));
}

/**
 * Is this one of the offered speeds? Tolerates float noise (e.g. 1.1000000000000003
 * read back from a REAL column), so only values on the 0.05 grid within 1x-2x pass.
 */
export function isPlaybackSpeed(value: unknown): value is PlaybackSpeed {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (value < MIN_SPEED - 1e-9 || value > MAX_SPEED + 1e-9) return false;
  return Math.abs(value / SPEED_STEP - Math.round(value / SPEED_STEP)) < 1e-6;
}

/** A stored or requested speed, snapped onto the grid, or 1 for anything that isn't an offered speed. */
export function toPlaybackSpeed(value: unknown): PlaybackSpeed {
  return isPlaybackSpeed(value) ? roundToStep(value) : 1;
}

/** The next quick speed above this one, wrapping back to 1 (the player's speed button). */
export function nextQuickSpeed(current: number): PlaybackSpeed {
  return QUICK_SPEEDS.find((s) => s > current + 1e-9) ?? QUICK_SPEEDS[0];
}

/** Where a moment on the program (1x) timeline lands in the exported file. */
export function outputTime(programSeconds: number, speed: number): number {
  return programSeconds / toPlaybackSpeed(speed);
}

/** "1.25×" */
export function formatSpeed(speed: number): string {
  return `${roundToStep(speed)}×`;
}
