import type { PlayableRange } from "@transcriptcut/shared/types/timeline";
import { layoutProgram, renderEnd, type Layout, type RenderProgram } from "./layout";

/** afade= filters for item i's edges, appended to its audio chain. */
function audioFades(layout: Layout, i: number): string {
  const parts: string[] = [];
  const fadeIn = layout.fadeIns[i];
  const fadeOut = layout.fadeOuts[i];
  if (fadeIn) parts.push(`afade=t=in:st=0:d=${fadeIn.audioSeconds.toFixed(3)}`);
  if (fadeOut) {
    const start = layout.lengths[i] - fadeOut.audioSeconds;
    parts.push(`afade=t=out:st=${start.toFixed(3)}:d=${fadeOut.audioSeconds.toFixed(3)}`);
  }
  return parts.map((p) => `,${p}`).join("");
}

/**
 * Cards join the source through xfade/acrossfade, which need identical
 * frame size, rate, pixel format and timebase (video) and sample format,
 * rate and layout (audio) on both sides. A generated color source never
 * matches a decoded file on its own, so when cards are present every
 * segment is normalized to these. Without cards the graph is left exactly
 * as it always was.
 */
export const CARD_AUDIO_FORMAT = "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo";

/**
 * atrim + acrossfade chains ending in [outa]: the edited program's audio,
 * before any cleanup. Cards contribute silence for their render length.
 * Join overlaps come from the layout, which also clamps each one to at most
 * half of either neighbour, so a short sliver between two nearby cuts
 * can't be eaten by a transition.
 */
export function buildAudioEditChains(layout: Layout): string[] {
  const { items, lengths, overlaps } = layout;
  const normalize = layout.withCards ? `,${CARD_AUDIO_FORMAT}` : "";
  const chains = items.map((item, i) =>
    item.kind === "source"
      ? `[0:a]atrim=start=${item.start.toFixed(3)}:end=${renderEnd(layout, i).toFixed(3)},asetpts=PTS-STARTPTS${normalize}${audioFades(layout, i)}[a${i}]`
      : `anullsrc=r=48000:cl=stereo,atrim=duration=${lengths[i].toFixed(3)}${normalize}${audioFades(layout, i)}[a${i}]`
  );
  if (items.length === 1) {
    chains.push("[a0]anull[outa]");
    return chains;
  }
  let label = "a0";
  for (let i = 1; i < items.length; i++) {
    const next = i === items.length - 1 ? "outa" : `ax${i}`;
    chains.push(`[${label}][a${i}]acrossfade=d=${overlaps[i].toFixed(3)}[${next}]`);
    label = next;
  }
  return chains;
}

/**
 * ffmpeg argv for loudnorm's first (measure-only) pass over the edited
 * program's audio, with the same cuts/crossfades and pre-loudness cleanup
 * the export will apply -- so the second pass targets exactly what ships.
 * Writes no file; the measurement is printed to stderr as JSON.
 */
export function buildLoudnessAnalysisArgs(args: {
  inputPath: string;
  playableRanges: PlayableRange[];
  /** With cards or transitions: the program, so the measured audio is what ships. */
  program?: RenderProgram;
  /** From audio-filters.ts#buildLoudnessAnalysisChain. */
  analysisChain: string;
}): string[] {
  const layout = layoutProgram(args.playableRanges, args.program);
  const chains = [...buildAudioEditChains(layout), `[outa]${args.analysisChain}[analysis]`];
  return ["-i", args.inputPath, "-filter_complex", chains.join(";"), "-map", "[analysis]", "-f", "null", "-"];
}

/** Encoder settings per audio-only output container. */
const AUDIO_ONLY_CODEC_ARGS: Record<"m4a" | "mp3" | "wav" | "pcm", string[]> = {
  m4a: ["-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart"],
  // 44.1kHz is the podcast-host norm, and at lower source rates (e.g. 22.05kHz)
  // MP3 can't reach 192k -- measured: a 22.05kHz source came out at 160k.
  // ID3v2.3 is what podcast apps and hosts read most reliably (v2.4 support is patchy).
  mp3: ["-c:a", "libmp3lame", "-b:a", "192k", "-ar", "44100", "-id3v2_version", "3"],
  wav: ["-c:a", "pcm_s16le"],
  // A video export's audio, before the encode muxes it in (buildRenderArgs,
  // audioPath): float, so nothing clips or rounds before the final AAC, and
  // Matroska, since WAV stops at 4GB (about 3 hours of float stereo).
  pcm: ["-c:a", "pcm_f32le", "-f", "matroska"],
};

/**
 * ffmpeg argv for an audio-only render of the edited program, with the same
 * cuts/crossfades as the video export and an optional cleanup chain. Used
 * for MP3/WAV podcast exports and the before/after audio preview (m4a).
 *
 * metadataPath, when given, is an FFMETADATA file (lib/publishing/chapters.ts
 * #toFfmetadata) whose title and chapter markers are copied into the output.
 * Ignored for WAV, which has no chapter support.
 */
export function buildAudioOnlyRenderArgs(args: {
  inputPath: string;
  outputPath: string;
  playableRanges: PlayableRange[];
  /** With cards or transitions: the program, so cards become silence and chapters stay in sync. */
  program?: RenderProgram;
  audioFilter?: string | null;
  format?: "m4a" | "mp3" | "wav" | "pcm";
  metadataPath?: string;
}): string[] {
  const layout = layoutProgram(args.playableRanges, args.program);
  const format = args.format ?? "m4a";
  const chains = buildAudioEditChains(layout);
  let label = "[outa]";
  if (args.audioFilter) {
    chains.push(`[outa]${args.audioFilter}[cleana]`);
    label = "[cleana]";
  }
  const metadataPath = format === "wav" || format === "pcm" ? undefined : args.metadataPath;
  return [
    "-y",
    "-i",
    args.inputPath,
    ...(metadataPath ? ["-i", metadataPath] : []),
    "-filter_complex",
    chains.join(";"),
    "-map",
    label,
    ...(metadataPath ? ["-map_metadata", "1", "-map_chapters", "1"] : []),
    ...AUDIO_ONLY_CODEC_ARGS[format],
    args.outputPath,
  ];
}
