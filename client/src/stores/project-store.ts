import { create } from "zustand";
import { debounced, saveProject } from "@/lib/api";
import { DEFAULT_VIDEO_PROPERTIES, type VideoProperties } from "@transcriptcut/shared/types/video-properties";
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from "@transcriptcut/shared/types/audio-settings";
import {
  DEFAULT_LOGO_OPACITY,
  DEFAULT_LOGO_PADDING_PERCENT,
  DEFAULT_LOGO_POSITION,
  type LogoPosition,
} from "@/lib/video/logo";
import { toPlaybackSpeed, type PlaybackSpeed } from "@transcriptcut/shared/timeline/speed";
import { usePlayerStore } from "@/stores/player-store";

export type ProjectStatus = "empty" | "creating" | "uploading" | "joining" | "transcribing" | "ready" | "error";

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
  /** Export speed (shared/src/timeline/speed.ts): the whole export plays this much faster. */
  speed: PlaybackSpeed;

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
  /** Updates local state and persists; the preview's own speed follows it. */
  setSpeed: (speed: PlaybackSpeed) => void;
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
    speed: number;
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
  speed: 1 as PlaybackSpeed,
};

/** Sliders save once they settle rather than on every step of a drag. */
const SLIDER_SAVE_DELAY_MS = 400;
const slidersSaveLater = (what: string) =>
  debounced(SLIDER_SAVE_DELAY_MS, (id: string, changes: Record<string, unknown>) => saveProject(id, changes, what));
const propertiesSaveLater = slidersSaveLater("video properties");
const logoPaddingSaveLater = slidersSaveLater("logo padding");
const logoOpacitySaveLater = slidersSaveLater("logo opacity");

export const useProjectStore = create<ProjectStore>((set, get) => ({
  ...initialState,

  setName: (name) => {
    set({ name });
    const { id } = get();
    if (!id) return;
    saveProject(id, { name }, "project name");
  },
  setVideoUrl: (videoUrl) => set({ videoUrl }),
  setStatus: (status) => set((s) => ({ status, error: status === "error" ? s.error : null })),
  setError: (error) => set({ error, status: "error" }),

  setFilterId: (filterId) => {
    set({ filterId });
    const { id } = get();
    if (!id) return;
    saveProject(id, { filterId }, "filter");
  },

  setProperties: (properties) => {
    set({ properties });
    const { id } = get();
    if (!id) return;
    propertiesSaveLater(id, { properties });
  },

  setAudioSettings: (audioSettings) => {
    set({ audioSettings });
    const { id } = get();
    if (!id) return;
    saveProject(id, { audioSettings }, "audio settings");
  },

  setLogoUrl: (logoUrl) => set({ logoUrl }),

  setLogoPosition: (logoPosition) => {
    set({ logoPosition });
    const { id } = get();
    if (!id) return;
    saveProject(id, { logoPosition }, "logo position");
  },

  setLogoPadding: (logoPaddingX, logoPaddingY) => {
    set({ logoPaddingX, logoPaddingY });
    const { id } = get();
    if (!id) return;
    logoPaddingSaveLater(id, { logoPaddingX, logoPaddingY });
  },

  setLogoOpacity: (logoOpacity) => {
    set({ logoOpacity });
    const { id } = get();
    if (!id) return;
    logoOpacitySaveLater(id, { logoOpacity });
  },

  setSpeed: (speed) => {
    set({ speed });
    usePlayerStore.getState().setPlaybackRate(speed);
    const { id } = get();
    if (!id) return;
    saveProject(id, { speed }, "export speed");
  },

  setDuration: (duration) => {
    const { id } = get();
    if (!id) return;
    saveProject(id, { duration }, "duration");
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
      speed: toPlaybackSpeed(project.speed),
      videoUrl: project.videoUrl,
      audioUrl: project.audioUrl,
      logoUrl: project.logoUrl,
      status: "ready",
      error: null,
    }),

  reset: () => set(initialState),
}));
