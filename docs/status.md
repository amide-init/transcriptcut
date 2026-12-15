# Status

Here's what works today. For the very latest, check the
[issue tracker](https://github.com/amide-init/transcriptcut/issues) and
the [commit history](https://github.com/amide-init/transcriptcut/commits/main).

## The core loop works end to end

Create a project, upload one video (or several, joined in order), and
it's transcribed automatically with a timestamp on every word. Then edit
the transcript like a document: select, press Backspace, and that part
of the video is cut. The cut shows on the timeline and is skipped in
playback. Undo, redo, and restoring any single cut all work.

The timeline shows zoomable frame thumbnails and a live waveform, both
getting more detailed as you zoom in.

## Editing

| Feature | Notes |
| --- | --- |
| Document-style transcript | Cursor, drag or Shift+arrow selection, Backspace to cut. Paragraphs, folded "N words deleted" chips, a hide-deleted toggle, search, and a view that follows playback. |
| Inline pauses | Pauses of 1s or more show in the text; click to shorten one to 0.3s. |
| AI cleanup | Filler words and stutters, long pauses, repeated takes, and mistakes and swearing, reviewed one at a time or all at once. "Clean up all" runs everything; each paragraph has its own ✨ button. |
| Undo | Every edit, including bulk ones, is one undo step (⌘Z / ⇧⌘Z). |

## Podcast features

| Feature | Notes |
| --- | --- |
| Long episodes | Uploads up to 10 GB; background transcription in ~10-minute chunks with progress; 720p editing proxy for large sources. |
| Several recordings | Start a project from up to 20 videos, put in order and joined (losslessly when they match). |
| Speaker detection | One button; rename a speaker everywhere; cut or restore everything one person said. Similar voices can merge. |
| Audio cleanup | -16 / -14 LUFS loudness targets, noise reduction, speaker leveling, rumble filter, 15-second before/after preview. |
| Publishing | AI chapters (built into MP4/MP3 exports, copyable for YouTube), AI show notes and title ideas, TXT/Markdown transcript, MP3/WAV export. |
| Export speed | 1× to 2× with pitch kept; chapters, subtitles and transcript times adjust to match. |
| Render progress | Progress bar, current stage and time left on exports and clips. |
| Clips / Shorts | AI highlight picks or clips from a transcript selection; 9:16, 1:1 or 16:9 with a positionable crop and Shorts-style captions. |
| Scenes | Split by hand, from chapters, or from AI suggestions (reviewed first, snapped to detected camera cuts); rename, cut or merge whole scenes. |
| Title cards | Intro, chapter, quote and outro cards, previewed live and rendered into exports; captions and chapters account for their time. |
| Transitions | Dips to black/white, crossfades into cards, episode fade in/out; never shift timing. |
| B-roll | Media library of images and clips; cover a transcript selection full screen or picture-in-picture; follows cuts. |

See the [Podcast Workflow](/guide/podcasting) guide for how they fit
together.

## Look and feel

| Tab | Notes |
| --- | --- |
| Captions | 12 presets plus font, size, bold, capitals, outline, background box, word highlight and position. Bundled fonts, so the preview matches the export. SRT / VTT download. |
| Filters | A drawer of color presets. |
| Settings | Manual saturation / temperature / tint / exposure / contrast / highlights / shadows sliders. |
| Elements | A logo/watermark overlay (position, padding, opacity). |

Export renders the final MP4 (or MP3/WAV) with every effect above baked
in. The preview and the export share the same math (in the `shared/`
package), and it's unit-tested so the two can't quietly drift apart.
That has happened before; see the issue tracker's closed bugs.

## Under the hood

- Local storage: SQLite via Prisma, plus files on disk. Database
  upgrades apply themselves at startup.
- Tests: deterministic Vitest unit tests (client, server and shared),
  run on every PR in CI. There's no end-to-end/UI test suite yet. Help
  is welcome!

## No accounts

There's no login. v1 is a single local user by design, not a gap to
fill. Read [Security & Self-Hosting](/guide/security) before exposing it
to a public or shared network.
