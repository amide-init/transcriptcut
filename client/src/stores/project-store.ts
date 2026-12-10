import { create } from "zustand";
import { DEFAULT_VIDEO_PROPERTIES, type VideoProperties } from "@transcriptcut/shared/types/video-properties";
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from "@transcriptcut/shared/types/audio-settings";
import {
  DEFAULT_LOGO_OPACITY,
  DEFAULT_LOGO_PADDING_PERCENT,
  DEFAULT_LOGO_POSITION,
  type LogoPosition,
} from "@/lib/video/logo";

export type ProjectStatus = "empty" | "creating" | "uploading" | "transcribing" | "ready" | "error";

type ProjectStore = {
  id: string | null;
  name: string;
  videoUrl: string | null;
  /** Small extracted speech track (server-side, during transcription) -- decoded for the waveform instead of the whole video. */
  audioUrl: string | null;
  status: ProjectStatus;
  error: string | null;
  /** Id of the selected preview filter (see lib/video/filters.ts), "none" by default. */
  filterId: string;
  /** Manual color-adjustment sliders, layered on top of the filter preset. */
  properties: VideoProperties;
  /** Podcast audio cleanup applied at export (see types/audio-settings.ts). */
  audioSettings: AudioSettings;
  /** Uploaded logo/watermark image, or null if none is set (see lib/video/logo.ts). */
  logoUrl: string | null;
  logoPosition: LogoPosition;
  logoPaddingX: number;
  logoPaddingY: number;
  logoOpacity: number;

  /** Updates local state and persists to the backend (fire-and-forget). */
  setName: (name: string) => void;
  setVideoUrl: (url: string | null) => void;
  setStatus: (status: ProjectStatus) => void;
  setError: (error: string | null) => void;
  /** Updates local state and persists to the backend (fire-and-forget). */
  setFilterId: (id: string) => void;
  /** Updates local state immediately; persists debounced (sliders fire on every drag tick). */
  setProperties: (properties: VideoProperties) => void;
  /** Updates local state and persists to the backend (fire-and-forget). */
  setAudioSettings: (audioSettings: AudioSettings) => void;
  /** Sets the logo image URL after upload/removal (fire-and-forget upload already happened). */
  setLogoUrl: (url: string | null) => void;
  /** Updates local state and persists to the backend (fire-and-forget). */
  setLogoPosition: (position: LogoPosition) => void;
  /** Updates local state immediately; persists debounced (sliders fire on every drag tick). */
  setLogoPadding: (paddingX: number, paddingY: number) => void;
  /** Updates local state immediately; persists debounced (sliders fire on every drag tick). */
  setLogoOpacity: (opacity: number) => void;
  /** Persist the video duration once known client-side (fire-and-forget). */
  setDuration: (seconds: number) => void;
  /** Load a persisted project into the store (editor page on mount). */
  hydrate: (project: {
    id: string;
    name: string;
    filterId: string;
    properties: VideoProperties | null;
    audioSettings: AudioSettings | null;
    logoPosition: LogoPosition;
    logoPaddingX: number;
    logoPaddingY: number;
    logoOpacity: number;
    videoUrl: string | null;
    audioUrl: string | null;
    logoUrl: string | null;
  }) => void;
  reset: () => void;
};

const initialState = {
  id: null as string | null,
  name: "Untitled Project",
  videoUrl: null as string | null,
  audioUrl: null as string | null,
  status: "empty" as ProjectStatus,
  error: null as string | null,
  filterId: "none",
  properties: DEFAULT_VIDEO_PROPERTIES,
  audioSettings: DEFAULT_AUDIO_SETTINGS,
  logoUrl: null as string | null,
  logoPosition: DEFAULT_LOGO_POSITION,
  logoPaddingX: DEFAULT_LOGO_PADDING_PERCENT,
  logoPaddingY: DEFAULT_LOGO_PADDING_PERCENT,
  logoOpacity: DEFAULT_LOGO_OPACITY,
};

