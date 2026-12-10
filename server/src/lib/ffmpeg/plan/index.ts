import { toPlaybackSpeed } from "@transcriptcut/shared/timeline/speed";
import type { PlayableRange } from "@transcriptcut/shared/types/timeline";
import type { VideoProperties } from "@transcriptcut/shared/types/video-properties";
import type { LogoPosition } from "@transcriptcut/shared/video/logo";
import { getFfmpegFilter } from "@/lib/ffmpeg/filters";
import { buildPropertiesFilter } from "@/lib/ffmpeg/properties";
import { assertValidFrame, layoutProgram, type RenderProgram } from "./layout";
import { buildAudioEditChains, tempoFilter } from "./audio";
import { buildVideoChains } from "./video";
import { buildLogoChains, buildOverlayChains, buildReframeFilter, subtitlesFilter, type RenderOverlay } from "./overlays";

/**
 * The render plan: deterministic ffmpeg argv built from validated values
 * (claude.md sections 6, 12). layout.ts decides what plays when; video.ts
 * and audio.ts build the two graphs from that; overlays.ts stacks B-roll,
 * reframing, card text, captions and the logo on top. This file only
 * composes them into the export's argv.
 */

export type { RenderProgram } from "./layout";
export type { RenderOverlay } from "./overlays";
export { buildAudioEditArgs, buildAudioOnlyRenderArgs, buildLoudnessAnalysisArgs, type AudioSource } from "./audio";
export { buildPadFilter } from "./video";

/**
 * Builds the full ffmpeg argv (as an array, never a shell string) for
 * rendering a project: cut out everything except the playable ranges
 * (the same ranges the browser preview computes via
 * lib/timeline/cuts.ts#computePlayableRanges, so what renders matches
 * what was previewed), concatenate what's left, and apply the selected
 * filter preset and, optionally, burned-in captions.
 *
 * Returns an argv array for execFile -- never build a shell command
 * string from these values (spec section 18: never interpolate
 * user/AI-provided strings into a shell command). Every timestamp is
 * validated as finite and in range before it touches the argv.
 */
