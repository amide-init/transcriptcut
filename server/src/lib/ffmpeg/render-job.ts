import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/db/client";
import { resolveInDataDir, statAsset } from "@/lib/storage/local";
import { computePlayableRanges } from "@transcriptcut/shared/timeline/cuts";
import { buildAudioOnlyRenderArgs, buildLoudnessAnalysisArgs, buildRenderArgs } from "@/lib/ffmpeg/plan";
import { resolveProgramChapters, toFfmetadata } from "@/lib/publishing/chapters";
import { clipAsCuts } from "@/lib/clips/clips";
import { captionStyleSchema } from "@/lib/validation/caption-style";
import { CLIP_ASPECTS, CLIP_OUTPUT_SIZE, type ClipAspect } from "@transcriptcut/shared/types/clips";
import { getEditedDuration } from "@transcriptcut/shared/timeline/cuts";
import { exportFormatSchema } from "@/lib/validation/publishing";
import type { Chapter, ExportFormat } from "@transcriptcut/shared/types/publishing";
import {
  buildAudioFilterChain,
  buildLoudnessAnalysisChain,
  clampGainDb,
  gainToTarget,
  loudnessTargetLufs,
  parseMeasuredLoudness,
} from "@/lib/ffmpeg/audio-filters";
import { parseStoredAudioSettings } from "@/lib/validation/audio-settings";
import { runFfmpeg, runFfmpegCapturingStderr } from "@/lib/ffmpeg/run";
import type { RenderOverlay, RenderProgram } from "@/lib/ffmpeg/plan";
import { probeVideoStream } from "@/lib/ffmpeg/probe";
import {
  buildProgram,
  cardStartTimes,
  cardsDuration,
  editedRangeToProgram,
  isPlainProgram,
  placeOverlays,
  type CardSlot,
} from "@transcriptcut/shared/timeline/program";
import { toCardsAss } from "@/lib/cards/ass";
import type { CaptionCue } from "@transcriptcut/shared/captions/generate";
import { generateCaptions, splitCuesForShorts } from "@transcriptcut/shared/captions/generate";
import { toAssCaptions } from "@/lib/captions/format";
import { CAPTION_FONTS_DIR } from "@/lib/captions/fonts";
import { DEFAULT_CAPTION_STYLE, type CaptionStyle } from "@transcriptcut/shared/captions/style";
import { DEFAULT_VIDEO_PROPERTIES } from "@transcriptcut/shared/types/video-properties";
import { toLogoPosition } from "@transcriptcut/shared/video/logo";
import type { CutOperation, EditOperation } from "@transcriptcut/shared/types/edit-operation";
import type { Transcript } from "@transcriptcut/shared/types/transcript";
import type { PlayableRange } from "@transcriptcut/shared/types/timeline";
import type { AudioSettings } from "@transcriptcut/shared/types/audio-settings";

/** Close enough to the loudness target to stop correcting (in LU). */
const LOUDNESS_TOLERANCE_LU = 0.3;
const MAX_LOUDNESS_CORRECTIONS = 3;
/**
 * How far correction steps may push past the first (unlimited) gain
 * estimate. Past this the limiter is squashing so hard that, after AAC
 * encoding, peaks overshoot the ceiling -- measured: +8.5dB of extra gain on
 * a very quiet, noisy source clipped at +0.7 dBTP. Missing the loudness
 * target by a little is far better than clipping.
 */
const MAX_CORRECTION_ABOVE_ESTIMATE_DB = 6;

/**
 * Finds the gain that puts the edited, cleaned-up audio on its loudness
 * target. Measures the audio, applies target-minus-measured through the
 * real gain + limiter chain, then corrects with secant steps: once the
 * limiter is working hard, each extra dB of gain buys less than a dB of
 * loudness, so the step uses the gain-to-loudness slope observed between
 * the last two passes instead of assuming 1:1 (plain top-ups measured
 * -14.5 LUFS after three passes on a -14 target; secant steps converge).
 * Each pass decodes audio only, so it's quick next to the video encode.
 *
 * Undefined when no target is set, or when measuring fails or finds only
 * silence -- the render then uses single-pass loudnorm, which still lands
 * close.
 */
