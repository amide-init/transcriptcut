import type { JoinPartInfo } from "@/lib/ffmpeg/probe";

/**
 * Joining several uploads, in order, into the one original a project
 * edits (a new project can start from more than one video). Everything
 * after the join -- transcript, cuts, renders -- sees a single source, so
 * the timeline model doesn't change.
 *
 * Two ways to join:
 *  - stream copy (concat demuxer), when every part was encoded the same
 *    way (same camera/app): fast and lossless;
 *  - re-encode (concat filter) otherwise: each part is fitted into the
 *    first part's frame (scaled, letterboxed), frame rate and a common
 *    48kHz stereo track; a part with no audio gets silence.
 */

/** Video codecs mp4 holds and players handle well when stream-copied. */
const COPYABLE_VIDEO = new Set(["h264", "hevc"]);

export function canStreamCopy(parts: JoinPartInfo[]): boolean {
  const [first] = parts;
  if (!first || !COPYABLE_VIDEO.has(first.video.codec)) return false;
  if (first.audio && first.audio.codec !== "aac") return false;
  return parts.every(
    (p) =>
      p.video.codec === first.video.codec &&
      p.video.profile === first.video.profile &&
      p.video.width === first.video.width &&
      p.video.height === first.video.height &&
      p.video.fps === first.video.fps &&
      p.video.pixFmt === first.video.pixFmt &&
      (p.audio === null) === (first.audio === null) &&
      (p.audio === null ||
        (p.audio.codec === first.audio!.codec &&
          p.audio.sampleRate === first.audio!.sampleRate &&
          p.audio.channels === first.audio!.channels))
  );
}

/** The concat demuxer's list file: one quoted, escaped `file` line per input. */
export function buildConcatList(inputPaths: string[]): string {
  return inputPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'\n`).join("");
}

export function buildCopyJoinArgs(listPath: string, outputPath: string): string[] {
  return [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listPath,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    outputPath,
  ];
}

/** Even pixel sizes: libx264 with yuv420p refuses odd ones. */
function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

export function buildReencodeJoinArgs(
  inputs: { path: string; info: JoinPartInfo }[],
  outputPath: string
): string[] {
  const first = inputs[0].info.video;
  const width = even(first.width);
  const height = even(first.height);
  const fps = first.fps;

  const filters: string[] = [];
  const pairs: string[] = [];
  inputs.forEach(({ info }, i) => {
    filters.push(
      `[${i}:v:0]scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p[v${i}]`
    );
    filters.push(
      info.audio
        ? `[${i}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
        : `anullsrc=r=48000:cl=stereo,atrim=end=${info.duration.toFixed(3)}[a${i}]`
    );
    pairs.push(`[v${i}][a${i}]`);
  });
  filters.push(`${pairs.join("")}concat=n=${inputs.length}:v=1:a=1[v][a]`);

  return [
    "-y",
    ...inputs.flatMap(({ path }) => ["-i", path]),
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    outputPath,
  ];
}
