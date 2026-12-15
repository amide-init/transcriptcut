---
layout: home

hero:
  name: transcriptcut
  text: Edit video by editing its transcript
  tagline: >-
    If you can edit a document, you can edit your podcast. Select words,
    press Backspace, and that part of the video is gone. Then get clean
    audio, chapters, show notes and Shorts from the same project. Free,
    open source, and it runs on your own machine.
  # The hero shows the promo video from YouTube (.vitepress/theme/HeroVideo.vue);
  # this image keeps the hero's image column and is its thumbnail.
  image:
    src: /promo-poster.jpg
    alt: transcriptcut promo video
  actions:
    - theme: brand
      text: Get Started
      link: /guide/getting-started
    - theme: alt
      text: Podcast Workflow
      link: /guide/podcasting
    - theme: alt
      text: See Screenshots
      link: /screenshots
    - theme: alt
      text: View on GitHub
      link: https://github.com/amide-init/transcriptcut

features:
  - icon: 📝
    title: Edit it like a doc
    details: >-
      Click, select, Backspace. The transcript reads in paragraphs, cut
      text folds out of the way, and long pauses show right in the text.
      Every cut is exact to the word, with full undo.
  - icon: ✨
    title: One-click cleanup
    details: >-
      Find filler words, stutters, long pauses, repeated takes, and
      "sorry, let me say that again" moments. Review each suggestion,
      or remove them all at once. Nothing is cut until you say so.
  - icon: 🎙️
    title: Made for long, multi-speaker episodes
    details: >-
      Multi-GB uploads, or several recordings joined in order. Background
      transcription with progress, a smooth 720p editing proxy, and speaker
      detection with one-click rename.
  - icon: 🔊
    title: Podcast-ready audio
    details: >-
      Hit -16 or -14 LUFS, reduce noise, level a quiet guest against a
      loud host, remove rumble. Preview 15 seconds before and after, then
      bake it into the export.
  - icon: 📚
    title: Chapters, show notes, MP3
    details: >-
      AI chapters built into every MP4 and MP3 export and copyable as
      YouTube timestamps, editable show notes and title ideas, and an
      export speed control (up to 2×, pitch kept) for a snappier episode.
  - icon: 📱
    title: Shorts from the same edit
    details: >-
      AI finds the episode's best standalone moments. Render them as
      9:16 clips with big word-by-word captions and a crop you position on
      the video.
  - icon: 🎯
    title: Scoped AI actions, not a chat bar
    details: >-
      Every AI step is a button you press. Models only point at words
      and sentences; the times always come from the transcript, and every
      pick is checked. No open-ended "ask the AI to edit this" box.
  - icon: 🖥️
    title: Runs entirely on your machine
    details: >-
      Your videos stay on your disk. SQLite, local files and FFmpeg do
      the work. The only outside calls go to OpenAI, with your own key,
      for transcription and the AI buttons.
  - icon: 🎞️
    title: Zoomable timeline + waveform
    details: >-
      Frame thumbnails and a live waveform that get denser as you zoom in,
      not just stretched pixels.
  - icon: 🎨
    title: Captions that match the preview
    details: >-
      A dozen caption presets, word-by-word highlights, color filters and
      a logo overlay. The fonts ship with the app, so what you see is
      exactly what you export.
  - icon: 🔒
    title: No accounts, by design
    details: >-
      v1 is a single local user. That's a deliberate simplicity choice for
      a self-hosted tool, not a gap — see the security guide before
      exposing it beyond your own machine.
---

## Why edit the transcript?

Most video editors make you scrub back and forth on a timeline to find
the bit you want to cut. transcriptcut flips that around. Just read
what was said, delete what you don't want, and the video follows.

```text
Transcript:  Hello everyone, um basically today we are learning AI.
                             ‾‾‾‾‾‾‾‾‾‾‾‾ you delete this
                                  ↓
Timeline:    a cut lands exactly where "um" starts and "basically" ends
```

Every word carries its own timestamp from Whisper, so cuts are exact,
not "somewhere in that sentence". See
[Editing Workflow](/guide/editing-workflow) for the details.

<div class="vp-doc" style="margin-top: 2rem;">

## Cleanup suggestions, right in the transcript

</div>

<a href="/screenshots" style="display:block;margin-top:1rem;">
  <img src="/screenshots/ai-tools-panel.png" alt="AI tools panel with cleanup suggestions, flagged words highlighted in the transcript" style="width:100%;border-radius:12px;border:1px solid var(--vp-c-divider);box-shadow:var(--vp-shadow-3);"/>
</a>

<p style="margin-top:0.75rem;"><a href="/screenshots">See more screenshots →</a></p>

<style>
/* The default hero image slot is sized/masked for a small square logo.
   transcriptcut's hero is the promo video (HeroVideo.vue), so give it
   room and drop the circular glow behind it. */
.VPHero .image {
  /* Default negative margins are calibrated to the old fixed-height
     logo slot; with a full-width screenshot (much taller) they pull
     the image up into the heading text instead. */
  margin: 24px 0 16px !important;
}
@media (min-width: 960px) {
  .VPHero .image {
    margin: 0 0 0 24px !important;
  }
}
.VPHero .image-container {
  width: 100% !important;
  max-width: 720px !important;
  height: auto !important;
  transform: none !important;
}
.VPHero .image-bg {
  display: none !important;
}
.VPHero .image-src {
  position: static !important;
  top: auto !important;
  left: auto !important;
  transform: none !important;
  width: 100% !important;
  max-width: 100% !important;
  max-height: none !important;
  height: auto !important;
  border-radius: 12px;
  border: 1px solid var(--vp-c-divider);
  box-shadow: var(--vp-shadow-3);
}
</style>
