import { useId, type ReactNode } from "react";
import { useProjectStore } from "@/stores/project-store";
import { getFilterPreset } from "@transcriptcut/shared/video/filters";
import { buildPropertiesCss, buildPropertiesSvgValues } from "@transcriptcut/shared/video/properties";

/**
 * The preview's color grade: the filter preset and the Settings sliders as
 * a CSS `filter`, plus the SVG <filter> it may reference. Highlights,
 * shadows, temperature and tint have no CSS `filter` primitive, so they're
 * applied via an inline SVG <filter> referenced as a `url(#id)` term
 * alongside the plain CSS functions -- see
 * shared/src/video/properties.ts#buildPropertiesSvgValues for what's exact
 * vs approximate about it. Render `defs` anywhere in the player.
 */
export function useVideoFilter(): { filterCss: string; defs: ReactNode } {
  const filterId = useProjectStore((s) => s.filterId);
  const properties = useProjectStore((s) => s.properties);
  const svgFilterRawId = useId();
  const svgFilterId = `video-properties-filter-${svgFilterRawId.replace(/[^a-zA-Z0-9-]/g, "")}`;
  const svgValues = buildPropertiesSvgValues(properties);
  const svgFilterNeeded =
    properties.highlights !== 0 || properties.shadows !== 0 || properties.temperature !== 0 || properties.tint !== 0;
  const filterCss = [
    getFilterPreset(filterId).css,
    buildPropertiesCss(properties),
    svgFilterNeeded ? `url(#${svgFilterId})` : "",
  ]
    .filter((v) => v && v !== "none")
    .join(" ");

  const defs = svgFilterNeeded ? (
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
  ) : null;

  return { filterCss, defs };
}
