"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { usePlayerStore } from "@/stores/player-store";
import { useTranscriptStore } from "@/stores/transcript-store";
import { useProjectStore } from "@/stores/project-store";
import { useCaptionStyleStore } from "@/stores/caption-style-store";
import { CaptionText } from "@/components/video-player/CaptionText";
import { editedTimeToSourceTime, isCut, nextPlayableTime, sourceTimeToEditedTime } from "@transcriptcut/shared/timeline/cuts";
import { locateProgramTime } from "@transcriptcut/shared/timeline/program";
import { programPlayhead, useProgram } from "@/lib/timeline/useProgram";
import { useCardPlayback } from "@/components/video-player/useCardPlayback";
import { CardPreview } from "@/components/video-player/CardPreview";
import { PaddingLayer } from "@/components/video-player/PaddingLayer";
import { TransitionOverlay } from "@/components/video-player/TransitionOverlay";
import { BrollLayer } from "@/components/video-player/BrollLayer";
import { generateCaptions } from "@transcriptcut/shared/captions/generate";
import { formatTimecode } from "@/lib/timeline/format";
import { getFilterPreset } from "@transcriptcut/shared/video/filters";
import { buildPropertiesCss, buildPropertiesSvgValues } from "@transcriptcut/shared/video/properties";
import { logoFrameFraction, logoPositionToCss } from "@/lib/video/logo";
import { CropOverlay } from "@/components/video-player/CropOverlay";