let propertiesDebounceTimer: ReturnType<typeof setTimeout> | null = null;
const PROPERTIES_DEBOUNCE_MS = 400;

let logoPaddingDebounceTimer: ReturnType<typeof setTimeout> | null = null;
const LOGO_PADDING_DEBOUNCE_MS = 400;

let logoOpacityDebounceTimer: ReturnType<typeof setTimeout> | null = null;
const LOGO_OPACITY_DEBOUNCE_MS = 400;

export const useProjectStore = create<ProjectStore>((set, get) => ({
  ...initialState,

  setName: (name) => {
    set({ name });
    const { id } = get();
    if (!id) return;
    fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }).catch((err) => console.error("Failed to persist project name:", err));
  },
  setVideoUrl: (videoUrl) => set({ videoUrl }),
  setStatus: (status) => set((s) => ({ status, error: status === "error" ? s.error : null })),
  setError: (error) => set({ error, status: "error" }),

  setFilterId: (filterId) => {
    set({ filterId });
    const { id } = get();
    if (!id) return;
    fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filterId }),
    }).catch((err) => console.error("Failed to persist filter:", err));
  },

  setProperties: (properties) => {
    set({ properties });
    const { id } = get();
    if (!id) return;
    if (propertiesDebounceTimer) clearTimeout(propertiesDebounceTimer);
    propertiesDebounceTimer = setTimeout(() => {
      fetch(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ properties }),
      }).catch((err) => console.error("Failed to persist video properties:", err));
    }, PROPERTIES_DEBOUNCE_MS);
  },

  setAudioSettings: (audioSettings) => {
    set({ audioSettings });
    const { id } = get();
    if (!id) return;
    fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audioSettings }),
    }).catch((err) => console.error("Failed to persist audio settings:", err));
  },

  setLogoUrl: (logoUrl) => set({ logoUrl }),

  setLogoPosition: (logoPosition) => {
    set({ logoPosition });
    const { id } = get();
    if (!id) return;
    fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ logoPosition }),
    }).catch((err) => console.error("Failed to persist logo position:", err));
  },

  setLogoPadding: (logoPaddingX, logoPaddingY) => {
    set({ logoPaddingX, logoPaddingY });
    const { id } = get();
    if (!id) return;
    if (logoPaddingDebounceTimer) clearTimeout(logoPaddingDebounceTimer);
    logoPaddingDebounceTimer = setTimeout(() => {
      fetch(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoPaddingX, logoPaddingY }),
      }).catch((err) => console.error("Failed to persist logo padding:", err));
    }, LOGO_PADDING_DEBOUNCE_MS);
  },

  setLogoOpacity: (logoOpacity) => {
    set({ logoOpacity });
    const { id } = get();
    if (!id) return;
    if (logoOpacityDebounceTimer) clearTimeout(logoOpacityDebounceTimer);
    logoOpacityDebounceTimer = setTimeout(() => {
      fetch(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoOpacity }),
      }).catch((err) => console.error("Failed to persist logo opacity:", err));
    }, LOGO_OPACITY_DEBOUNCE_MS);
  },

  setDuration: (duration) => {
    const { id } = get();
    if (!id) return;
    fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duration }),
    }).catch((err) => console.error("Failed to persist duration:", err));
  },

  hydrate: (project) =>
    set({
      id: project.id,
      name: project.name,
      filterId: project.filterId,
      properties: project.properties ?? DEFAULT_VIDEO_PROPERTIES,
      audioSettings: project.audioSettings ?? DEFAULT_AUDIO_SETTINGS,
      logoPosition: project.logoPosition,
      logoPaddingX: project.logoPaddingX,
      logoPaddingY: project.logoPaddingY,
      logoOpacity: project.logoOpacity,
      videoUrl: project.videoUrl,
      audioUrl: project.audioUrl,
      logoUrl: project.logoUrl,
      status: "ready",
      error: null,
    }),

  reset: () => set(initialState),
}));