export function buildRenderArgs(args: {
  inputPath: string;
  outputPath: string;
  playableRanges: PlayableRange[];
  filterId: string;
  /** Manual color-adjustment sliders, layered on top of the filter preset. */
  properties?: VideoProperties;
  /**
   * Absolute path to the captions' .ass file, if captions were requested.
   * Its own style line carries the look (lib/captions/format.ts#toAssCaptions).
   */
  captionsPath?: string;
  /**
   * Bundled caption fonts (lib/captions/fonts.ts), handed to libass for
   * captions and card text so it finds the same files the preview loads.
   */
  fontsDir?: string;
  /** Absolute path to a logo/watermark image to overlay, if one is set. */
  logoPath?: string;
  logoPosition?: LogoPosition;
  /** Percent of frame width/height, not raw pixels -- see lib/video/logo.ts. */
  logoPaddingX?: number;
  logoPaddingY?: number;
  /** 0-100, defaults to fully opaque. */
  logoOpacity?: number;
  /**
   * Source video's pixel dimensions (from ffmpeg/probe.ts#probeVideoDimensions).
   * Required whenever logoPath/logoPosition are set (caps the logo's export
   * size to the same fraction of the frame the live preview uses -- without
   * it the logo composites at its native resolution).
   */
  videoWidth?: number;
  videoHeight?: number;
  /**
   * Audio cleanup chain applied to the edited audio (from
   * audio-filters.ts#buildAudioFilterChain), or null/undefined for none.
   * Ignored when audioPath is given.
   */
  audioFilter?: string | null;
  /**
   * The program's finished audio, already rendered by
   * buildAudioOnlyRenderArgs (cuts, crossfades and cleanup applied). When
   * given, it's encoded as-is instead of being edited in this graph.
   *
   * Exports use this. Editing the audio in the same graph as the video
   * makes ffmpeg hold decoded video while the audio side catches up:
   * measured on ffmpeg 9.0.2 with a 1080p60 episode and 106 cuts, the
   * per-cut audio chains plus cleanup cost ~3.8GB of the encode's 7.2GB,
   * while the same audio on its own renders in under 100MB.
   */
  audioPath?: string;
  /** FFMETADATA file with the episode title and chapter markers to embed (see buildAudioOnlyRenderArgs). */
  metadataPath?: string;
  /**
   * Reframe to a different output size (clips: 9:16, 1:1...), cropping the
   * source to the target aspect first. cropX (0..1) picks the horizontal
   * position when the source is wider than the target. Applied before
   * captions and logo, so those are laid out on the reframed frame --
   * callers pass the output size as videoWidth/videoHeight.
   */
  reframe?: { width: number; height: number; cropX: number };
  /**
   * The source's frame rate as ffprobe reports it ("30000/1001", from
   * probe.ts#probeVideoStream). Every segment is pinned to it before the
   * xfade joins -- see the comment where it's applied.
   */
  frameRate: string;
  /**
   * The program with title cards (lib/timeline/program.ts), plus what the
   * card segments need to match the source: its frame size and the .ass
   * file with every card's text (lib/cards/ass.ts). Omit for a project
   * without cards.
   */
  program?: RenderProgram;
  cardFrame?: { width: number; height: number; textPath: string };
  /**
   * The source's frame size, needed when a scene is padded: its footage is
   * shrunk and padded back out to exactly this size, so every segment
   * still matches for xfade.
   */
  padFrame?: { width: number; height: number };
  /**
   * B-roll to composite, on the program timeline, and the source frame
   * size it's laid out on (applied before any reframe, so a clip crops
   * B-roll with the footage).
   */
  broll?: { frame: { width: number; height: number }; overlays: RenderOverlay[] };
  /**
   * Export speed (shared/src/timeline/speed.ts). Applied last, to the
   * finished frame, so captions, cards and B-roll -- all laid out on the
   * 1x program -- speed up with the footage. The rendered audio (audioPath)
   * must already be at this speed.
   */
  speed?: number;
}): string[] {
  const {
    inputPath,
    outputPath,
    playableRanges,
    filterId,
    properties,
    captionsPath,
    fontsDir,
    logoPath,
    logoPosition,
    audioFilter,
    audioPath,
    metadataPath,
    reframe,
    frameRate,
    program,
    cardFrame,
    padFrame,
    broll,
  } = args;

  const layout = layoutProgram(playableRanges, program);
  const { items, withCards } = layout;
  if (!/^\d{1,6}(\/\d{1,6})?$/.test(frameRate)) throw new Error(`Invalid frame rate: ${frameRate}`);
  if (withCards && !cardFrame) throw new Error("Title cards need the source's frame size.");
  if (cardFrame) assertValidFrame(cardFrame, "card");
  const withPads = items.some((item) => item.kind === "source" && item.pad);
  if (withPads && !padFrame) throw new Error("Scene padding needs the source's frame size.");
  if (padFrame) assertValidFrame(padFrame, "card");
  // Cards and padded scenes are graded per source segment, so a card or
  // border keeps its exact chosen color.
  const perSegment = withCards || withPads;

  const presetFilter = getFfmpegFilter(filterId);
  const propertiesFilter = properties ? buildPropertiesFilter(properties) : null;
  const colorFilter = [presetFilter, propertiesFilter].filter(Boolean).join(",");

  const filterChains = buildVideoChains(layout, { frameRate, colorFilter, perSegment, cardFrame, padFrame });

  let audioOutLabel = "[outa]";
  if (!audioPath) {
    filterChains.push(...buildAudioEditChains(layout));
    const after = [tempoFilter(args.speed), audioFilter].filter(Boolean).join(",");
    if (after) {
      filterChains.push(`[outa]${after}[cleana]`);
      audioOutLabel = "[cleana]";
    }
  }

  let videoOutLabel = "[outv]";
  if (colorFilter && !perSegment) {
    filterChains.push(`[outv]${colorFilter}[filtered]`);
    videoOutLabel = "[filtered]";
  }

  // B-roll sits above the footage (ungraded, like the cards) and below
  // card text, captions and the logo.
  const brollInputs: string[] = [];
  if (broll && broll.overlays.length > 0) {
    const built = buildOverlayChains(broll.overlays, broll.frame, videoOutLabel, 1);
    filterChains.push(...built.chains);
    brollInputs.push(...built.inputs);
    videoOutLabel = built.outLabel;
  }
  const logoInput = 1 + (broll?.overlays.length ?? 0);

  if (reframe) {
    filterChains.push(`${videoOutLabel}${buildReframeFilter(reframe)}[reframed]`);
    videoOutLabel = "[reframed]";
  }

  // Card text sits above the footage and below captions and the logo.
  if (withCards) {
    filterChains.push(`${videoOutLabel}${subtitlesFilter(cardFrame!.textPath, fontsDir)}[carded]`);
    videoOutLabel = "[carded]";
  }

  if (captionsPath) {
    filterChains.push(`${videoOutLabel}${subtitlesFilter(captionsPath, fontsDir)}[captioned]`);
    videoOutLabel = "[captioned]";
  }

  const withLogo = Boolean(logoPath && logoPosition);
  if (logoPosition && withLogo) {
    const built = buildLogoChains(
      {
        position: logoPosition,
        paddingX: args.logoPaddingX,
        paddingY: args.logoPaddingY,
        opacity: args.logoOpacity,
        videoWidth: args.videoWidth,
        videoHeight: args.videoHeight,
      },
      videoOutLabel,
      logoInput
    );
    filterChains.push(...built.chains);
    videoOutLabel = built.outLabel;
  }

  // Last: the export speed. fps= keeps the source's frame rate (dropping
  // frames) rather than playing more frames per second.
  if (tempoFilter(args.speed)) {
    filterChains.push(`${videoOutLabel}setpts=PTS/${toPlaybackSpeed(args.speed)},fps=${frameRate}[sped]`);
    videoOutLabel = "[sped]";
  }

  // The metadata file comes after the source, any B-roll and the logo, and
  // the rendered audio (if any) after that.
  const metadataInputIndex = withLogo ? logoInput + 1 : logoInput;
  if (audioPath) audioOutLabel = `${metadataPath ? metadataInputIndex + 1 : metadataInputIndex}:a`;

  return [
    "-y",
    "-i",
    inputPath,
    ...brollInputs,
    ...(withLogo ? ["-i", logoPath!] : []),
    ...(metadataPath ? ["-i", metadataPath] : []),
    ...(audioPath ? ["-i", audioPath] : []),
    "-filter_complex",
    filterChains.join(";"),
    "-map",
    videoOutLabel,
    "-map",
    audioOutLabel,
    ...(metadataPath
      ? ["-map_metadata", String(metadataInputIndex), "-map_chapters", String(metadataInputIndex)]
      : []),
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    "-movflags",
    "+faststart",
    outputPath,
  ];
}
