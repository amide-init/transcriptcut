import { useEffect, type RefObject } from "react";
import { isCut, nextPlayableTime } from "@transcriptcut/shared/timeline/cuts";
import type { PlayableRange } from "@transcriptcut/shared/types/timeline";
import type { useCardPlayback } from "@/components/video-player/useCardPlayback";

const supportsVideoFrameCallback =
  typeof HTMLVideoElement !== "undefined" && "requestVideoFrameCallback" in HTMLVideoElement.prototype;

/**
 * Plays the edit, not the source: whenever playback reaches a cut, jumps to
 * the next playable time (or ends the program, handing over to a closing
 * card if there is one). Returns the `timeupdate` handler for browsers
 * without requestVideoFrameCallback.
 */
export function useSkipCuts(
  videoRef: RefObject<HTMLVideoElement | null>,
  playableRanges: PlayableRange[],
  cardPlayback: ReturnType<typeof useCardPlayback>
): (video: HTMLVideoElement) => void {
  // Frame-accurate cut-skip: the native `timeupdate` event (used as the
  // fallback in onTimeUpdate below) isn't guaranteed to fire every
  // rendered frame, so a frame or two from inside a cut region can paint
  // before that handler catches up -- a brief visible flash right at the
  // cut. requestVideoFrameCallback fires on every actually-presented
  // frame with its true media time, closing that gap. Not supported in
  // Firefox as of writing, hence the feature check -- onTimeUpdate's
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
  }, [videoRef, playableRanges, cardPlayback]);

  return (video: HTMLVideoElement) => {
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
}