export async function resolveLoudnessGain(
  inputPath: string,
  playableRanges: PlayableRange[],
  audioSettings: AudioSettings,
  jobId: string,
  program?: RenderProgram
): Promise<number | undefined> {
  const target = loudnessTargetLufs(audioSettings);
  if (target === null) return undefined;

  const measure = async (gainDb?: number) => {
    const analysisChain = buildLoudnessAnalysisChain(audioSettings, gainDb)!;
    const stderr = await runFfmpegCapturingStderr(
      buildLoudnessAnalysisArgs({ inputPath, playableRanges, program, analysisChain })
    );
    return parseMeasuredLoudness(stderr);
  };

  try {
    const initial = await measure();
    if (initial === null) {
      logger.warn(`Render ${jobId}: no usable loudness measurement; using single-pass loudnorm.`);
      return undefined;
    }
    // Each point is (gain applied, loudness measured). At gain 0 the limiter
    // barely engages, so the unprocessed measurement serves as the first.
    let previous = { gain: 0, lufs: initial };
    const estimate = gainToTarget(target, initial);
    const ceiling = estimate + MAX_CORRECTION_ABOVE_ESTIMATE_DB;
    let gain = estimate;
    for (let i = 0; i < MAX_LOUDNESS_CORRECTIONS; i++) {
      const lufs = await measure(gain);
      if (lufs === null || Math.abs(target - lufs) <= LOUDNESS_TOLERANCE_LU) break;
      const observedSlope = (lufs - previous.lufs) / (gain - previous.gain);
      // Clamp: noise in a short measurement must not send the next step wild.
      const slope = Number.isFinite(observedSlope) ? Math.min(1, Math.max(0.25, observedSlope)) : 1;
      previous = { gain, lufs };
      gain = Math.min(ceiling, clampGainDb(gain + (target - lufs) / slope));
    }
    return gain;
  } catch (err) {
    logger.warn(`Render ${jobId}: loudness measurement failed; using single-pass loudnorm.`, err);
    return undefined;
  }
}

/**
 * Shorts captions sit higher than normal (clear of the app's bottom UI),
 * with side margins and a heavier outline -- measured on a 9:16 render, the
 * default 2px outline was too thin to read over busy footage at phone size.
 */
const SHORTS_CAPTION_MARGINS = { marginVPercent: 18, marginHPercent: 7, outline: 5 };

/**
 * The project's caption look (font, colors, background), scaled up for
 * phone screens, with word highlight on -- the Shorts/Reels style.
 */
function shortsCaptionStyle(captionStyleJson: string | null): CaptionStyle {
  const parsed = captionStyleJson ? captionStyleSchema.safeParse(JSON.parse(captionStyleJson)) : null;
  const base = parsed?.success ? parsed.data : DEFAULT_CAPTION_STYLE;
  return { ...base, fontSize: 5.5, position: "bottom", wordHighlight: true };
}

function toClipAspect(value: string): ClipAspect {
  return (CLIP_ASPECTS as readonly string[]).includes(value) ? (value as ClipAspect) : "9:16";
}

/** Caption cues moved from edited time onto the program timeline, around any title cards. */
function cuesToProgramTime(cues: CaptionCue[], slots: CardSlot[]): CaptionCue[] {
  if (slots.length === 0) return cues;
  return cues.map((cue) => ({
    ...cue,
    ...editedRangeToProgram(cue.start, cue.end, slots),
    words: cue.words.map((w) => ({ ...w, ...editedRangeToProgram(w.start, w.end, slots) })),
  }));
}

export const EXPORT_MIME_TYPES: Record<ExportFormat, string> = {
  mp4: "video/mp4",
  mp3: "audio/mpeg",
  wav: "audio/wav",
};

/**
 * Runs one render job to completion and updates its RenderJob row along the
 * way (queued -> processing -> completed/failed). Called fire-and-forget
 * from the render API route -- never awaited by the request handler, per
 * spec section 14: never block the API request on FFmpeg.
 */
