import type { PlayableRange } from "@transcriptcut/shared/types/timeline";
import type { Fade, Join, ProgramItem } from "@transcriptcut/shared/timeline/program";

/**
 * The shape of what gets rendered -- items, their lengths, joins and fades
 * -- which the video graph (video.ts) and the audio graph (audio.ts) must
 * agree on exactly, so both are built from one Layout.
 */

/**
 * How much of each cut is smoothed with a crossfade instead of a hard
 * splice. Blends the existing tail of the segment before the cut into the
 * existing head of the segment after it -- no footage from the removed
 * region itself is used, so it stays truthful to what survived the edit.
 *
 * Deliberately short: this is footage of people talking, not music, so a
 * long crossfade means two different words are audibly playing on top of
 * each other for its whole duration (confirmed: 0.2s was long enough for
 * that overlap to be clearly audible as doubled/muddled speech). 30ms is
 * the kind of duration audio editors use for a "declick" crossfade -- just
 * enough to smooth the raw waveform-amplitude discontinuity a hard splice
 * can leave at the join (which is what actually causes an audible click/
 * pop, not the cut itself), short enough that two overlapping words aren't
 * perceptible as anything other than a clean cut.
 */
const CUT_CROSSFADE_SECONDS = 0.03;

function assertValidRanges(playableRanges: PlayableRange[]): void {
  if (playableRanges.length === 0) {
    throw new Error("Nothing to render -- the entire video has been cut.");
  }
  for (const r of playableRanges) {
    if (!Number.isFinite(r.start) || !Number.isFinite(r.end) || r.start < 0 || r.end <= r.start) {
      throw new Error(`Invalid playable range: ${JSON.stringify(r)}`);
    }
  }
}

/**
 * What to render when it's more than the playable ranges cut together: the
 * program from lib/timeline/program.ts (cards, transitions, fades).
 */
export type RenderProgram = { items: ProgramItem[]; joins: Join[]; fadeIn: Fade | null; fadeOut: Fade | null };

/** A frame size used for generated frames (cards, padding): whole pixels, at most 8K. */
export function assertValidFrame(frame: { width: number; height: number }, what: string): void {
  const { width, height } = frame;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > 8192 || height > 8192) {
    throw new Error(`Invalid ${what} frame size: ${width}x${height}`);
  }
}

const assertSeconds = (seconds: number, what: string) => {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 60) throw new Error(`Invalid ${what} length.`);
};
const assertColor = (color: string) => {
  if (color !== "black" && color !== "white") throw new Error("Invalid transition color.");
};

/** Longest audio fade at a dip between items: speech sits right next to scene boundaries. */
const DIP_AUDIO_MAX_SECONDS = 0.3;
/** Longest audio fade at the very start or end of the episode. */
const EDGE_AUDIO_MAX_SECONDS = 1;

export type ItemFade = { color: "black" | "white"; seconds: number; audioSeconds: number };

/**
 * Everything the video and audio graphs need to agree on, per item: how
 * long it renders, how much of it overlaps the item before, and any fade
 * at its edges. Shared so the two graphs stay in sync.
 */
export type Layout = {
  items: ProgramItem[];
  withCards: boolean;
  /**
   * Seconds each item renders for: its own length plus the overlap of any
   * join it absorbs, so the program comes out exactly as long as its items.
   */
  lengths: number[];
  /** Overlap of the join from item i-1 into item i (entry 0 unused). */
  overlaps: number[];
  fadeIns: (ItemFade | null)[];
  fadeOuts: (ItemFade | null)[];
  /**
   * Whether item i's video continues item i-1's in one chain: both are
   * footage, joined by a plain cut, with the same padding and no fade
   * between them. Entry 0 is always false. See videoRuns.
   */
  continuesRun: boolean[];
};

