"use client";

import { useEffect } from "react";
import { useProjectStore } from "@/stores/project-store";
import { useTranscriptStore } from "@/stores/transcript-store";
import { useTimelineStore } from "@/stores/timeline-store";
import { useCaptionStyleStore } from "@/stores/caption-style-store";
import { useMediaStore } from "@/stores/media-store";
import { usePlayerStore } from "@/stores/player-store";
import { EditorLayout } from "@/components/editor/EditorLayout";
import type { Transcript } from "@transcriptcut/shared/types/transcript";
import type { EditOperation } from "@transcriptcut/shared/types/edit-operation";
import type { CaptionStyle } from "@transcriptcut/shared/captions/style";
import type { VideoProperties } from "@transcriptcut/shared/types/video-properties";
import type { AudioSettings } from "@transcriptcut/shared/types/audio-settings";
import type { LogoPosition } from "@/lib/video/logo";
import { toPlaybackSpeed } from "@transcriptcut/shared/timeline/speed";

type HydrateProject = {
  id: string;
  name: string;
  filterId: string;
  burnInCaptions: boolean;
  captionStyle: CaptionStyle | null;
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
};

/** Loads a project fetched server-side into the client stores, then renders the editor. */
export function EditorHydrator({
  project,
  transcript,
  operations,
}: {
  project: HydrateProject;
  transcript: Transcript | null;
  operations: EditOperation[];
}) {
  const hydrateProject = useProjectStore((s) => s.hydrate);
  const setTranscript = useTranscriptStore((s) => s.setTranscript);
  const hydrateTimeline = useTimelineStore((s) => s.hydrate);
  const hydrateCaptionStyle = useCaptionStyleStore((s) => s.hydrate);
  const loadMedia = useMediaStore((s) => s.load);

  useEffect(() => {
    hydrateProject(project);
    // The preview starts at the export speed, so it plays what will ship.
    usePlayerStore.getState().setPlaybackRate(toPlaybackSpeed(project.speed));
    setTranscript(transcript);
    hydrateTimeline(project.id, operations);
    hydrateCaptionStyle(project.id, project.burnInCaptions, project.captionStyle);
    void loadMedia(project.id);
    // Only re-hydrate when navigating to a different project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  if (!project.videoUrl) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-muted-foreground">
        No video uploaded for this project yet.
      </div>
    );
  }

  return <EditorLayout videoUrl={project.videoUrl} />;
}
