import type { CSSProperties } from "react";
import { DEFAULT_LOGO_OPACITY, type LogoPosition } from "@transcriptcut/shared/video/logo";

// The logo math the export also uses lives in the shared package; only the
// preview's CSS positioning is client-specific (it needs React's types).
export * from "@transcriptcut/shared/video/logo";

/**
 * CSS `top`/`bottom`/`left`/`right` (as `%` of the containing box, not px)
 * + `opacity` for absolutely positioning the logo over the video. `%` on an
 * absolutely-positioned element is already relative to its containing
 * block's own size, so this needs no measurement of the on-screen video
 * element -- the browser does the frame-relative math for free, the same
 * way ffmpeg's W/H variables do in logoPositionToOverlayXY (shared).
 */
export function logoPositionToCss(
  position: LogoPosition,
  paddingXPercent: number,
  paddingYPercent: number,
  opacity: number = DEFAULT_LOGO_OPACITY
): CSSProperties {
  const vertical = position.startsWith("top")
    ? { top: `${paddingYPercent}%` }
    : { bottom: `${paddingYPercent}%` };
  const horizontal = position.endsWith("left")
    ? { left: `${paddingXPercent}%` }
    : { right: `${paddingXPercent}%` };
  return { position: "absolute", ...vertical, ...horizontal, opacity: opacity / 100 };
}
