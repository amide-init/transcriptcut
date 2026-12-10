"use client";

import { Bold, CaseUpper, Check, Download, TriangleAlert } from "lucide-react";
import {
  CAPTION_FONT_INFO,
  CAPTION_OUTLINES,
  CAPTION_PICKER_FONTS,
  CAPTION_POSITIONS,
  CAPTION_THEMES,
  type CaptionStyle,
} from "@transcriptcut/shared/captions/style";
import { CaptionText } from "@/components/video-player/CaptionText";
import { useCaptionStyleStore } from "@/stores/caption-style-store";
import { useProjectStore } from "@/stores/project-store";
import { Chip, ColorSwatches, Field, PanelSection, Segmented, Slider, Switch, Toggle } from "@/components/ui/panel-controls";

const MIN_SIZE = 1.5;
const MAX_SIZE = 6;

const TEXT_COLORS = ["#FFFFFF", "#111111", "#FFE600", "#FFE066", "#4ADE80", "#22D3EE", "#F0ABFC", "#FF3B30"];
const OUTLINE_COLORS = ["#000000", "#FFFFFF", "#7C3AED", "#1D4ED8", "#DC2626", "#16A34A"];
const BOX_COLORS = ["#000000", "#FFFFFF", "#FFE600", "#1D4ED8", "#DC2626", "#7C3AED"];
const HIGHLIGHT_COLORS = ["#FFE600", "#4ADE80", "#22D3EE", "#F0ABFC", "#FF3B30", "#FB923C"];

/** A short sample with the second word "spoken", for the theme previews. */
const SAMPLE_WORDS = ["Edit", "video", "like", "text"].map((text, i) => ({ text, start: i, end: i + 1 }));

function sameStyle(a: CaptionStyle, b: CaptionStyle): boolean {
  return (Object.keys(a) as (keyof CaptionStyle)[]).every((key) => a[key] === b[key]);
}

