import type { PlayableRange } from "@transcriptcut/shared/types/timeline";
import { isPlaybackSpeed, toPlaybackSpeed } from "@transcriptcut/shared/timeline/speed";
import { layoutProgram, renderEnd, videoRuns, type Layout, type RenderProgram } from "./layout";

/**
 * atempo for an export speed (shared/src/timeline/speed.ts), or null at 1x.
 * Pitch is kept. It goes before the cleanup chain, so the limiter stays the
 * last thing to touch the samples.
 */
export function tempoFilter(speed = 1): string | null {
  if (!isPlaybackSpeed(speed)) throw new Error(`Invalid speed: ${speed}`);
  const s = toPlaybackSpeed(speed);
  return s === 1 ? null : `atempo=${s}`;
}

/** The filters after [outa], joined, or null for none. */
function afterEdit(speed: number | undefined, ...filters: (string | null | undefined)[]): string | null {
  const all = [tempoFilter(speed), ...filters].filter(Boolean);
  return all.length > 0 ? all.join(",") : null;
}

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
 * The edited program's audio, before any cleanup, ending in [outa]. Cards
 * contribute silence for their render length.
 *
 * Footage joined only by plain cuts (layout.ts#videoRuns, the same runs
 * the video uses) is spliced with one concat per run, each join declicked
 * by a fade out and a fade in of half its overlap. Each item stops that
 * overlap early (as runSelection does on video), so the run comes out
 * exactly as long as the crossfades used to make it. Runs -- cards,
 * transitions, fades -- are still joined by acrossfade with the layout's
 * overlaps, which it clamps to half of either neighbour.
 *
 * Why not acrossfade at every cut: a chain of n acrossfades costs about n^2
 * -- measured on ffmpeg 9.0.2 over 300s of 48kHz audio, 60 joins took 6.5s
 * and 120 took 34s, so a 45-minute episode with 177 stretches spent ~13
 * minutes per audio pass. concat with fades is close to linear (120: 8.9s).
 */
export function buildAudioEditChains(layout: Layout): string[] {
  const { items, lengths, overlaps } = layout;
  const normalize = layout.withCards ? `,${CARD_AUDIO_FORMAT}` : "";
  const chains: string[] = [];
  const runLabels: string[] = [];

  for (const run of videoRuns(layout)) {
    const itemLabels: string[] = [];
    for (let i = run.first; i <= run.last; i++) {
      const item = items[i];
      if (item.kind !== "source") {
        chains.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${lengths[i].toFixed(3)}${normalize}${audioFades(layout, i)}[a${i}]`);
        itemLabels.push(`a${i}`);
        continue;
      }
      // Inside a run, the next join's overlap is spliced, not crossfaded:
      // stop that much early so the program keeps its length.
      const spliceOut = i < run.last ? overlaps[i + 1] : 0;
      const end = renderEnd(layout, i) - spliceOut;
      const length = end - item.start;
      const declick: string[] = [];
      const fadeIn = i > run.first ? overlaps[i] / 2 : 0;
      const fadeOut = spliceOut / 2;
      if (fadeIn >= 0.001) declick.push(`,afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
      if (fadeOut >= 0.001) declick.push(`,afade=t=out:st=${(length - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
      chains.push(
        `[0:a]atrim=start=${item.start.toFixed(3)}:end=${end.toFixed(3)},asetpts=PTS-STARTPTS${normalize}${declick.join("")}${audioFades(layout, i)}[a${i}]`
      );
      itemLabels.push(`a${i}`);
    }
    if (itemLabels.length === 1) {
      runLabels.push(itemLabels[0]);
    } else {
      const label = `ar${run.first}`;
      chains.push(`${itemLabels.map((l) => `[${l}]`).join("")}concat=n=${itemLabels.length}:v=0:a=1[${label}]`);
      runLabels.push(label);
    }
  }

  if (runLabels.length === 1) {
    chains.push(`[${runLabels[0]}]anull[outa]`);
    return chains;
  }
  const runs = videoRuns(layout);
  let label = runLabels[0];
  for (let r = 1; r < runLabels.length; r++) {
    const next = r === runLabels.length - 1 ? "outa" : `ax${r}`;
    chains.push(`[${label}][${runLabels[r]}]acrossfade=d=${overlaps[runs[r].first].toFixed(3)}[${next}]`);
    label = next;
  }
  return chains;
}

/**
 * Where an audio pass gets the edited program from: cut out of the source
 * in the graph, or read from a file an earlier pass already cut
 * (buildAudioEditArgs) -- cutting once is what keeps a many-cut episode's
 * loudness passes quick. Either way the graph ends in [outa].
 */
export type AudioSource =
  | { inputPath: string; playableRanges: PlayableRange[]; program?: RenderProgram; editedAudioPath?: undefined }
  | { editedAudioPath: string };

function audioSourceGraph(source: AudioSource): { inputs: string[]; chains: string[] } {
  if (source.editedAudioPath !== undefined) {
    return { inputs: ["-i", source.editedAudioPath], chains: ["[0:a]anull[outa]"] };
  }
  return {
    inputs: ["-i", source.inputPath],
    chains: buildAudioEditChains(layoutProgram(source.playableRanges, source.program)),
  };
}

/**
 * ffmpeg argv for the edit pass: the program's audio cut out of the source
 * once, with no cleanup and no speed change, as float PCM in Matroska (no
 * rounding, and no 4GB WAV limit). Every later audio pass reads this file.
 */
export function buildAudioEditArgs(args: {
  inputPath: string;
  outputPath: string;
  playableRanges: PlayableRange[];
  program?: RenderProgram;
}): string[] {
  const chains = buildAudioEditChains(layoutProgram(args.playableRanges, args.program));
  return ["-y", "-i", args.inputPath, "-filter_complex", chains.join(";"), "-map", "[outa]", ...AUDIO_ONLY_CODEC_ARGS.pcm, args.outputPath];
}

/**
 * ffmpeg argv for a measure-only loudness pass over the edited program's
 * audio (cut here, or read from an edit pass's file), with the speed and
 * pre-loudness cleanup the export will apply -- so the gain targets
 * exactly what ships.
 * Writes no file; the measurement is printed to stderr as JSON.
 */
export function buildLoudnessAnalysisArgs(
  args: AudioSource & {
    /** From audio-filters.ts#buildLoudnessAnalysisChain. */
    analysisChain: string;
    /** Export speed, so the measured audio is what ships. */
    speed?: number;
  }
): string[] {
  const { inputs, chains } = audioSourceGraph(args);
  chains.push(`[outa]${afterEdit(args.speed, args.analysisChain)}[analysis]`);
  return [...inputs, "-filter_complex", chains.join(";"), "-map", "[analysis]", "-f", "null", "-"];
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
export function buildAudioOnlyRenderArgs(
  args: AudioSource & {
    outputPath: string;
    audioFilter?: string | null;
    format?: "m4a" | "mp3" | "wav" | "pcm";
    metadataPath?: string;
    /** Export speed (shared/src/timeline/speed.ts); 1 or omitted for normal speed. */
    speed?: number;
  }
): string[] {
  const format = args.format ?? "m4a";
  const { inputs, chains } = audioSourceGraph(args);
  let label = "[outa]";
  const after = afterEdit(args.speed, args.audioFilter);
  if (after) {
    chains.push(`[outa]${after}[cleana]`);
    label = "[cleana]";
  }
  const metadataPath = format === "wav" || format === "pcm" ? undefined : args.metadataPath;
  return [
    "-y",
    ...inputs,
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
