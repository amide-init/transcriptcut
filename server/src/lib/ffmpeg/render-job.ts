import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/db/client";
import { resolveInDataDir, statAsset } from "@/lib/storage/local";
import { computePlayableRanges, cutsOf, getEditedDuration } from "@transcriptcut/shared/timeline/cuts";
import {
  buildAudioEditArgs,
  buildAudioOnlyRenderArgs,
  buildLoudnessAnalysisArgs,
  buildRenderArgs,
  type AudioSource,
  type RenderOverlay,
  type RenderProgram,
} from "@/lib/ffmpeg/plan";
import { resolveProgramChapters, toFfmetadata } from "@/lib/publishing/chapters";
import { clipAsCuts } from "@/lib/clips/clips";
import { captionStyleSchema } from "@/lib/validation/caption-style";
import { CLIP_ASPECTS, CLIP_OUTPUT_SIZE, type ClipAspect } from "@transcriptcut/shared/types/clips";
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
import { runFfmpeg, runFfmpegCapturingStderr, type FfmpegProgress } from "@/lib/ffmpeg/run";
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
import { DEFAULT_VIDEO_PROPERTIES, type VideoProperties } from "@transcriptcut/shared/types/video-properties";
import { toLogoPosition } from "@transcriptcut/shared/video/logo";
import type { PlayableRange } from "@transcriptcut/shared/types/timeline";
import type { AudioSettings } from "@transcriptcut/shared/types/audio-settings";
import { decodeJson, decodeOperations, decodeTranscript } from "@/lib/db/stored";
import { trackRenderJob } from "@/lib/jobs/tracked-job";
import { createRenderProgress, type RenderStage } from "@/lib/jobs/render-progress";
import { outputTime, toPlaybackSpeed } from "@transcriptcut/shared/timeline/speed";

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
  /** The edited audio: an edit pass's file, or the source and ranges to cut it from. */
  source: AudioSource,
  audioSettings: AudioSettings,
  jobId: string,
  speed?: number,
  /** Progress for one measuring pass, given its index and the most passes there can be. */
  onPass?: (passIndex: number, passCount: number) => FfmpegProgress
): Promise<number | undefined> {
  const target = loudnessTargetLufs(audioSettings);
  if (target === null) return undefined;

  let pass = 0;
  const measure = async (gainDb?: number) => {
    const analysisChain = buildLoudnessAnalysisChain(audioSettings, gainDb)!;
    const stderr = await runFfmpegCapturingStderr(
      buildLoudnessAnalysisArgs({ ...source, analysisChain, speed }),
      onPass?.(pass++, 1 + MAX_LOUDNESS_CORRECTIONS)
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

type RenderJobOptions = { burnInCaptions?: boolean; captionStyle?: CaptionStyle };

/** Everything a render needs, loaded and derived once from the job's row. */
async function loadRenderContext(jobId: string, options: RenderJobOptions) {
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
  const duration = project.duration;
  if (duration === null) throw new Error("Video duration isn't known yet -- open the project once first.");

  const originalAsset = project.assets.find((a) => a.kind === "original");
  if (!originalAsset) throw new Error("No source video for this project.");

  // A clip is rendered as the project with everything outside it cut too,
  // so the project's own edits still apply inside the clip.
  const operations = decodeOperations(project.editOperations);
  const cuts = [...cutsOf(operations), ...(clip ? clipAsCuts(clip, duration) : [])];
  const playableRanges = computePlayableRanges(duration, cuts);
  // Title cards and transitions play in full exports only: a clip is a standalone excerpt.
  const built = clip ? null : buildProgram(operations, playableRanges, duration);
  const programSeconds = getEditedDuration(playableRanges) + cardsDuration(built?.slots ?? []);
  const program: RenderProgram | undefined =
    built && !isPlainProgram(built)
      ? { items: built.items, joins: built.joins, fadeIn: built.fadeIn, fadeOut: built.fadeOut }
      : undefined;

  const inputPath = resolveInDataDir(originalAsset.filePath);
  const clipFrame = clip ? CLIP_OUTPUT_SIZE[toClipAspect(clip.aspect)] : null;
  // Every video render needs the source's frame rate (see ffmpeg/plan/).
  // The same probe gives its size, which sizes the logo overlay and the
  // captions' script resolution. A clip's output size is known up front,
  // so it's used instead.
  const sourceStream = isVideo ? await probeVideoStream(inputPath) : undefined;

  return {
    jobId,
    project,
    clip,
    format,
    isVideo,
    duration,
    operations,
    cuts,
    playableRanges,
    built,
    cardSlots: built?.slots ?? [],
    program,
    inputPath,
    clipFrame,
    sourceStream,
    videoDimensions: clipFrame ?? sourceStream,
    // Captions, logo and color are video-only; an MP3/WAV export skips them.
    burnInCaptions: clip ? clip.captions : isVideo && Boolean(options.burnInCaptions),
    // Clips always use word-highlight Shorts captions, laid out for the clip's own frame.
    captionStyle: clip ? shortsCaptionStyle(project.captionStyleJson) : options.captionStyle,
    // The whole export plays this much faster (clips too: they're the project's edit).
    speed: toPlaybackSpeed(project.speed),
    /** The program's length at 1x: the edited footage plus any cards. */
    programSeconds,
    /** How long the output file will be (the program at the export speed). */
    outputSeconds: outputTime(programSeconds, toPlaybackSpeed(project.speed)),
  };
}

type RenderContext = Awaited<ReturnType<typeof loadRenderContext>>;

/** A file next to the render's output, named after the job. */
function renderFile(ctx: RenderContext, name: string): string {
  return resolveInDataDir(path.posix.join("projects", ctx.project.id, "render", name));
}

/** The captions' .ass, laid out for the output frame (format.ts#toAssCaptions). */
async function writeCaptions(ctx: RenderContext): Promise<string> {
  const { project, clip, clipFrame, videoDimensions } = ctx;
  if (!project.transcript) throw new Error("Captions were requested but this project has no transcript.");
  if (!videoDimensions) throw new Error("Captions were requested but the video's size is unknown.");
  const transcript = decodeTranscript(project.transcript);
  const sentenceCues = cuesToProgramTime(generateCaptions(transcript, ctx.cuts, ctx.duration), ctx.cardSlots);
  const cues = clip ? splitCuesForShorts(sentenceCues) : sentenceCues;
  const frame = clipFrame
    ? { ...clipFrame, ...SHORTS_CAPTION_MARGINS }
    : { width: videoDimensions.width, height: videoDimensions.height };
  const captionsPath = renderFile(ctx, `${ctx.jobId}.ass`);
  await writeFile(captionsPath, toAssCaptions(cues, ctx.captionStyle ?? DEFAULT_CAPTION_STYLE, frame), "utf-8");
  return captionsPath;
}

/** Every title card's text, at the source's own size so the cards join it seamlessly. */
async function writeCardText(ctx: RenderContext): Promise<{ width: number; height: number; textPath: string } | undefined> {
  const { program, sourceStream } = ctx;
  if (!program || ctx.cardSlots.length === 0 || !sourceStream) return undefined;
  const textPath = renderFile(ctx, `${ctx.jobId}.cards.ass`);
  await writeFile(textPath, toCardsAss(cardStartTimes(program.items), sourceStream), "utf-8");
  return { width: sourceStream.width, height: sourceStream.height, textPath };
}

/**
 * Episode title + chapter markers, embedded so podcast apps and players
 * show them. Chapters are stored in source time and placed on the edited
 * timeline here, so they follow whatever cuts were made after generation.
 */
async function writeMetadata(ctx: RenderContext): Promise<string> {
  const { project, playableRanges, cardSlots, speed } = ctx;
  const chapters = decodeJson<Chapter[]>(project.publishingMeta?.chaptersJson) ?? [];
  const metadataPath = renderFile(ctx, `${ctx.jobId}.ffmeta`);
  // The file plays at the export speed, so its chapter marks move with it.
  const contents = toFfmetadata(
    resolveProgramChapters(chapters, playableRanges, cardSlots).map((c) => ({ ...c, start: outputTime(c.start, speed) })),
    ctx.outputSeconds,
    project.name
  );
  await writeFile(metadataPath, contents, "utf-8");
  return metadataPath;
}

/** B-roll placed on the program; it plays in clips too (it's part of the edit inside the clip). */
function brollOverlays(ctx: RenderContext): RenderOverlay[] {
  const placed = ctx.built?.overlays ?? placeOverlays(ctx.operations, ctx.playableRanges, []);
  return placed.flatMap(({ overlay, start, end }) => {
    const asset = ctx.project.assets.find((a) => a.id === overlay.assetId && a.kind === "media");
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
}

/**
 * Runs one render job to completion, tracked on its RenderJob row
 * (lib/jobs/tracked-job.ts). Called fire-and-forget from the render API
 * route -- never awaited by the request handler, per spec section 14:
 * never block the API request on FFmpeg.
 */
export async function runRenderJob(jobId: string, options: RenderJobOptions = {}): Promise<void> {
  // Files the render writes for ffmpeg to read; removed when the job ends.
  const scratch: string[] = [];
  const keep = (file: string) => (scratch.push(file), file);
  try {
    await trackRenderJob("Render", jobId, async () => {
      const ctx = await loadRenderContext(jobId, options);
      const { project, clip, format, inputPath, playableRanges, program, sourceStream, clipFrame } = ctx;

      const outputRelativePath = path.posix.join(
        "projects",
        project.id,
        "render",
        clip ? `clip-${jobId}.mp4` : `${jobId}.${format}`
      );
      const outputPath = resolveInDataDir(outputRelativePath);
      await mkdir(path.dirname(outputPath), { recursive: true });

      const captionsPath = ctx.burnInCaptions ? keep(await writeCaptions(ctx)) : undefined;
      const cardFrame = await writeCardText(ctx);
      if (cardFrame) keep(cardFrame.textPath);
      // Clips are standalone excerpts: the episode's chapters and title don't apply.
      const metadataPath = clip ? undefined : keep(await writeMetadata(ctx));

      const hasPads = program?.items.some((item) => item.kind === "source" && item.pad) ?? false;
      const padFrame = hasPads && sourceStream ? { width: sourceStream.width, height: sourceStream.height } : undefined;

      const audioSettings = parseStoredAudioSettings(project.audioSettingsJson);
      const stages: RenderStage[] = [
        "edit",
        ...(loudnessTargetLufs(audioSettings) !== null ? (["loudness"] as const) : []),
        "audio",
        ...(ctx.isVideo ? (["video"] as const) : []),
      ];
      const progress = createRenderProgress(jobId, stages);

      // Cut the program's audio out of the source once. Loudness measuring
      // and the cleanup pass then read this file instead of re-cutting the
      // source each time -- on a long episode with hundreds of cuts, each
      // re-cut was the slow part (see plan/audio.ts#buildAudioEditChains).
      const editedAudioPath = keep(renderFile(ctx, `${jobId}.edit.mka`));
      await runFfmpeg(
        buildAudioEditArgs({ inputPath, outputPath: editedAudioPath, playableRanges, program }),
        progress.ffmpeg("edit", ctx.programSeconds)
      );
      const edited: AudioSource = { editedAudioPath };

      const audioFilter = buildAudioFilterChain(
        audioSettings,
        await resolveLoudnessGain(edited, audioSettings, jobId, ctx.speed, (i, n) =>
          progress.ffmpeg("loudness", ctx.outputSeconds, i, n)
        )
      );

      // Not isVideo, spelled out so TypeScript narrows the format to an audio one.
      if (format !== "mp4" && !clip) {
        await runFfmpeg(
          buildAudioOnlyRenderArgs({
            ...edited,
            outputPath,
            audioFilter,
            format,
            metadataPath,
            speed: ctx.speed,
          }),
          progress.ffmpeg("audio", ctx.outputSeconds)
        );
      } else {
        // A video export renders its audio first, in a separate audio-only
        // pass, and the encode only muxes it in -- keeping the per-cut audio
        // chains and cleanup out of the video graph (see
        // plan/index.ts#buildRenderArgs, audioPath). Float PCM, so the only
        // lossy step is still the final AAC.
        const audioPath = keep(renderFile(ctx, `${jobId}.audio.mka`));
        await runFfmpeg(
          buildAudioOnlyRenderArgs({
            ...edited,
            outputPath: audioPath,
            audioFilter,
            format: "pcm",
            speed: ctx.speed,
          }),
          progress.ffmpeg("audio", ctx.outputSeconds)
        );

        const logoAsset = project.assets.find((a) => a.kind === "logo");
        const broll = brollOverlays(ctx);
        await runFfmpeg(
          buildRenderArgs({
            inputPath,
            outputPath,
            playableRanges,
            filterId: project.filterId,
            properties: decodeJson<VideoProperties>(project.propertiesJson) ?? DEFAULT_VIDEO_PROPERTIES,
            captionsPath,
            fontsDir: CAPTION_FONTS_DIR,
            ...(logoAsset && {
              logoPath: resolveInDataDir(logoAsset.filePath),
              logoPosition: toLogoPosition(project.logoPosition),
              logoPaddingX: project.logoPaddingX,
              logoPaddingY: project.logoPaddingY,
              logoOpacity: project.logoOpacity,
            }),
            videoWidth: ctx.videoDimensions?.width,
            videoHeight: ctx.videoDimensions?.height,
            audioPath,
            metadataPath,
            reframe: clip && clipFrame ? { ...clipFrame, cropX: clip.cropX } : undefined,
            frameRate: sourceStream!.fps,
            program,
            cardFrame,
            padFrame,
            broll:
              sourceStream && broll.length > 0
                ? { frame: { width: sourceStream.width, height: sourceStream.height }, overlays: broll }
                : undefined,
            speed: ctx.speed,
          }),
          progress.ffmpeg("video", ctx.outputSeconds)
        );
      }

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
      return { outputPath: outputRelativePath };
    });
  } finally {
    await Promise.all(scratch.map((file) => rm(file, { force: true }).catch(() => {})));
  }
}
