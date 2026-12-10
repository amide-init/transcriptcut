import { useRef } from "react";
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { formatTimecode } from "@/lib/timeline/format";
import { formatSpeed, nextQuickSpeed, type PlaybackSpeed } from "@transcriptcut/shared/timeline/speed";

/** The player's control bar: play/pause, a scrubber over the whole program, timecode, speed, mute and fullscreen. */
export function PlayerControls({
  isPlaying,
  onTogglePlay,
  programTime,
  programDuration,
  onSeekFraction,
  muted,
  playbackRate,
  onPlaybackRate,
  onToggleMute,
  isFullscreen,
  onToggleFullscreen,
}: {
  isPlaying: boolean;
  onTogglePlay: () => void;
  programTime: number;
  programDuration: number;
  /** A click on the scrubber, as a fraction (0..1) of the program. */
  onSeekFraction: (fraction: number) => void;
  muted: boolean;
  /** Preview speed; a click steps to the next one, wrapping back to 1×. */
  playbackRate: PlaybackSpeed;
  onPlaybackRate: (rate: PlaybackSpeed) => void;
  onToggleMute: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}) {
  const scrubberRef = useRef<HTMLDivElement>(null);
  const playheadPosition = programDuration > 0 ? (programTime / programDuration) * 100 : 0;

  const handleScrubberClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!scrubberRef.current || programDuration <= 0) return;
    const rect = scrubberRef.current.getBoundingClientRect();
    onSeekFraction(Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1));
  };

  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-t border-white/10 px-2">
      <button
        type="button"
        onClick={onTogglePlay}
        disabled={programDuration <= 0}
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
        {formatTimecode(programTime)} / {formatTimecode(programDuration)}
      </span>
      <button
        type="button"
        onClick={() => onPlaybackRate(nextQuickSpeed(playbackRate))}
        title="Preview speed (click to change)"
        className={`h-6 min-w-9 shrink-0 rounded px-1 font-mono text-xs tabular-nums hover:bg-white/10 ${
          playbackRate === 1 ? "text-white/70" : "text-white"
        }`}
      >
        {formatSpeed(playbackRate)}
      </button>
      <button
        type="button"
        onClick={onToggleMute}
        className="flex size-6 shrink-0 items-center justify-center rounded text-white hover:bg-white/10"
      >
        {muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
      </button>
      <button
        type="button"
        onClick={onToggleFullscreen}
        className="flex size-6 shrink-0 items-center justify-center rounded text-white hover:bg-white/10"
      >
        {isFullscreen ? <Minimize className="size-3.5" /> : <Maximize className="size-3.5" />}
      </button>
    </div>
  );
}