export async function runRenderJob(
  jobId: string,
  options: { burnInCaptions?: boolean; captionStyle?: CaptionStyle } = {}
): Promise<void> {
  // The video export's audio, rendered first in its own pass; removed when done.
  let audioPath: string | undefined;
  try {
    await prisma.renderJob.update({ where: { id: jobId }, data: { status: "processing" } });

    const job = await prisma.renderJob.findUniqueOrThrow({ where: { id: jobId }, include: { clip: true } });
    if (job.clipId && !job.clip) throw new Error("This clip no longer exists.");
    const clip = job.clip;
    const project = await prisma.project.findUnique({
      where: { id: job.projectId },
      include: { assets: true, editOperations: true, transcript: true, publishingMeta: true },
    });
    if (!project) throw new Error("Project not found.");
    const parsedFormat = exportFormatSchema.safeParse(job.format);
    const format: ExportFormat = parsedFormat.success ? parsedFormat.data : "mp4";
    // Clips are always video.
    const isVideo = format === "mp4" || clip !== null;
    if (project.duration === null) throw new Error("Video duration isn't known yet -- open the project once first.");

    const originalAsset = project.assets.find((a) => a.kind === "original");
    if (!originalAsset) throw new Error("No source video for this project.");
    const logoAsset = project.assets.find((a) => a.kind === "logo");

    // A clip is rendered as the project with everything outside it cut too,
    // so the project's own edits still apply inside the clip.
    const operations = project.editOperations.map((op) => JSON.parse(op.dataJson) as EditOperation);
    const cuts = [
      ...operations.filter((op): op is CutOperation => op.type === "cut"),
      ...(clip ? clipAsCuts(clip, project.duration) : []),
    ];
    const playableRanges = computePlayableRanges(project.duration, cuts);
    // Title cards and transitions play in full exports only: a clip is a standalone excerpt.
    const built = clip ? null : buildProgram(operations, playableRanges, project.duration);
    const cardSlots = built?.slots ?? [];
    const program: RenderProgram | undefined =
      built && !isPlainProgram(built)
        ? { items: built.items, joins: built.joins, fadeIn: built.fadeIn, fadeOut: built.fadeOut }
        : undefined;

    const inputPath = resolveInDataDir(originalAsset.filePath);
    const outputRelativePath = path.posix.join(
      "projects",
      project.id,
      "render",
      clip ? `clip-${jobId}.mp4` : `${jobId}.${format}`
    );
    const outputPath = resolveInDataDir(outputRelativePath);
    await mkdir(path.dirname(outputPath), { recursive: true });

    let subtitlesPath: string | undefined;
    // Captions are burned in from a generated .ass file laid out for the output frame (format.ts#toAssCaptions).
    // Captions, logo and color are video-only; an MP3/WAV export skips them.
    const burnInCaptions = clip ? clip.captions : isVideo && options.burnInCaptions;
    const useLogo = isVideo && Boolean(logoAsset);
    const clipAspect = clip ? toClipAspect(clip.aspect) : null;
    const clipFrame = clipAspect ? CLIP_OUTPUT_SIZE[clipAspect] : null;
    // Clips always use word-highlight Shorts captions, laid out for the clip's own frame.
    const captionStyle = clip ? shortsCaptionStyle(project.captionStyleJson) : options.captionStyle;

    // Every video render needs the source's frame rate (see ffmpeg/plan.ts).
    // The same probe gives its size, which sizes the logo overlay and the
    // captions' script resolution. A clip's output size is known up front,
    // so it's used instead.
    const sourceStream = isVideo ? await probeVideoStream(inputPath) : undefined;
    const videoDimensions = clipFrame ?? sourceStream;

    // Title cards are generated at the source's own size so they join it seamlessly.
    let cardFrame: { width: number; height: number; textPath: string } | undefined;
    // B-roll plays in clips too (it's part of the edit inside the clip's range).
    const placedOverlays = built?.overlays ?? placeOverlays(operations, playableRanges, []);
    const brollOverlays: RenderOverlay[] = placedOverlays.flatMap(({ overlay, start, end }) => {
      const asset = project.assets.find((a) => a.id === overlay.assetId && a.kind === "media");
      if (!asset) return [];
      return [
        {
          path: resolveInDataDir(asset.filePath),
          image: asset.mimeType.startsWith("image/"),
          start,
          end,
          offset: overlay.offset ?? 0,
          mode: overlay.mode,
          corner: overlay.corner ?? "bottom-right",
        },
      ];
    });

    if (program && cardSlots.length > 0 && sourceStream) {
      const textPath = resolveInDataDir(path.posix.join("projects", project.id, "render", `${jobId}.cards.ass`));
      await writeFile(textPath, toCardsAss(cardStartTimes(program.items), sourceStream), "utf-8");
      cardFrame = { width: sourceStream.width, height: sourceStream.height, textPath };
    }

    const hasPads = program?.items.some((item) => item.kind === "source" && item.pad) ?? false;
    const padFrame = hasPads && sourceStream ? { width: sourceStream.width, height: sourceStream.height } : undefined;

    if (burnInCaptions) {
      if (!project.transcript) throw new Error("Captions were requested but this project has no transcript.");
      const transcript: Transcript = {
        id: project.transcript.id,
        segments: JSON.parse(project.transcript.segmentsJson),
      };
      const sentenceCues = cuesToProgramTime(generateCaptions(transcript, cuts, project.duration), cardSlots);
      const cues = clip ? splitCuesForShorts(sentenceCues) : sentenceCues;
      if (!videoDimensions) throw new Error("Captions were requested but the video's size is unknown.");
      subtitlesPath = resolveInDataDir(path.posix.join("projects", project.id, "render", `${jobId}.ass`));
      const contents = toAssCaptions(
        cues,
        captionStyle ?? DEFAULT_CAPTION_STYLE,
        clipFrame
          ? { ...clipFrame, ...SHORTS_CAPTION_MARGINS }
          : { width: videoDimensions.width, height: videoDimensions.height }
      );
      await writeFile(subtitlesPath, contents, "utf-8");
    }

    const audioSettings = parseStoredAudioSettings(project.audioSettingsJson);
    const audioFilter = buildAudioFilterChain(
      audioSettings,
      await resolveLoudnessGain(inputPath, playableRanges, audioSettings, jobId, program)
    );

    // Episode title + chapter markers, embedded so podcast apps and players
    // show them. Chapters are stored in source time and placed on the edited
    // timeline here, so they follow whatever cuts were made after generation.
    const chapters: Chapter[] = project.publishingMeta?.chaptersJson
      ? JSON.parse(project.publishingMeta.chaptersJson)
      : [];
    // Clips are standalone excerpts: the episode's chapters and title don't apply.
    let metadataPath: string | undefined;
    if (!clip) {
      metadataPath = resolveInDataDir(path.posix.join("projects", project.id, "render", `${jobId}.ffmeta`));
      await writeFile(
        metadataPath,
        toFfmetadata(
          resolveProgramChapters(chapters, playableRanges, cardSlots),
          getEditedDuration(playableRanges) + cardsDuration(cardSlots),
          project.name
        ),
        "utf-8"
      );
    }

    // A video export renders its audio first, in a separate audio-only pass,
    // and the encode only muxes it in -- keeping the per-cut audio chains
    // and cleanup out of the video graph (see plan.ts#buildRenderArgs,
    // audioPath). Float PCM, so the only lossy step is still the final AAC.
    if (isVideo) {
      audioPath = resolveInDataDir(path.posix.join("projects", project.id, "render", `${jobId}.audio.mka`));
      await runFfmpeg(
        buildAudioOnlyRenderArgs({ inputPath, outputPath: audioPath, playableRanges, program, audioFilter, format: "pcm" })
      );
    }

    const args = isVideo
      ? buildRenderArgs({
          inputPath,
          outputPath,
          playableRanges,
          filterId: project.filterId,
          properties: project.propertiesJson ? JSON.parse(project.propertiesJson) : DEFAULT_VIDEO_PROPERTIES,
          captionsPath: subtitlesPath,
          fontsDir: CAPTION_FONTS_DIR,
          logoPath: useLogo ? resolveInDataDir(logoAsset!.filePath) : undefined,
          logoPosition: useLogo ? toLogoPosition(project.logoPosition) : undefined,
          logoPaddingX: useLogo ? project.logoPaddingX : undefined,
          logoPaddingY: useLogo ? project.logoPaddingY : undefined,
          logoOpacity: useLogo ? project.logoOpacity : undefined,
          videoWidth: videoDimensions?.width,
          videoHeight: videoDimensions?.height,
          audioPath,
          metadataPath,
          reframe: clip && clipFrame ? { ...clipFrame, cropX: clip.cropX } : undefined,
          frameRate: sourceStream!.fps,
          program,
          cardFrame,
          padFrame,
          broll:
            sourceStream && brollOverlays.length > 0
              ? { frame: { width: sourceStream.width, height: sourceStream.height }, overlays: brollOverlays }
              : undefined,
        })
      : buildAudioOnlyRenderArgs({ inputPath, outputPath, playableRanges, program, audioFilter, format, metadataPath });
    await runFfmpeg(args);

    const stats = await statAsset(outputRelativePath);
    await prisma.asset.create({
      data: {
        projectId: project.id,
        kind: "render",
        filePath: outputRelativePath,
        mimeType: clip ? "video/mp4" : EXPORT_MIME_TYPES[format],
        sizeBytes: stats.size,
      },
    });

    await prisma.renderJob.update({
      where: { id: jobId },
      data: { status: "completed", outputPath: outputRelativePath, error: null },
    });
  } catch (err) {
    logger.error(`Render job ${jobId} failed:`, err);
    await prisma.renderJob.update({
      where: { id: jobId },
      data: {
        status: "failed",
        error: err instanceof Error ? err.message : "Render failed for an unknown reason.",
      },
    });
  } finally {
    if (audioPath) await rm(audioPath, { force: true }).catch(() => {});
  }
}
