"use client";

import type { ReactNode } from "react";
import { Bold, CaseUpper, Check, Download, Plus, TriangleAlert } from "lucide-react";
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

      <Section title="Presets" aside={activeTheme ? activeTheme.label : "Custom"}>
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
      </Section>

      <Section title="Text">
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
          <input
            type="range"
            min={MIN_SIZE}
            max={MAX_SIZE}
            step={0.1}
            value={style.fontSize}
            onChange={(e) => update({ fontSize: Number(e.target.value) })}
            className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/20 accent-primary"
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
          <Swatches colors={TEXT_COLORS} value={style.textColor} onChange={(textColor) => update({ textColor })} />
        </Field>
      </Section>

      <Section title="Outline">
        <Segmented
          options={CAPTION_OUTLINES}
          value={style.outlineWidth}
          onChange={(outlineWidth) => update({ outlineWidth })}
        />
        {style.outlineWidth !== "none" && (
          <Swatches
            colors={OUTLINE_COLORS}
            value={style.outlineColor}
            onChange={(outlineColor) => update({ outlineColor })}
          />
        )}
      </Section>

      <Section
        title="Background box"
        aside={<Switch checked={style.background} onChange={(background) => update({ background })} label="Background box" />}
      >
        {style.background && (
          <>
            <Swatches
              colors={BOX_COLORS}
              value={style.backgroundColor}
              onChange={(backgroundColor) => update({ backgroundColor })}
            />
            <Field label="Opacity" value={`${Math.round(style.backgroundOpacity * 100)}%`}>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={style.backgroundOpacity}
                onChange={(e) => update({ backgroundOpacity: Number(e.target.value) })}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/20 accent-primary"
              />
            </Field>
          </>
        )}
      </Section>

      <Section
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
          <Swatches
            colors={HIGHLIGHT_COLORS}
            value={style.highlightColor}
            onChange={(highlightColor) => update({ highlightColor })}
          />
        ) : (
          <p className="text-muted-foreground">Colors each word while it's being spoken.</p>
        )}
      </Section>

      <Section title="Position">
        <Segmented options={CAPTION_POSITIONS} value={style.position} onChange={(position) => update({ position })} />
      </Section>

      {projectId && (
        <Section title="Subtitle files">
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
        </Section>
      )}
    </div>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children?: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex min-h-5 items-center justify-between">
        <h3 className="text-[0.65rem] font-semibold tracking-wider text-muted-foreground uppercase">{title}</h3>
        {typeof aside === "string" ? <span className="text-muted-foreground">{aside}</span> : aside}
      </div>
      {children}
    </section>
  );
}

function Field({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-center justify-between text-foreground">
        {label}
        {value && <span className="font-mono tabular-nums text-muted-foreground">{value}</span>}
      </span>
      {children}
    </label>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-primary" : "bg-white/20"}`}
    >
      <span
        className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-4" : ""
        }`}
      />
    </button>
  );
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-8 items-center justify-center rounded-md border px-1.5 transition-colors ${
        selected ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:bg-muted hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

function Toggle({
  pressed,
  disabled,
  title,
  onClick,
  children,
}: {
  pressed: boolean;
  disabled?: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        pressed ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:bg-muted hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex rounded-md bg-muted/50 p-0.5">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => onChange(option)}
          className={`h-6 flex-1 rounded capitalize transition-colors ${
            value === option ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

function Swatches({ colors, value, onChange }: { colors: string[]; value: string; onChange: (color: string) => void }) {
  const custom = !colors.some((c) => c.toLowerCase() === value.toLowerCase());
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {colors.map((color) => {
        const selected = color.toLowerCase() === value.toLowerCase();
        return (
          <button
            key={color}
            type="button"
            title={color}
            aria-label={color}
            aria-pressed={selected}
            onClick={() => onChange(color)}
            className={`size-6 rounded-full border border-white/20 transition-transform hover:scale-110 ${
              selected ? "ring-2 ring-primary ring-offset-2 ring-offset-card" : ""
            }`}
            style={{ backgroundColor: color }}
          />
        );
      })}
      <label
        title="Custom color"
        className={`relative flex size-6 cursor-pointer items-center justify-center rounded-full border border-dashed border-white/30 text-muted-foreground hover:text-foreground ${
          custom ? "ring-2 ring-primary ring-offset-2 ring-offset-card" : ""
        }`}
        style={custom ? { backgroundColor: value, borderStyle: "solid" } : undefined}
      >
        {!custom && <Plus className="size-3" />}
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="absolute inset-0 cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}
