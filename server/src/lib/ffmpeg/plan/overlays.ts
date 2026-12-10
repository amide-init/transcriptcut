import { OVERLAY_CORNERS, type OverlayCorner, type OverlayMode } from "@transcriptcut/shared/types/edit-operation";
import {
  LOGO_MAX_HEIGHT_FRACTION,
  LOGO_MAX_WIDTH_FRACTION,
  LOGO_PADDING_MAX_PERCENT,
  LOGO_PADDING_MIN_PERCENT,
  logoPositionToOverlayXY,
  type LogoPosition,
} from "@transcriptcut/shared/video/logo";
import { even } from "./video";

/**
 * Everything composited over the joined program, in the order the render
 * stacks it: B-roll, reframe (clips), then card text, captions and the logo.
 */

/** Percent of frame width/height, not raw pixels -- see lib/video/logo.ts. */
function clampPaddingPercent(v: number): number {
  return Math.min(LOGO_PADDING_MAX_PERCENT, Math.max(LOGO_PADDING_MIN_PERCENT, v));
}

function clampOpacity(v: number): number {
  return Math.min(100, Math.max(0, Math.round(v)));
}

/**
 * Escapes a file path for use as the subtitles filter's filename option.
 * The filtergraph parser uses ':' as an option separator and '\' as its
 * own escape character, so a Windows-style absolute path (drive-letter
 * colon, backslash separators) would otherwise break the filter string.
 * Converting backslashes to '/' first is safe -- ffmpeg accepts forward
 * slashes on Windows too -- then any remaining ':' (the drive letter) is
 * escaped for the parser.
 */
function escapeSubtitlesPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/:/g, "\\:");
}

/** One piece of B-roll to composite: a media file shown from `start` to `end` of the program. */
export type RenderOverlay = {
  /** Absolute path, already resolved inside DATA_DIR. */
  path: string;
  image: boolean;
  start: number;
  end: number;
  /** Seconds into a video to start from. */
  offset: number;
  mode: OverlayMode;
  corner: OverlayCorner;
};

/** Picture-in-picture width and inset, as fractions of the frame. */
const PIP_WIDTH_FRACTION = 0.32;
const PIP_INSET_FRACTION = 0.04;

function assertValidOverlay(o: RenderOverlay): void {
  if (!o.path) throw new Error("B-roll has no file.");
  if (![o.start, o.end, o.offset].every(Number.isFinite) || o.start < 0 || o.end <= o.start || o.offset < 0) {
    throw new Error("Invalid B-roll timing.");
  }
  if (o.mode !== "full" && o.mode !== "pip") throw new Error("Invalid B-roll mode.");
  if (!(OVERLAY_CORNERS as readonly string[]).includes(o.corner)) throw new Error("Invalid B-roll corner.");
}

/**
 * Input args and filter chains that composite B-roll onto `inputLabel`.
 * Each file is an extra input (index firstInput + i): an image is looped
 * for its slot, a video is trimmed from its offset and holds its last
 * frame if it runs short. Each is scaled for its mode, shifted to its
 * program start, and overlaid only between its start and end. Every value
 * is a validated number or a fixed keyword; file paths only ever appear as
 * -i arguments, never inside the filtergraph.
 */
