import type { InputHTMLAttributes, ReactNode } from "react";
import { Plus } from "lucide-react";

/**
 * The small controls the editor's side panels share (Captions, Elements,
 * Properties, Audio, ...), so every panel looks and behaves the same.
 */

export function PanelSection({ title, aside, children }: { title: string; aside?: ReactNode; children?: ReactNode }) {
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

export function Field({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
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

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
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

export function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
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

export function Toggle({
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

/** One choice of a few, as a segmented control. Options are values, or values with display labels. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly (T | { value: T; label: string })[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex rounded-md bg-muted/50 p-0.5">
      {options.map((option) => {
        const { value: optionValue, label } = typeof option === "string" ? { value: option, label: option } : option;
        return (
          <button
            key={optionValue}
            type="button"
            aria-pressed={value === optionValue}
            onClick={() => onChange(optionValue)}
            className={`h-6 flex-1 rounded capitalize transition-colors ${
              value === optionValue ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

const SWATCH_SIZES = { sm: "size-4", md: "size-5", lg: "size-6" } as const;

/**
 * Preset colors plus a custom picker. `onCustom` handles the picker
 * separately when it needs to (e.g. waiting for a drag to settle); it
 * defaults to `onChange`. Colors compare case-insensitively.
 */
export function ColorSwatches({
  colors,
  value,
  onChange,
  onCustom = onChange,
  size = "lg",
  label = "Custom color",
}: {
  colors: readonly string[];
  value: string;
  onChange: (color: string) => void;
  onCustom?: (color: string) => void;
  size?: keyof typeof SWATCH_SIZES;
  label?: string;
}) {
  const dot = SWATCH_SIZES[size];
  const ring = size === "lg" ? "ring-2 ring-primary ring-offset-2 ring-offset-card" : "ring-2 ring-primary ring-offset-1 ring-offset-card";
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
            className={`${dot} rounded-full border border-white/20 transition-transform hover:scale-110 ${selected ? ring : ""}`}
            style={{ backgroundColor: color }}
          />
        );
      })}
      <label
        title={label}
        className={`relative flex ${dot} cursor-pointer items-center justify-center rounded-full border border-dashed border-white/30 text-muted-foreground hover:text-foreground ${
          custom ? ring : ""
        }`}
        style={custom ? { backgroundColor: value, borderStyle: "solid" } : undefined}
      >
        {!custom && <Plus className="size-3" />}
        <input
          type="color"
          value={value}
          aria-label={label}
          onChange={(e) => onCustom(e.target.value.toUpperCase())}
          className="absolute inset-0 cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}

/** An on/off setting: its label (and an optional hint) beside a switch. */
export function SwitchField({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex flex-col">
        <span className="text-foreground">{label}</span>
        {hint && <span className="text-muted-foreground">{hint}</span>}
      </span>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

/** The panels' range slider: a thin track in the theme's accent color. */
export function Slider({ className = "", ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <input
      type="range"
      {...props}
      className={`h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/20 accent-primary ${className}`}
    />
  );
}
