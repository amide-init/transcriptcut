"use client";

import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { useProjectStore } from "@/stores/project-store";
import { LOGO_POSITIONS, type LogoPosition } from "@/lib/video/logo";
import { Button } from "@/components/ui/button";
import { Chip, Field, PanelSection, Slider } from "@/components/ui/panel-controls";
import { api, errorMessage } from "@/lib/api";

const POSITION_LABELS: Record<LogoPosition, string> = {
  "top-left": "Top Left",
  "top-right": "Top Right",
  "bottom-left": "Bottom Left",
  "bottom-right": "Bottom Right",
};

export function ElementsPanel() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const projectId = useProjectStore((s) => s.id);
  const logoUrl = useProjectStore((s) => s.logoUrl);
  const logoPosition = useProjectStore((s) => s.logoPosition);
  const logoPaddingX = useProjectStore((s) => s.logoPaddingX);
  const logoPaddingY = useProjectStore((s) => s.logoPaddingY);
  const logoOpacity = useProjectStore((s) => s.logoOpacity);
  const setLogoUrl = useProjectStore((s) => s.setLogoUrl);
  const setLogoPosition = useProjectStore((s) => s.setLogoPosition);
  const setLogoPadding = useProjectStore((s) => s.setLogoPadding);
  const setLogoOpacity = useProjectStore((s) => s.setLogoOpacity);

  const handleFileSelected = async (file: File) => {
    if (!projectId) return;
    setBusy(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const data = await api.post<{ logoUrl: string }>(`/api/projects/${projectId}/logo`, formData);
      // Bust any cached image at the same URL from a previous upload.
      setLogoUrl(`${data.logoUrl}?t=${Date.now()}`);
    } catch (err) {
      setError(errorMessage(err, "Could not upload the logo. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    if (!projectId) return;
    setBusy(true);
    setError(null);
    try {
      await api.del(`/api/projects/${projectId}/logo`);
      setLogoUrl(null);
    } catch (err) {
      setError(errorMessage(err, "Could not remove the logo. Try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 text-xs">
      <PanelSection title="Logo">

        {logoUrl && (
          <div className="flex items-center gap-2 rounded-lg border border-border p-2">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded bg-muted">
              <img src={logoUrl} alt="" className="max-h-full max-w-full object-contain" />
            </div>
            <Button
              type="button"
              variant="destructive"
              size="xs"
              onClick={handleRemove}
              disabled={busy}
              className="ml-auto"
            >
              <Trash2 className="size-3.5" />
              Remove
            </Button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFileSelected(file);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy || !projectId}
        >
          {busy ? "Working…" : logoUrl ? "Replace logo" : "Upload logo"}
        </Button>
        <p className="text-muted-foreground">PNG, JPG, WEBP, or GIF -- SVG isn&apos;t supported.</p>

        {error && <p className="text-destructive">{error}</p>}
      </PanelSection>

      {logoUrl && (
        <>
          <PanelSection title="Position">
            <div className="grid grid-cols-2 gap-1.5">
              {LOGO_POSITIONS.map((position) => (
                <Chip key={position} selected={logoPosition === position} onClick={() => setLogoPosition(position)}>
                  {POSITION_LABELS[position]}
                </Chip>
              ))}
            </div>
          </PanelSection>

          <PanelSection title="Padding">
            <Field label="Horizontal" value={`${logoPaddingX}%`}>
              <Slider
                min={0}
                max={20}
                step={0.5}
                value={logoPaddingX}
                onChange={(e) => setLogoPadding(Number(e.target.value), logoPaddingY)}
              />
            </Field>
            <Field label="Vertical" value={`${logoPaddingY}%`}>
              <Slider
                min={0}
                max={20}
                step={0.5}
                value={logoPaddingY}
                onChange={(e) => setLogoPadding(logoPaddingX, Number(e.target.value))}
              />
            </Field>
          </PanelSection>

          <PanelSection title="Opacity" aside={`${logoOpacity}%`}>
            <Slider
              min={0}
              max={100}
              step={1}
              value={logoOpacity}
              aria-label="Logo opacity"
              onChange={(e) => setLogoOpacity(Number(e.target.value))}
            />
          </PanelSection>
        </>
      )}
    </div>
  );
}