export function buildOverlayChains(
  overlays: RenderOverlay[],
  frame: { width: number; height: number },
  inputLabel: string,
  firstInput: number
): { inputs: string[]; chains: string[]; outLabel: string } {
  const { width, height } = frame;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid B-roll frame size: ${width}x${height}`);
  }
  const pipWidth = even(width * PIP_WIDTH_FRACTION);
  const inset = even(Math.min(width, height) * PIP_INSET_FRACTION);

  const inputs: string[] = [];
  const chains: string[] = [];
  let label = inputLabel;
  overlays.forEach((o, i) => {
    assertValidOverlay(o);
    const length = o.end - o.start;
    const input = firstInput + i;
    inputs.push(...(o.image ? ["-loop", "1", "-t", (length + 0.5).toFixed(3)] : []), "-i", o.path);

    const scale =
      o.mode === "full"
        ? `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`
        : `scale=${pipWidth}:-2,setsar=1`;
    const source = o.image
      ? `[${input}:v]${scale}`
      : `[${input}:v]trim=start=${o.offset.toFixed(3)}:duration=${length.toFixed(3)},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${length.toFixed(3)},${scale}`;
    chains.push(`${source},setpts=PTS-STARTPTS+${o.start.toFixed(3)}/TB[broll${i}]`);

    const x = o.mode === "full" ? "0" : o.corner.endsWith("left") ? String(inset) : `main_w-overlay_w-${inset}`;
    const y = o.mode === "full" ? "0" : o.corner.startsWith("top") ? String(inset) : `main_h-overlay_h-${inset}`;
    const next = `[brolled${i}]`;
    chains.push(
      `${label}[broll${i}]overlay=x=${x}:y=${y}:enable='between(t,${o.start.toFixed(3)},${o.end.toFixed(3)})':eof_action=pass${next}`
    );
    label = next;
  });
  return { inputs, chains, outLabel: label };
}

/**
 * Crop to the target aspect ratio (full height, sliding horizontally by
 * cropX, when the source is wider; full width, centered vertically, when it
 * is taller), then scale to the exact output size. Every value is a
 * validated number, and the expression quoting keeps its commas inside the
 * filter option.
 */
export function buildReframeFilter({ width, height, cropX }: { width: number; height: number; cropX: number }): string {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > 4096 || height > 4096) {
    throw new Error(`Invalid reframe size: ${width}x${height}`);
  }
  if (!Number.isFinite(cropX)) throw new Error("Invalid crop position.");
  const ratio = (width / height).toFixed(6);
  const x = Math.min(1, Math.max(0, cropX)).toFixed(4);
  const even = (expr: string) => `trunc((${expr})/2)*2`;
  return (
    `crop=w='${even(`if(gt(iw/ih,${ratio}),ih*${ratio},iw)`)}'` +
    `:h='${even(`if(gt(iw/ih,${ratio}),ih,iw/${ratio})`)}'` +
    `:x='(iw-ow)*${x}':y='(ih-oh)/2',scale=${width}:${height},setsar=1`
  );
}

/** A libass subtitles filter for an .ass file, finding fonts in fontsDir (lib/captions/fonts.ts). */
export function subtitlesFilter(assPath: string, fontsDir?: string): string {
  const fontsOption = fontsDir ? `:fontsdir='${escapeSubtitlesPath(fontsDir)}'` : "";
  return `subtitles=filename='${escapeSubtitlesPath(assPath)}'${fontsOption}`;
}

/**
 * The logo/watermark: input `logoInput` scaled and faded, then overlaid on
 * `inputLabel`. Overlaid last, on top of everything else.
 */
export function buildLogoChains(
  logo: {
    position: LogoPosition;
    paddingX?: number;
    paddingY?: number;
    opacity?: number;
    videoWidth?: number;
    videoHeight?: number;
  },
  inputLabel: string,
  logoInput: number
): { chains: string[]; outLabel: string } {
  const { videoWidth, videoHeight } = logo;
  const chains: string[] = [];
  if (!videoWidth || !videoHeight) {
    throw new Error("Logo overlay requested but the source video's dimensions are unknown.");
  }
  const { x, y } = logoPositionToOverlayXY(
    logo.position,
    clampPaddingPercent(logo.paddingX ?? 0),
    clampPaddingPercent(logo.paddingY ?? 0)
  );
  // overlay= has no opacity option of its own -- premultiply the logo
  // input's alpha channel first so a partial-opacity watermark blends
  // instead of fully replacing the pixels underneath it.
  const opacityFraction = (clampOpacity(logo.opacity ?? 100) / 100).toFixed(3);
  // Cap the logo to the same fraction of the frame the live preview uses
  // (shared/src/video/logo.ts#logoFrameFraction), preserving aspect ratio and never upscaling past the
  // source image's native size -- "min(1, ...)" is what prevents the
  // upscale. Without this, the logo is composited at its native pixel
  // resolution, which for a typical high-res watermark looks far bigger
  // than the preview. Rounded to even pixels ("trunc(.../2)*2") since odd
  // overlay dimensions can misalign chroma subsampling on the base video.
  const maxLogoWidth = Math.round(videoWidth * LOGO_MAX_WIDTH_FRACTION);
  const maxLogoHeight = Math.round(videoHeight * LOGO_MAX_HEIGHT_FRACTION);
  const scaleFactor = `min(1,min(${maxLogoWidth}/iw,${maxLogoHeight}/ih))`;
  chains.push(
    `[${logoInput}:v]format=rgba,scale=w='trunc(iw*${scaleFactor}/2)*2':h='trunc(ih*${scaleFactor}/2)*2',colorchannelmixer=aa=${opacityFraction}[logosrc]`
  );
  // Last in the stack: a watermark stays visible even if a caption sits in the same corner.
  chains.push(`${inputLabel}[logosrc]overlay=x=${x}:y=${y}[logoed]`);
  return { chains, outLabel: "[logoed]" };
}