export function VideoPlayer({ videoUrl }: { videoUrl: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const duration = usePlayerStore((s) => s.duration);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const seekTarget = usePlayerStore((s) => s.seekTarget);
  const setDuration = usePlayerStore((s) => s.setDuration);
  const setCurrentTime = usePlayerStore((s) => s.setCurrentTime);
  const setIsPlaying = usePlayerStore((s) => s.setIsPlaying);
  const seek = usePlayerStore((s) => s.seek);
  const clearSeekTarget = usePlayerStore((s) => s.clearSeekTarget);
  const setVideoElement = usePlayerStore((s) => s.setVideoElement);
  const setAspectRatio = usePlayerStore((s) => s.setAspectRatio);
  const aspectRatio = usePlayerStore((s) => s.aspectRatio);
  // The video's and logo's own pixel sizes: the logo is sized like the export (logoFrameFraction).
  const [videoSize, setVideoSize] = useState<{ width: number; height: number } | null>(null);
  const [logoSize, setLogoSize] = useState<{ width: number; height: number } | null>(null);

  const filterId = useProjectStore((s) => s.filterId);
  const properties = useProjectStore((s) => s.properties);
  // Highlights/shadows/temperature/tint have no CSS `filter` primitive, so
  // they're applied via an inline SVG <filter> (rendered below) referenced
  // as a `url(#id)` term alongside the plain CSS functions -- see
  // lib/video/properties.ts#buildPropertiesSvgValues for what's exact vs
  // approximate about it.
  const svgFilterRawId = useId();
  const svgFilterId = `video-properties-filter-${svgFilterRawId.replace(/[^a-zA-Z0-9-]/g, "")}`;
  const svgValues = buildPropertiesSvgValues(properties);
  const svgFilterNeeded = properties.highlights !== 0 || properties.shadows !== 0 || properties.temperature !== 0 || properties.tint !== 0;
  const filterCss = [
    getFilterPreset(filterId).css,
    buildPropertiesCss(properties),
    svgFilterNeeded ? `url(#${svgFilterId})` : "",
  ]
    .filter((v) => v && v !== "none")
    .join(" ");

  const logoUrl = useProjectStore((s) => s.logoUrl);
  const logoPosition = useProjectStore((s) => s.logoPosition);
  const logoPaddingX = useProjectStore((s) => s.logoPaddingX);
  const logoPaddingY = useProjectStore((s) => s.logoPaddingY);
  const logoOpacity = useProjectStore((s) => s.logoOpacity);
  const persistDuration = useProjectStore((s) => s.setDuration);
  const durationPersisted = useRef(false);

  const handleDurationKnown = (video: HTMLVideoElement) => {
    setDuration(video.duration);
    if (video.videoWidth && video.videoHeight) {
      setAspectRatio(video.videoWidth / video.videoHeight);
      setVideoSize({ width: video.videoWidth, height: video.videoHeight });
    }
    if (!durationPersisted.current) {
      durationPersisted.current = true;
      persistDuration(video.duration);
    }
  };

  const program = useProgram();
  const { cuts, ranges: playableRanges, editedDuration } = program;
  const editedCurrentTime =
    editedDuration > 0 ? sourceTimeToEditedTime(currentTime, playableRanges) : 0;

  // Title cards: the player shows them over a paused video (useCardPlayback),
  // and the scrubber/timecode run on program time, cards included.
  const card = usePlayerStore((s) => s.card);
  const setCard = usePlayerStore((s) => s.setCard);
  const cardDraft = usePlayerStore((s) => s.cardDraft);
  const activeCard = card ? program.slots.find((s) => s.card.id === card.id)?.card : undefined;
  const cardPlayback = useCardPlayback(videoRef, program);
  const programTime = programPlayhead(program, currentTime, card);
  const playheadPosition = program.duration > 0 ? (programTime / program.duration) * 100 : 0;

  const transcript = useTranscriptStore((s) => s.transcript);
  const captionCues = transcript && duration > 0 ? generateCaptions(transcript, cuts, duration) : [];
  const activeCue = captionCues.find(
    (c) => editedCurrentTime >= c.start && editedCurrentTime < c.end
  );
  const captionStyle = useCaptionStyleStore((s) => s.style);
  const burnInCaptions = useCaptionStyleStore((s) => s.burnInCaptions);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (cardPlayback.togglePlay()) return;
    if (video.paused) video.play();
    else video.pause();
  };

  const handleScrubberClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!scrubberRef.current || program.duration <= 0) return;
    const rect = scrubberRef.current.getBoundingClientRect();
    const ratio = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1);
    const target = locateProgramTime(ratio * program.duration, program.slots);
    if (target.card) {
      seek(target.card.resumeAt);
      setCard({ id: target.card.card.id, elapsed: target.cardOffset });
    } else {
      seek(editedTimeToSourceTime(target.editedTime, playableRanges));
    }
  };

  // Handle imperative seeks requested elsewhere (transcript click, timeline click).
  useEffect(() => {
    if (seekTarget === null || !videoRef.current) return;
    videoRef.current.currentTime = seekTarget;
    cardPlayback.noteSeek(seekTarget);
    clearSeekTarget();
  }, [seekTarget, clearSeekTarget, cardPlayback]);

  // A blob-URL video can reach readyState >= HAVE_METADATA (and fire its
  // loadedmetadata event) before React finishes attaching the listener on
  // this mount, so the event alone can be missed — read it directly too.
  useEffect(() => {
    const video = videoRef.current;
    if (video && video.readyState >= 1 && !Number.isNaN(video.duration)) {
      handleDurationKnown(video);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoUrl]);

  // Expose the live node so other UI (e.g. the filter drawer) can grab a
  // frame for a thumbnail without lifting the ref through props.
  useEffect(() => {
    setVideoElement(videoRef.current);
    return () => setVideoElement(null);
  }, [setVideoElement]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else containerRef.current?.requestFullscreen();
  };

  // Frame-accurate cut-skip: the native `timeupdate` event (used as the
  // fallback in handleTimeUpdate below) isn't guaranteed to fire every
  // rendered frame, so a frame or two from inside a cut region can paint
  // before that handler catches up -- a brief visible flash right at the
  // cut. requestVideoFrameCallback fires on every actually-presented
  // frame with its true media time, closing that gap. Not supported in
  // Firefox as of writing, hence the feature check -- handleTimeUpdate's
  // own isCut check (only gated off when this IS supported, see below)
  // covers that fallback case.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !("requestVideoFrameCallback" in video)) return;

    let handle: number | null = null;
    // While a seek we issued is still settling, requestVideoFrameCallback
    // keeps firing for the frames in between -- each one can still report
    // a stale (pre-seek) mediaTime that reads as "cut," which without this
    // guard re-triggers the same seek again on every one of those frames
    // (rVFC fires far more often than the old timeupdate-based check ever
    // did). Repeatedly re-issuing video.currentTime in a tight loop like
    // that is what produced the "freezes, audio crackles for a few
    // seconds" symptom -- so once we seek to a target, don't seek again
    // until a frame's mediaTime actually reaches it, confirming the
    // previous seek settled. Safe even if it never lands exactly on the
    // target: normal forward playback advances mediaTime past it within a
    // few frames regardless.
    let pendingSeekTarget: number | null = null;
    // Caps how many frames we'll wait for a pending seek to settle before
    // giving up on it -- without this, a seek that (for whatever reason,
    // e.g. paused/at the end) never quite reaches its target would leave
    // the guard permanently skipping the cut check from then on.
    let pendingSeekFramesWaited = 0;
    const MAX_SEEK_SETTLE_FRAMES = 15;
    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
      if (pendingSeekTarget !== null && metadata.mediaTime < pendingSeekTarget) {
        pendingSeekFramesWaited++;
        if (pendingSeekFramesWaited < MAX_SEEK_SETTLE_FRAMES) {
          handle = video.requestVideoFrameCallback(onFrame);
          return;
        }
      }
      pendingSeekTarget = null;
      pendingSeekFramesWaited = 0;

      if (playableRanges.length > 0 && isCut(metadata.mediaTime, playableRanges)) {
        const next = nextPlayableTime(metadata.mediaTime, playableRanges);
        if (next === null) {
          if (!cardPlayback.handleEnd()) video.pause();
        } else {
          pendingSeekTarget = next;
          video.currentTime = next;
        }
      } else {
        cardPlayback.handleFrame(metadata.mediaTime, video.paused);
      }
      handle = video.requestVideoFrameCallback(onFrame);
    };
    handle = video.requestVideoFrameCallback(onFrame);

    return () => {
      if (handle !== null) video.cancelVideoFrameCallback(handle);
    };
  }, [playableRanges, cardPlayback]);

  const supportsVideoFrameCallback =
    typeof HTMLVideoElement !== "undefined" && "requestVideoFrameCallback" in HTMLVideoElement.prototype;

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    setCurrentTime(video.currentTime);

    // The effect above already handles this frame-accurately when supported.
    if (supportsVideoFrameCallback) return;
    if (playableRanges.length === 0) return;
    if (isCut(video.currentTime, playableRanges)) {
      const next = nextPlayableTime(video.currentTime, playableRanges);
      if (next === null) {
        if (!cardPlayback.handleEnd()) video.pause();
      } else {
        video.currentTime = next;
      }
    } else {
      cardPlayback.handleFrame(video.currentTime, video.paused);
    }
  };

  // The export's logo size as a share of the frame; hidden until both sizes are known.
  const logoFraction = videoSize && logoSize ? logoFrameFraction(logoSize, videoSize) : null;
  const logoBoxStyle: CSSProperties = logoFraction
    ? { width: `${logoFraction.width * 100}%`, height: `${logoFraction.height * 100}%` }
    : { visibility: "hidden" };

  return (
    <div ref={containerRef} className="flex h-full w-full flex-col bg-black">
      {svgFilterNeeded && (
        <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
          <defs>
            <filter id={svgFilterId} colorInterpolationFilters="sRGB">
              {/* Highlights: exact match to ffmpeg's colorlevels (see buildPropertiesSvgValues). */}
              <feComponentTransfer>
                <feFuncR type="linear" slope={svgValues.highlightsSlope} intercept={0} />
                <feFuncG type="linear" slope={svgValues.highlightsSlope} intercept={0} />
                <feFuncB type="linear" slope={svgValues.highlightsSlope} intercept={0} />
              </feComponentTransfer>
              {/* Shadows: approximate gamma lift, not an exact match -- see buildPropertiesSvgValues. */}
              <feComponentTransfer>
                <feFuncR type="gamma" amplitude={1} exponent={svgValues.shadowsExponent} offset={0} />
                <feFuncG type="gamma" amplitude={1} exponent={svgValues.shadowsExponent} offset={0} />
                <feFuncB type="gamma" amplitude={1} exponent={svgValues.shadowsExponent} offset={0} />
              </feComponentTransfer>
              {/* Temperature/tint: approximate channel-offset shift, not an exact match -- see buildPropertiesSvgValues. */}
              <feColorMatrix type="matrix" values={svgValues.colorMatrix} />
            </filter>
          </defs>
        </svg>
      )}
      {/*
        container-type:size makes `cqh`/`cqw` inside resolve against the
        frame box below, independent of the preview's on-screen size -- so
        caption size/margins are a true percent of the frame, like the
        export's PlayResY (GitHub #22).
      */}
      <div className="relative min-h-0 flex-1 overflow-hidden [container-type:size]">
        {/*
          Exactly the video's frame (the area above also holds the controls,
          so it's wider than the video): every layer's %, cqw and cqh are of
          the frame, like the export's.
        */}
        <div
          className="absolute inset-0 m-auto overflow-hidden [container-type:size]"
          style={
            aspectRatio
              ? {
                  width: `min(100cqw, calc(100cqh * ${aspectRatio}))`,
                  height: `min(100cqh, calc(100cqw / ${aspectRatio}))`,
                }
              : undefined
          }
        >
          <PaddingLayer videoRef={videoRef} program={program} />
          <video
            ref={videoRef}
            src={videoUrl}
            className="relative h-full w-full object-contain"
            style={{ filter: filterCss }}
            onLoadedMetadata={(e) => handleDurationKnown(e.currentTarget)}
            onTimeUpdate={handleTimeUpdate}
            onPlay={() => setIsPlaying(true)}
            onPause={() => {
              if (cardPlayback.ignorePauseRef.current) {
                cardPlayback.ignorePauseRef.current = false;
                return;
              }
              setIsPlaying(false);
            }}
            onEnded={() => cardPlayback.handleEnd()}
            data-playing={isPlaying}
          />
          {/*
            Stacked in the export's filter order (lib/ffmpeg/plan/index.ts): footage and card
            backgrounds, then dips/fades (applied to the joined program), B-roll, card text,
            captions, and the logo on top.
          */}
          {activeCard && <CardPreview card={activeCard} part="background" />}
          <TransitionOverlay videoRef={videoRef} program={program} />
          <BrollLayer videoRef={videoRef} program={program} />
          {activeCard && <CardPreview card={activeCard} elapsed={card?.elapsed} part="text" />}
          {cardDraft && <CardPreview card={cardDraft} />}
          {burnInCaptions && activeCue && !activeCard && !cardDraft && (
            <CaptionText style={captionStyle} words={activeCue.words} activeTime={editedCurrentTime} />
          )}
          {/* Overlaid last in the export too, so a watermark stays above captions. */}
          {logoUrl && (
            <img
              src={logoUrl}
              alt=""
              onLoad={(e) => setLogoSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
              className="pointer-events-none absolute"
              style={{
                ...logoPositionToCss(logoPosition, logoPaddingX, logoPaddingY, logoOpacity),
                ...logoBoxStyle,
              }}
            />
          )}
          <CropOverlay />
        </div>
      </div>
      <div className="flex h-9 shrink-0 items-center gap-2 border-t border-white/10 px-2">
        <button
          type="button"
          onClick={togglePlay}
          disabled={program.duration <= 0}
          className="flex size-6 shrink-0 items-center justify-center rounded text-white hover:bg-white/10 disabled:pointer-events-none disabled:opacity-50"
        >
          {isPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
        </button>
        <div
          ref={scrubberRef}
          onClick={handleScrubberClick}
          className="relative h-1.5 flex-1 cursor-pointer rounded-full bg-white/20"
        >
          <div
            className="pointer-events-none absolute top-1/2 size-2.5 -translate-y-1/2 -translate-x-1/2 rounded-full bg-white"
            style={{ left: `${playheadPosition}%` }}
          />
        </div>
        <span className="font-mono text-xs tabular-nums text-white/70">
          {formatTimecode(programTime)} / {formatTimecode(program.duration)}
        </span>
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          className="flex size-6 shrink-0 items-center justify-center rounded text-white hover:bg-white/10"
        >
          {muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
        </button>
        <button
          type="button"
          onClick={toggleFullscreen}
          className="flex size-6 shrink-0 items-center justify-center rounded text-white hover:bg-white/10"
        >
          {isFullscreen ? <Minimize className="size-3.5" /> : <Maximize className="size-3.5" />}
        </button>
      </div>
    </div>
  );
}
