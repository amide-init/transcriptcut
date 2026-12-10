import type { ItemPad } from "@transcriptcut/shared/timeline/program";
import { renderEnd, runSelection, videoRuns, type Layout, type Run } from "./layout";

/** Cloned frames after each segment but the last; see buildVideoChains. */
const SEGMENT_TAIL_PAD = "tpad=stop_mode=clone:stop_duration=0.1";

/**
 * Cards and padded footage join through xfade, which needs identical frame
 * size, rate, pixel format and timebase on both sides (audio.ts has the
 * audio half of this).
 *
 * The rate comes from fps= (sources) and the color source's own r= (cards),
 * which also gives both the same 1/rate timebase. Don't add settb here:
 * measured on ffmpeg 9, forcing another timebase after fps= brings back
 * the dropped-footage join the fps= fix exists for.
 */
const CARD_VIDEO_FORMAT = "format=yuv420p,setsar=1";

/** fade= filters for a run's edges, appended to its video chain. */
function videoFades(layout: Layout, run: Run, length: number): string {
  const parts: string[] = [];
  const fadeIn = layout.fadeIns[run.first];
  const fadeOut = layout.fadeOuts[run.last];
  if (fadeIn) parts.push(`fade=t=in:st=0:d=${fadeIn.seconds.toFixed(3)}:color=${fadeIn.color}`);
  if (fadeOut) {
    const start = length - fadeOut.seconds;
    parts.push(`fade=t=out:st=${start.toFixed(3)}:d=${fadeOut.seconds.toFixed(3)}:color=${fadeOut.color}`);
  }
  return parts.map((p) => `,${p}`).join("");
}

export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Scene padding: shrink the footage to `scale` of the frame and centre it
 * on a solid border, back at the full frame size. The color is only ever
 * a validated '#RRGGBB'.
 */
export function buildPadFilter(pad: ItemPad, frame: { width: number; height: number }): string {
  if (!Number.isFinite(pad.scale) || pad.scale < 0.4 || pad.scale >= 1) throw new Error("Invalid padding size.");
  if (!/^#[0-9a-fA-F]{6}$/.test(pad.color)) throw new Error("Invalid padding color.");
  const w = even(frame.width * pad.scale);
  const h = even(frame.height * pad.scale);
  const color = pad.color.slice(1).toUpperCase();
  return `scale=${w}:${h},pad=${frame.width}:${frame.height}:(ow-iw)/2:(oh-ih)/2:color=0x${color},setsar=1`;
}

/**
 * The program's video, ending in [outv]: one chain per run of footage (or
 * card), joined by xfade. With cards or padding, grading happens here per
 * segment (perSegment), so cards and borders keep their exact colors;
 * otherwise the caller grades the joined result.
 */
export function buildVideoChains(
  layout: Layout,
  options: {
    frameRate: string;
    /** Applied per segment, only when perSegment. */
    colorFilter: string;
    perSegment: boolean;
    cardFrame?: { width: number; height: number };
    padFrame?: { width: number; height: number };
  }
): string[] {
  const { items, lengths, overlaps } = layout;
  const { frameRate, colorFilter, perSegment, cardFrame, padFrame } = options;
  // fps= pins each trimmed segment to the source's frame rate. Without it,
  // xfade on ffmpeg 9 drops the start of every segment after a join: the
  // second input's frames before `offset` are consumed and discarded instead
  // of being held until the transition, so each cut silently lost footage
  // (measured on 9.0.2: a 2s + 10s join came out 10.0s long, the second
  // segment starting ~2s late). With an explicit rate on both inputs the
  // join lands where the offset says (11.98s, correct frames).
  //
  // tpad= then pads every segment but the last with a few cloned frames. A
  // segment is a whole number of frames, so it can end up to a frame short
  // of the length the offsets assume; when the stream built so far runs out
  // before its join's transition finishes, ffmpeg 9 ends the join there and
  // everything after it is lost (measured: a 5s + 10s + 2s chain came out
  // 14.9s, the last segment gone). xfade discards the first input's frames
  // after the transition, so the padding never reaches the output.
  //
  // Footage joined only by plain cuts renders as one chain per run (see
  // videoRuns); only the joins between runs go through xfade.
  const runs = videoRuns(layout);
  const runLengths = runs.map((run) => {
    let length = lengths[run.last];
    for (let i = run.first; i < run.last; i++) length += lengths[i] - overlaps[i + 1];
    return length;
  });
  const filterChains: string[] = [];
  runs.forEach((run, r) => {
    const item = items[run.first];
    const pad = r < runs.length - 1 ? `,${SEGMENT_TAIL_PAD}` : "";
    const fades = videoFades(layout, run, runLengths[r]);
    if (item.kind === "card") {
      const color = item.card.background.slice(1).toUpperCase();
      filterChains.push(
        `color=c=0x${color}:s=${cardFrame!.width}x${cardFrame!.height}:r=${frameRate}:d=${runLengths[r].toFixed(3)},${CARD_VIDEO_FORMAT}${fades}${pad}[v${r}]`
      );
      return;
    }
    const { trim, select, setpts } =
      run.first === run.last
        ? { trim: `trim=start=${item.start.toFixed(3)}:end=${renderEnd(layout, run.first).toFixed(3)}`, select: null, setpts: "setpts=PTS-STARTPTS" }
        : runSelection(layout, run);
    const picked = [trim, select, setpts].filter(Boolean).join(",");
    if (!perSegment) {
      filterChains.push(`[0:v]${picked},fps=${frameRate}${fades}${pad}[v${r}]`);
      return;
    }
    // With cards or padding, color grading is applied per source segment so
    // the cards and borders keep their exact chosen color (a black-and-white
    // preset shouldn't turn a blue card grey).
    const grade = colorFilter ? `,${colorFilter}` : "";
    const border = item.pad ? `,${buildPadFilter(item.pad, padFrame!)}` : "";
    filterChains.push(
      `[0:v]${picked}${grade},fps=${frameRate},${CARD_VIDEO_FORMAT}${border}${fades}${pad}[v${r}]`
    );
  });

  if (runs.length === 1) {
    filterChains.push(`[v0]null[outv]`);
  } else {
    // Chain xfade pairwise across every join between runs instead of a
    // plain concat. xfade's offset is where the transition starts inside
    // the *combined-so-far* stream, so it has to be tracked cumulatively as
    // each pair is joined (this is the standard idiom for chaining more
    // than one xfade) -- verified against a real ffmpeg render, not just
    // the filter's documented options, since offset math like this is easy
    // to get subtly wrong. The audio side uses the same overlaps (see
    // buildAudioEditChains), both from layoutProgram.
    let videoLabel = "v0";
    let cumulativeDuration = runLengths[0];
    for (let r = 1; r < runs.length; r++) {
      const crossfade = overlaps[runs[r].first];
      const offset = (cumulativeDuration - crossfade).toFixed(3);
      const nextVideoLabel = r === runs.length - 1 ? "outv" : `vx${r}`;
      filterChains.push(
        `[${videoLabel}][v${r}]xfade=transition=fade:duration=${crossfade.toFixed(3)}:offset=${offset}[${nextVideoLabel}]`
      );
      videoLabel = nextVideoLabel;
      cumulativeDuration = cumulativeDuration + runLengths[r] - crossfade;
    }
  }
  return filterChains;
}
