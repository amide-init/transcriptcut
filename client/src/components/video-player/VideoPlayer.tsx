"use client";

import { useEffect, useRef, useState } from "react";
import { usePlayerStore } from "@/stores/player-store";
import { useTranscriptStore } from "@/stores/transcript-store";
import { useProjectStore } from "@/stores/project-store";
import { useCaptionStyleStore } from "@/stores/caption-style-store";
import { CaptionText } from "@/components/video-player/CaptionText";
import { editedTimeToSourceTime, sourceTimeToEditedTime } from "@transcriptcut/shared/timeline/cuts";
import { locateProgramTime } from "@transcriptcut/shared/timeline/program";
import { programPlayhead, useProgram } from "@/lib/timeline/useProgram";
import { useCardPlayback } from "@/components/video-player/useCardPlayback";
import { CardPreview } from "@/components/video-player/CardPreview";
import { PaddingLayer } from "@/components/video-player/PaddingLayer";
import { TransitionOverlay } from "@/components/video-player/TransitionOverlay";
import { BrollLayer } from "@/components/video-player/BrollLayer";
import { generateCaptions } from "@transcriptcut/shared/captions/generate";
import { CropOverlay } from "@/components/video-player/CropOverlay";
import { LogoLayer } from "@/components/video-player/LogoLayer";
import { PlayerControls } from "@/components/video-player/PlayerControls";
import { useSkipCuts } from "@/components/video-player/useSkipCuts";
import { useVideoFilter } from "@/components/video-player/useVideoFilter";

export function VideoPlayer({ videoUrl }: { videoUrl: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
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
  const playbackRate = usePlayerStore((s) => s.playbackRate);
  const setPlaybackRate = usePlayerStore((s) => s.setPlaybackRate);
  // The video's own pixel size: the logo is sized against it, like the export.
  const [videoSize, setVideoSize] = useState<{ width: number; height: number } | null>(null);

  const colorFilter = useVideoFilter();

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

  const seekToFraction = (fraction: number) => {
    const target = locateProgramTime(fraction * program.duration, program.slots);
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

  // Both rates: loading a new source (the proxy replacing the original)
  // resets playbackRate to defaultPlaybackRate. Pitch is kept by default.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.defaultPlaybackRate = playbackRate;
    video.playbackRate = playbackRate;
  }, [playbackRate, videoUrl]);

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else containerRef.current?.requestFullscreen();
  };

  const skipCuts = useSkipCuts(videoRef, playableRanges, cardPlayback);
  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    setCurrentTime(video.currentTime);
    skipCuts(video);
  };

  return (
    <div ref={containerRef} className="flex h-full w-full flex-col bg-black">
      {colorFilter.defs}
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
            style={{ filter: colorFilter.filterCss }}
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
          <LogoLayer videoSize={videoSize} />
          <CropOverlay />
        </div>
      </div>
      <PlayerControls
        isPlaying={isPlaying}
        onTogglePlay={togglePlay}
        programTime={programTime}
        programDuration={program.duration}
        onSeekFraction={seekToFraction}
        muted={muted}
        playbackRate={playbackRate}
        onPlaybackRate={setPlaybackRate}
        onToggleMute={() => setMuted((m) => !m)}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
      />
    </div>
  );
}