export function CaptionsPanel() {
  const projectId = useProjectStore((s) => s.id);
  const burnInCaptions = useCaptionStyleStore((s) => s.burnInCaptions);
  const setBurnInCaptions = useCaptionStyleStore((s) => s.setBurnInCaptions);
  const style = useCaptionStyleStore((s) => s.style);
  const setStyle = useCaptionStyleStore((s) => s.setStyle);
  const update = (patch: Partial<CaptionStyle>) => setStyle({ ...style, ...patch });
  const fontInfo = CAPTION_FONT_INFO[style.font];
  const activeTheme = CAPTION_THEMES.find((t) => sameStyle(t.style, style));

  return (
    <div className="flex flex-col gap-5 text-xs">
      <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-muted/30 p-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium text-foreground">Burn in captions</span>
          <span className="text-muted-foreground">
            {burnInCaptions ? "Shown in the preview and in MP4 exports." : "Off: the preview and exports have no captions."}
          </span>
        </div>
        <Switch checked={burnInCaptions} onChange={setBurnInCaptions} label="Burn in captions" />
      </div>

      <PanelSection title="Presets" aside={activeTheme ? activeTheme.label : "Custom"}>
        <div className="grid grid-cols-2 gap-2">
          {CAPTION_THEMES.map((theme) => {
            const selected = theme === activeTheme;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => setStyle(theme.style)}
                className={`group flex flex-col gap-1.5 rounded-lg p-1 text-left transition-colors ${
                  selected ? "bg-primary/15 ring-1 ring-primary" : "hover:bg-muted"
                }`}
              >
                <div
                  className="relative aspect-video w-full overflow-hidden rounded-md [container-type:size]"
                  style={{ background: "linear-gradient(160deg, #4b5d73 0%, #27313f 55%, #1a1f27 100%)" }}
                >
                  <CaptionText
                    style={theme.style}
                    words={SAMPLE_WORDS}
                    activeTime={1.5}
                    // Readable at thumbnail size, keeping each theme's relative scale.
                    fontSizeCqh={Math.min(22, Math.max(15, theme.style.fontSize * 4.5))}
                  />
                  {selected && (
                    <span className="absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check className="size-3" />
                    </span>
                  )}
                </div>
                <span className={`px-0.5 ${selected ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"}`}>
                  {theme.label}
                </span>
              </button>
            );
          })}
        </div>
      </PanelSection>

      <PanelSection title="Text">
        <div className="grid grid-cols-3 gap-1.5">
          {CAPTION_PICKER_FONTS.map((font) => (
            <Chip key={font} selected={style.font === font} onClick={() => update({ font })}>
              <span className="truncate text-[0.8rem]" style={{ fontFamily: `"${font}"` }}>
                {font === "Courier New" ? "Courier" : font}
              </span>
            </Chip>
          ))}
        </div>
        {!fontInfo.matchesExport && (
          <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 p-2 text-amber-300">
            <TriangleAlert className="mt-px size-3.5 shrink-0" />
            {style.font} isn't available to the export, which draws it in a different font. Pick one above to make
            them match.
          </p>
        )}

        <Field label="Size" value={`${style.fontSize.toFixed(1)}%`}>
          <Slider
            min={MIN_SIZE}
            max={MAX_SIZE}
            step={0.1}
            value={style.fontSize}
            onChange={(e) => update({ fontSize: Number(e.target.value) })}
          />
        </Field>

        <div className="flex gap-1.5">
          <Toggle
            pressed={style.bold && fontInfo.hasBold}
            disabled={!fontInfo.hasBold}
            title={fontInfo.hasBold ? "Bold" : `${style.font} has no bold`}
            onClick={() => update({ bold: !style.bold })}
          >
            <Bold className="size-3.5" /> Bold
          </Toggle>
          <Toggle pressed={style.uppercase} title="Capitals" onClick={() => update({ uppercase: !style.uppercase })}>
            <CaseUpper className="size-3.5" /> Caps
          </Toggle>
        </div>

        <Field label="Color">
          <ColorSwatches colors={TEXT_COLORS} value={style.textColor} onChange={(textColor) => update({ textColor })} />
        </Field>
      </PanelSection>

      <PanelSection title="Outline">
        <Segmented
          options={CAPTION_OUTLINES}
          value={style.outlineWidth}
          onChange={(outlineWidth) => update({ outlineWidth })}
        />
        {style.outlineWidth !== "none" && (
          <ColorSwatches
            colors={OUTLINE_COLORS}
            value={style.outlineColor}
            onChange={(outlineColor) => update({ outlineColor })}
          />
        )}
      </PanelSection>

      <PanelSection
        title="Background box"
        aside={<Switch checked={style.background} onChange={(background) => update({ background })} label="Background box" />}
      >
        {style.background && (
          <>
            <ColorSwatches
              colors={BOX_COLORS}
              value={style.backgroundColor}
              onChange={(backgroundColor) => update({ backgroundColor })}
            />
            <Field label="Opacity" value={`${Math.round(style.backgroundOpacity * 100)}%`}>
              <Slider
                min={0.2}
                max={1}
                step={0.05}
                value={style.backgroundOpacity}
                onChange={(e) => update({ backgroundOpacity: Number(e.target.value) })}
              />
            </Field>
          </>
        )}
      </PanelSection>

      <PanelSection
        title="Word highlight"
        aside={
          <Switch
            checked={style.wordHighlight}
            onChange={(wordHighlight) => update({ wordHighlight })}
            label="Word highlight"
          />
        }
      >
        {style.wordHighlight ? (
          <ColorSwatches
            colors={HIGHLIGHT_COLORS}
            value={style.highlightColor}
            onChange={(highlightColor) => update({ highlightColor })}
          />
        ) : (
          <p className="text-muted-foreground">Colors each word while it's being spoken.</p>
        )}
      </PanelSection>

      <PanelSection title="Position">
        <Segmented options={CAPTION_POSITIONS} value={style.position} onChange={(position) => update({ position })} />
      </PanelSection>

      {projectId && (
        <PanelSection title="Subtitle files">
          <div className="flex gap-1.5">
            {(["srt", "vtt"] as const).map((format) => (
              <a
                key={format}
                href={`/api/projects/${projectId}/captions?format=${format}`}
                download
                className="flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Download className="size-3.5" />
                {format.toUpperCase()}
              </a>
            ))}
          </div>
        </PanelSection>
      )}
    </div>
  );
}
