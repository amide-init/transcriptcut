/**
 * Logo/watermark overlay anchor + padding, shared between the live preview
 * (VideoPlayer.tsx, positioned via CSS) and the export (ffmpeg/plan/,
 * positioned via an overlay filter expression) so the two always agree.
 */
export const LOGO_POSITIONS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
export type LogoPosition = (typeof LOGO_POSITIONS)[number];

export const DEFAULT_LOGO_POSITION: LogoPosition = "bottom-right";
export const DEFAULT_LOGO_OPACITY = 100;

/**
 * Logo inset from the edge, as a percent of the frame's own width/height
 * (paddingX relative to frame width, paddingY relative to frame height) --
 * NOT raw pixels. A pixel value would mean something different in the
 * preview (CSS px against the on-screen, often-scaled-down player element)
 * than in the export (ffmpeg px against the video's native resolution), so
 * both the preview's logoPositionToCss (client/src/lib/video/logo.ts) and
 * logoPositionToOverlayXY below take this same
 * frame-relative percent and let their own renderer (CSS %, ffmpeg's W/H
 * filtergraph variables) do the pixel conversion in its own coordinate
 * space -- see GitHub issue #21.
 */
export const DEFAULT_LOGO_PADDING_PERCENT = 3;
export const LOGO_PADDING_MIN_PERCENT = 0;
export const LOGO_PADDING_MAX_PERCENT = 20;

/**
 * Max logo size relative to the video frame, preserving aspect ratio and
 * never upscaling past the source image's native size: the export's
 * `scale` filter (ffmpeg/plan/overlays.ts) and the preview (logoFrameFraction)
 * apply the same fractions.
 */
export const LOGO_MAX_WIDTH_FRACTION = 0.25;
export const LOGO_MAX_HEIGHT_FRACTION = 0.15;

/**
 * The logo's exported size as fractions of the frame, for the preview:
 * the same capping as the export's scale filter in ffmpeg/plan/overlays.ts
 * (fit inside LOGO_MAX_WIDTH/HEIGHT_FRACTION, never upscaled, rounded down
 * to even pixels), measured against the video's own resolution. Capping in CSS
 * instead would count "never upscale" in screen pixels, so a small logo
 * looked bigger in the preview than in the export.
 */
export function logoFrameFraction(
  logo: { width: number; height: number },
  frame: { width: number; height: number }
): { width: number; height: number } {
  const maxWidth = Math.round(frame.width * LOGO_MAX_WIDTH_FRACTION);
  const maxHeight = Math.round(frame.height * LOGO_MAX_HEIGHT_FRACTION);
  const scale = Math.min(1, maxWidth / logo.width, maxHeight / logo.height);
  return {
    width: (Math.trunc((logo.width * scale) / 2) * 2) / frame.width,
    height: (Math.trunc((logo.height * scale) / 2) * 2) / frame.height,
  };
}

/** Narrows the raw `Project.logoPosition` DB string (always app-written, but typed as `string` by Prisma) to `LogoPosition`. */
export function toLogoPosition(value: string): LogoPosition {
  return (LOGO_POSITIONS as readonly string[]).includes(value)
    ? (value as LogoPosition)
    : DEFAULT_LOGO_POSITION;
}

/**
 * ffmpeg `overlay` filter x/y expressions for the same anchor + frame-
 * relative padding percent, using the standard W/H (base video) and w/h
 * (overlay) filtergraph variables so the position matches at any
 * resolution -- W*fraction is ffmpeg's own equivalent of CSS's `%`, so no
 * probed pixel dimensions are needed here (unlike the logo *size* fix,
 * where the scale filter has no access to the base video's W/H and needs
 * real numbers instead).
 */
export function logoPositionToOverlayXY(
  position: LogoPosition,
  paddingXPercent: number,
  paddingYPercent: number
): { x: string; y: string } {
  const fracX = (paddingXPercent / 100).toFixed(4);
  const fracY = (paddingYPercent / 100).toFixed(4);
  const x = position.endsWith("left") ? `(W*${fracX})` : `(W-w-W*${fracX})`;
  const y = position.startsWith("top") ? `(H*${fracY})` : `(H-h-H*${fracY})`;
  return { x, y };
}