/**
 * Lays out what to render. Without a program that's the playable ranges
 * with the usual 30ms joins -- the graph every project without cards or
 * transitions has always had.
 *
 * Transitions never change the program's length: a dip fades each side's
 * own edge and keeps the usual join, and a crossfade's overlap is added to
 * the card it blends with, so the footage around it keeps its timing.
 */
export function layoutProgram(playableRanges: PlayableRange[], program?: RenderProgram): Layout {
  if (!program) assertValidRanges(playableRanges);
  const items: ProgramItem[] =
    program?.items ?? playableRanges.map((r) => ({ kind: "source", start: r.start, end: r.end }));
  const joins: Join[] = program?.joins ?? items.slice(1).map(() => ({ kind: "cut" }));
  if (program) {
    assertValidRanges(items.flatMap((item) => (item.kind === "source" ? [item] : [])));
    if (joins.length !== items.length - 1) throw new Error("Program joins don't match its items.");
    for (const item of items) {
      if (item.kind !== "card") continue;
      assertSeconds(item.card.duration, "card");
      if (!/^#[0-9a-fA-F]{6}$/.test(item.card.background)) throw new Error("Invalid card background color.");
    }
    for (const join of joins) {
      if (join.kind === "cut") continue;
      assertSeconds(join.seconds, "transition");
      if (join.kind === "dip") assertColor(join.color);
    }
    for (const fade of [program.fadeIn, program.fadeOut]) {
      if (!fade) continue;
      assertSeconds(fade.seconds, "fade");
      assertColor(fade.color);
    }
  }

  const logical = items.map((item) => (item.kind === "card" ? item.card.duration : item.end - item.start));
  const lengths = [...logical];
  const overlaps = logical.map(() => 0);
  const fadeIns: (ItemFade | null)[] = logical.map(() => null);
  const fadeOuts: (ItemFade | null)[] = logical.map(() => null);

  joins.forEach((join, j) => {
    const i = j + 1;
    const room = Math.min(logical[i - 1], logical[i]) / 2;
    if (join.kind === "crossfade") {
      const overlap = Math.min(join.seconds, room);
      overlaps[i] = overlap;
      // Grow the card side so the footage keeps its timing (the next card, if both are).
      if (items[i].kind === "card") lengths[i] += overlap;
      else lengths[i - 1] += overlap;
      return;
    }
    overlaps[i] = Math.min(CUT_CROSSFADE_SECONDS, room);
    // The join's crossfade would take its overlap out of the program, so
    // one side renders that much longer and the program keeps the edited
    // length captions and chapters are timed against: a card if there is
    // one, else the footage before the join, running on into what follows
    // it in the source (faded out by the crossfade).
    if (items[i].kind === "card") lengths[i] += overlaps[i];
    else lengths[i - 1] += overlaps[i];
    if (join.kind === "dip") {
      const seconds = Math.min(join.seconds / 2, room);
      const fade = { color: join.color, seconds, audioSeconds: Math.min(seconds, DIP_AUDIO_MAX_SECONDS) };
      fadeOuts[i - 1] = fade;
      fadeIns[i] = fade;
    }
  });
  const edge = (fade: Fade | null, length: number): ItemFade | null => {
    if (!fade) return null;
    const seconds = Math.min(fade.seconds, length / 2);
    return { color: fade.color, seconds, audioSeconds: Math.min(seconds, EDGE_AUDIO_MAX_SECONDS) };
  };
  if (items.length > 0) {
    fadeIns[0] = edge(program?.fadeIn ?? null, logical[0]);
    const last = items.length - 1;
    fadeOuts[last] = edge(program?.fadeOut ?? null, logical[last]) ?? fadeOuts[last];
  }

  const continuesRun = items.map((item, i) => {
    const prev = items[i - 1];
    return (
      i > 0 &&
      joins[i - 1].kind === "cut" &&
      item.kind === "source" &&
      prev.kind === "source" &&
      prev.pad?.scale === item.pad?.scale &&
      prev.pad?.color === item.pad?.color &&
      !fadeOuts[i - 1] &&
      !fadeIns[i]
    );
  });

  return {
    items,
    withCards: items.some((item) => item.kind === "card"),
    lengths,
    overlaps,
    fadeIns,
    fadeOuts,
    continuesRun,
  };
}

/**
 * Where source item i stops reading the source: its end, plus any overlap
 * it renders past it so a join doesn't shorten the program.
 */
export function renderEnd(layout: Layout, i: number): number {
  const item = layout.items[i];
  if (item.kind !== "source") throw new Error("Only footage has a source end.");
  return item.start + layout.lengths[i];
}

/** A stretch of items (first..last, inclusive) rendered as one video chain. */
export type Run = { first: number; last: number };

/**
 * Groups items into the video chains the render builds: consecutive
 * footage joined only by plain cuts shares one chain, and everything else
 * (cards, transitions, fades, a change of padding) starts a new one.
 *
 * This keeps ffmpeg's memory flat however many cuts there are. Every
 * chain reads the same decoded input, so each one costs a fixed slice of
 * memory for the whole render -- measured on ffmpeg 9.0.2 with a 1080p60
 * source, one chain per cut peaked at 3.1GB for 106 cuts and was
 * OOM-killed on a real episode with captions and cards. Runs bring that
 * project down to a handful of chains.
 */
export function videoRuns(layout: Layout): Run[] {
  const runs: Run[] = [];
  layout.items.forEach((_, i) => {
    if (layout.continuesRun[i]) runs[runs.length - 1].last = i;
    else runs.push({ first: i, last: i });
  });
  return runs;
}

const seconds3 = (n: number) => Number(n.toFixed(3));

/**
 * a+b+c+... grouped as a balanced tree. ffmpeg's expression parser nests
 * one level per term of a flat sum and refuses deep ones (measured on
 * 9.0.2: 80 terms parse, 100 fail with "Out of memory"); balanced, 1000
 * terms parse fine.
 */
export function balancedSum(terms: string[]): string {
  if (terms.length === 1) return terms[0];
  const mid = Math.ceil(terms.length / 2);
  return `(${balancedSum(terms.slice(0, mid))}+${balancedSum(terms.slice(mid))})`;
}

/**
 * Picks a run's footage out of the source in one chain: select keeps the
 * frames inside each range, and setpts closes each gap by shifting every
 * later frame back by exactly that gap, so each range starts where the one
 * before it ends -- the same times the per-cut xfade chain produced. Every
 * range but the last stops its join's overlap early, so the splice lands
 * where the audio's crossfade does (on video the overlap is under two
 * frames, so it's a plain splice). The fps= that
 * follows puts the result back on the source's frame grid.
 */
export function runSelection(layout: Layout, run: Run): { trim: string; select: string; setpts: string } {
  const ranges: { start: number; end: number }[] = [];
  for (let i = run.first; i <= run.last; i++) {
    const item = layout.items[i] as Extract<ProgramItem, { kind: "source" }>;
    const end = renderEnd(layout, i) - (i < run.last ? layout.overlaps[i + 1] : 0);
    ranges.push({ start: seconds3(item.start), end: seconds3(end) });
  }
  const first = ranges[0].start;
  const last = ranges[ranges.length - 1].end;
  const select = balancedSum(ranges.map((r) => `gte(t,${r.start.toFixed(3)})*lt(t,${r.end.toFixed(3)})`));
  const shifts = balancedSum(
    ranges.slice(1).map((r, k) => `gte(T,${r.start.toFixed(3)})*${seconds3(r.start - ranges[k].end).toFixed(3)}`)
  );
  return {
    trim: `trim=start=${first.toFixed(3)}:end=${last.toFixed(3)}`,
    select: `select='${select}'`,
    setpts: `setpts='(T-${first.toFixed(3)}-(${shifts}))/TB'`,
  };
}

