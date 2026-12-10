import { useState, type CSSProperties } from "react";
import { useProjectStore } from "@/stores/project-store";
import { logoFrameFraction, logoPositionToCss } from "@/lib/video/logo";

/**
 * The logo/watermark over the video frame, sized like the export: its
 * share of the frame comes from the logo's and the video's own pixel sizes
 * (logoFrameFraction), as ffmpeg's scale does, so it's hidden until both
 * are known.
 */
export function LogoLayer({ videoSize }: { videoSize: { width: number; height: number } | null }) {
  const logoUrl = useProjectStore((s) => s.logoUrl);
  const logoPosition = useProjectStore((s) => s.logoPosition);
  const logoPaddingX = useProjectStore((s) => s.logoPaddingX);
  const logoPaddingY = useProjectStore((s) => s.logoPaddingY);
  const logoOpacity = useProjectStore((s) => s.logoOpacity);
  const [logoSize, setLogoSize] = useState<{ width: number; height: number } | null>(null);

  if (!logoUrl) return null;
  const fraction = videoSize && logoSize ? logoFrameFraction(logoSize, videoSize) : null;
  const boxStyle: CSSProperties = fraction
    ? { width: `${fraction.width * 100}%`, height: `${fraction.height * 100}%` }
    : { visibility: "hidden" };

  return (
    <img
      src={logoUrl}
      alt=""
      onLoad={(e) => setLogoSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
      className="pointer-events-none absolute"
      style={{ ...logoPositionToCss(logoPosition, logoPaddingX, logoPaddingY, logoOpacity), ...boxStyle }}
    />
  );
}
