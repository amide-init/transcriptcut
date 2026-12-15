# CLAUDE.md

## Project: AI Video Editor MVP

Build a web-based, AI-powered video editor inspired by Descript.

The core product idea is:

> **Edit video by editing its transcript and by giving natural-language commands to an AI editor.**

The MVP should prioritize a reliable transcript ↔ video editing workflow over advanced visual effects.

This project is **local-first and open source**. It runs entirely on your
own machine — no cloud account, no vendor sign-up, no bill — with a single
`pnpm install && pnpm run dev`. The only external dependency is an LLM
provider API key (for transcription and AI editing), used purely for
inference calls, never for storage. See section 13 for the full
architecture rationale.

---

# 1. Product Goal

Users should be able to:

1. Create a video project.
2. Upload a video.
3. Automatically transcribe the video.
4. View the video and transcript side-by-side.
5. Edit/delete transcript sections.
6. Automatically reflect transcript edits on the video timeline.
7. Give natural-language editing commands.
8. Let AI convert commands into structured edit operations.
9. Preview the result.
10. Render/export the final video.

Example:

> Remove the first 30 seconds.

AI produces:

```json
{
  "operations": [
    {
      "type": "trim",
      "start": 0,
      "end": 30
    }
  ]
}
```

Another example:

> Remove all filler words.

AI identifies filler words from the transcript and creates corresponding cut operations.

---

# 2. MVP Scope

## Must Have

### Accounts

No accounts, no login screen. v1 is a single local user — whoever runs the
app owns every project on that machine. This is a deliberate simplicity
choice for a self-hosted OSS tool, not an oversight; see section 18 for
what that does and doesn't mean for security, and section 17 for how the
schema stays ready for multi-user support later without a rewrite.

### Projects

* Create project
* Rename project
* Delete project
* List projects

### Video Upload

* Upload video to local filesystem storage
* Display upload progress
* Store video metadata

### Transcription

* Extract/process audio
* Speech-to-text
* Store transcript
* Store sentence/word timestamps

### Video Editor

Desktop-first editor containing:

```text
┌─────────────────────────────────────────────────────┐
│                    Video Preview                    │
├──────────────────────────┬──────────────────────────┤
│                          │                          │
│                          │       Transcript         │
│          Video           │                          │
│                          │  Hello everyone...       │
│                          │  Today we are going...   │
│                          │                          │
├──────────────────────────┴──────────────────────────┤
│                    Timeline                         │
│                                                    │
│  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  │
└─────────────────────────────────────────────────────┘
```

### Transcript Editing

Users can:

* select text
* delete text
* delete a sentence
* delete a transcript segment
* jump from transcript → video timestamp
* jump from video → transcript timestamp

Deleting transcript content should create a corresponding video cut.

---

# 3. AI Editing

**Status: the free-text "Ask AI" command bar described below was built
(LangGraph Director/Editor/Validator pipeline, see sections 5-8), verified
end-to-end, then deliberately removed** -- an open text field that could
propose arbitrary edits to the project was decided against. AI-assisted
editing in this project now means specific, scoped actions the user
explicitly triggers (filler-word removal, silence removal), not an
open-ended chat interface. Sections 5-8 (the agent architecture) remain
as a record of that design. The one agent the app runs today is exactly
that more constrained case: the **cleanup agent** (`server/src/lib/agents/cleanup`),
behind the "Find filler words", "Find long pauses", "Find repeats" and
"Find mistakes & swearing" buttons, with no free-text input. See "Cleanup agent" under section 12.

Provide an AI command interface.

Example commands:

```text
Remove the first 20 seconds.

Remove all filler words.

Remove the section where I talk about pricing.

Make this video shorter.

Remove long pauses.

Keep only the important parts.
```

The AI must NOT directly modify video files.

The AI produces structured edit operations.

---

# 4. Model Strategy

Use only two LLMs for editing in the MVP.

## GPT-4o-mini

Use for:

* intent classification
* simple editing commands
* transcript cleanup
* filler-word detection
* structured extraction
* simple transformations
* low-cost operations

## GPT-5.6 Luna

Use for:

* complex editing requests
* multi-step editing plans
* ambiguous requests
* selecting important sections
* reasoning across transcript/context
* complex AI Director behavior

### Model routing

```text
User request
     │
     ▼
GPT-4o-mini
     │
     ├── Simple / deterministic
     │        ↓
     │    Execute
     │
     └── Complex / ambiguous
              ↓
        GPT-5.6 Luna
              ↓
         Edit Plan
```

Do not use GPT-5.6 Luna for every request.

## Transcription model

Transcription is a separate concern from editing and isn't routed through
the GPT-4o-mini / GPT-5.6 Luna split above. Use OpenAI Whisper
(`whisper-1`, `verbose_json`, word + segment timestamp granularity) —
already implemented in `lib/ai/transcribe.ts`. Long episodes are handled
by `lib/ai/transcription-job.ts`: it extracts a mono 16kHz 32kbps speech
track, splits it into ~10-minute chunks at detected silences
(`lib/ai/chunking.ts`), transcribes the chunks in parallel, and merges them
back onto the source timeline, so source file size never hits Whisper's
25MB upload cap. Keep it behind a clear
service interface (per section 29) so the provider can be swapped later.

---

# 5. Agent Architecture

Use LangGraph.

Keep the MVP agent architecture small.

## Agents

### Director Agent

Responsible for understanding the user's request.

Input:

```text
User request
Project context
Transcript context
Current edit state
```

Output:

```text
Edit intent
Required operations
```

---

### Editor Agent

Converts the intent into structured editing operations.

Example:

```json
{
  "operations": [
    {
      "type": "cut",
      "start": 42.2,
      "end": 48.7,
      "reason": "Filler content"
    }
  ]
}
```

---

### Validator Agent

Validates the generated operations.

Check:

* timestamps are valid
* start < end
* timestamps are inside video duration
* operations do not produce invalid timeline state
* referenced assets exist
* operations are supported
* no impossible edit combinations

If invalid, return a structured error.

---

# 6. Agent Principle

## Agents reason. Tools execute.

Never allow an LLM to directly execute FFmpeg commands.

Correct:

```text
User
 ↓
LLM
 ↓
Edit Operations JSON
 ↓
Validation
 ↓
Application logic
 ↓
FFmpeg
```

Incorrect:

```text
User
 ↓
LLM
 ↓
raw shell command
 ↓
FFmpeg
```

All media operations must be deterministic and controlled by application code.

---

# 7. Tools Available to Agents

Create typed tools such as:

```typescript
searchTranscript()
getTranscriptSegment()
getProjectState()

createCut()
trimVideo()
splitClip()

removeFillerWords()
removeSilence()

createCaption()
getTimeline()

validateEditPlan()
createRenderJob()
```

Agents should only access tools that are necessary for their task.

---

# 8. Edit Operation Model

Create a common operation format.

Example:

```typescript
type EditOperation =
  | {
      type: "cut";
      start: number;
      end: number;
      reason?: string;
    }
  | {
      type: "trim";
      start: number;
      end: number;
    }
  | {
      type: "split";
      timestamp: number;
    }
  | {
      type: "caption";
      text: string;
      start: number;
      end: number;
    };
```

Operations must be:

* serializable
* deterministic
* validated
* undoable
* replayable

---

# 9. Timeline Model

The timeline is the source of truth for editing.

Example:

```typescript
type VideoProject = {
  id: string;
  name: string;
  duration: number;

  assets: Asset[];
  tracks: Track[];

  transcriptId?: string;

  createdAt: Timestamp;
  updatedAt: Timestamp;
};
```

No `userId` field for v1 — see section 2 (Accounts). If multi-user
self-hosting is ever added, it should be an additive column plus a
filter at the query layer, not a data-model rewrite.

```typescript
type Track = {
  id: string;
  type: "video" | "audio" | "subtitle";
  clips: Clip[];
};
```

```typescript
type Clip = {
  id: string;
  assetId: string;

  sourceStart: number;
  sourceEnd: number;

  timelineStart: number;
  timelineEnd: number;
};
```

Never store only the final rendered video as the project state.

The project must be represented as editable operations/timeline state.

---

# 10. Transcript Model

Transcript must support word-level timestamps.

Example:

```typescript
type TranscriptWord = {
  id: string;
  text: string;
  start: number;
  end: number;
};
```

```typescript
type TranscriptSegment = {
  id: string;
  start: number;
  end: number;
  text: string;
  words: TranscriptWord[];
};
```

Example:

```json
{
  "text": "Hello everyone",
  "start": 10.42,
  "end": 11.92,
  "words": [
    {
      "text": "Hello",
      "start": 10.42,
      "end": 10.91
    },
    {
      "text": "everyone",
      "start": 10.95,
      "end": 11.92
    }
  ]
}
```

Word timestamps are critical because transcript edits must map accurately to video timestamps.

---

# 11. Transcript → Timeline

When a user deletes transcript text:

```text
Deleted words
      ↓
Find start/end timestamps
      ↓
Create cut operation
      ↓
Update timeline
      ↓
Preview video
```

Example:

```text
Transcript:

Hello everyone [DELETE] um basically [/DELETE]
today we are learning AI.
```

If:

```text
um = 12.42 - 12.71
basically = 12.75 - 13.31
```

Create:

```json
{
  "type": "cut",
  "start": 12.42,
  "end": 13.31
}
```

---

# 12. Video Processing

Use FFmpeg.

FFmpeg is responsible for actual rendering.

The application should generate a deterministic media-processing plan.

Example:

```text
Project
 ↓
Edit operations
 ↓
Media processing plan
 ↓
FFmpeg
 ↓
Output MP4
```

Do not expose shell execution to users.

Sanitize and validate all FFmpeg parameters — this matters even more
locally than it would behind a cloud API, since FFmpeg now runs as a
child process on the same machine as everything else (see section 18).

---

## Cleanup agent (filler words, long pauses, repeated takes)

A LangGraph `StateGraph` (`lib/agents/cleanup/graph.ts`) on **`gpt-6-luna`**
(`CLEANUP_MODEL`), run as a `cleanup` TranscriptionJob
(`POST /cleanup {tasks}` -> 202, poll `GET /cleanup/:jobId`, since a model
call can outlast a request). Nodes: `discoverHabits` (model: names up to 10
verbal tics this speaker repeats, beyond the built-in list) -> `scan`
(code: `lib/ai/filler-words.ts#findFillerCandidates` and
`candidates.ts#findPauseCandidates` over speech not already cut) ->
`judgeFillers`, `judgePauses` and `judgeRepeats` in parallel (model,
at most 6 calls in flight: confirm filler candidates by key, 80 per call;
each pause is remove, shorten -- leaving 0.5s -- or keep, for a deliberate
beat; repeats below) -> `validate` (code: unknown keys dropped,
every word id and time taken from the transcript, never from the model).
The scan also sends **stutters and restarts** (the same 1-4 words said
twice within 4s, `filler-words.ts#restartLength`) to the filler judge,
marking the first take, and adds **audio silences** (silencedetect on the
speech track, `job.ts#speechSilences`) that Whisper's stretched word
timings hide, when no whole word sits inside them. Whisper is prompted
with a disfluent sample (`transcribe.ts#DISFLUENT_PROMPT`) so it keeps
"um"/"uh" instead of writing clean prose.
The result is a proposal: the editor lists and highlights it, and each
item (or all of them) is removed as ordinary cuts or kept. Gaps are measured on the whole transcript, and
one a cut already touches isn't judged.

**Unwanted stretches** (`judgeUnwanted`, `unwanted.ts`): the model reads
the editor's paragraphs (`groupIntoParagraphs`, cut words left out) with
every word numbered, ~600 words per call, and returns (paragraph, first
word, last word, category) for mistakes -- an apology or restart aimed at
the recording plus the botched words it abandons, never the retake --,
talk about the recording itself, and profanity. Code maps the numbers to
words, drops picks out of range or over 40 words, and merges overlaps.
A run can take a `range` (a paragraph's ✨ button in the transcript runs
fillers + unwanted on just that paragraph and merges the result into the
lists; its −N pill cuts them as one undo step); a ranged run skips habit
discovery.

**Repeated takes** are sentences (`splitIntoSentences`, live words only)
that say the same thing -- same meaning, not necessarily the same words
-- starting within `REPEAT_WINDOW_SECONDS` (90s) of each other. The model
sees overlapping 180s stretches one window apart (`repeats.ts#repeatWindows`),
so every close pair is shown together once, and returns groups of sentence
numbers plus the take to keep (the most complete; the last when equal).
`mergeRepeatGroups` joins groups across stretches, keeps the latest kept
take when stretches disagree, and never cuts a sentence more than 90s
from the kept one, whatever the model said.

LangChain sends LangSmith traces
only if `LANGSMITH_TRACING` is set (section 24).

## Podcast audio cleanup

Per-project `AudioSettings` (`server/src/types/audio-settings.ts`, stored as
`Project.audioSettingsJson`): loudness target (off / -16 / -14 LUFS), noise
reduction (afftdn), speaker leveling (dynaudnorm) and an 80Hz high-pass.
Enums/booleans only, mapped to fixed filter strings in
`lib/ffmpeg/audio-filters.ts`. Loudness is set by measured gain + a peak
limiter at -2 dBTP, not loudnorm's linear mode (which silently falls back
to dynamic mode and undershoots on peaky speech); `render-job.ts#resolveLoudnessGain`
measures and corrects with secant steps. Defaults are all off, so exports
are unchanged unless a user opts in.

## Podcast publishing

`PublishingMeta` (one per project) holds AI-generated, user-editable
chapters and show notes (`server/src/types/publishing.ts`). The model
(gpt-4o-mini) only returns text and *sentence indices* -- chapter starts
come from those sentences' own timestamps, never from a time the model
wrote. Chapters are stored in **source** time and mapped onto the edited
timeline when shown or exported (`lib/publishing/chapters.ts`), so later
cuts don't strand them. Every export (MP4, and MP3 at 44.1kHz/192k) embeds
the episode title and chapters via a generated FFMETADATA file; WAV can't
hold chapters. AI output never changes the edit.

## Speaker detection

An explicit "Detect speakers" action, not part of transcription: the
diarization model (`gpt-4o-transcribe-diarize`, behind `lib/ai/diarize.ts`)
runs at about half real time. It returns speaker-labeled spans but no word
timings, so Whisper stays the source of truth for words; diarization only
decides who said each word (`lib/ai/speakers.ts#assignSpeakers`), splitting
segments where the speaker changes. Labels are only consistent within one
API call, so `lib/ai/diarization-job.ts` keeps them consistent across
~10-minute chunks two ways: reference clips of the first chunk's voices
(`known_speaker_names`), and a 45s overlap between chunks used to match any
label the references missed. Results land in the existing `segment.speaker`
field ("Speaker 1", ...), so captions, exports and show notes use them with
no changes. Cutting a speaker is ordinary cut operations. Known limit:
similar-sounding voices can merge into one speaker.

## Clips / Shorts

`Clip` rows are source-time ranges with an aspect (9:16, 1:1, 16:9), a
horizontal crop position and a captions toggle. "Find highlights" is the
one feature routed to GPT-5.6 Luna (`gpt-5.6-luna`, section 4: selecting
important sections); like chapters, the model returns sentence indices,
never times, and `lib/clips/clips.ts#highlightsFromPicks` enforces length
(15-90s), whole sentences and no overlaps. A clip renders through the
normal export as the project **plus two extra cuts** (everything before
and after it), so the project's own edits and audio cleanup apply inside
it; `plan/` then crops/scales to the clip frame, and captions are
re-cut into 3-4 word Shorts cues laid out for that frame (the ASS script
resolution must match the output aspect, or libass stretches glyphs).

## Scenes and title cards

Scenes are derived, never stored: the ranges between `split` operations
(`lib/timeline/scenes.ts`); a split at exactly 0 only names the first
scene. New splits snap to the middle of a gap between words.

A `card` operation inserts a full-screen title card (template, title,
subtitle, 1-10s, solid color) before the content at its source time `at`
-- a scene start, 0 for an intro, the duration for an outro. Cards add
time that isn't in the source, so there are three clocks: source, edited
(cuts removed, `cuts.ts`) and **program** (edited plus cards,
`shared/src/timeline/program.ts`, used by both client and server). Code that already
works in edited time (captions, chapters, transcript export) shifts into
program time through `editedToProgramTime`, so cuts and cards compose
without knowing about each other. A card whose whole scene is cut is
dropped with it. Clips skip cards.

Rendering: each card is an ffmpeg `color` source at the source's size and
frame rate, joined with the same xfade chain as cuts; all card text is
one generated `.ass` file (`lib/cards/ass.ts`) burned in over the program
before captions and the logo. User text only ever reaches ffmpeg inside
that file, and the API refuses braces, backslashes and control
characters. The preview can't insert frames into a `<video>`, so
`useCardPlayback.ts` pauses the video where a card plays, shows
`CardPreview` (same layout percentages, `lib/cards/layout.ts`) on its own
clock, then resumes.

A `transition` operation styles the join into the scene starting at its
`at` (both joins around that scene's card, if it has one): dip to black,
dip to white, or crossfade (only with a card -- between two stretches of
footage that follow each other in the source it shows nothing, so it
falls back to a cut). At 0 it fades the episode in, at the end it fades
it out. **Transitions never change the program's length**, so captions
and chapters need no adjusting: a dip fades each side's own edge
(`fade`/`afade`, audio capped at 0.3s next to speech) and keeps the
usual join, and a crossfade's overlap is added to the card's rendered
length (`plan/layout.ts#layoutProgram`). The preview draws them with
`TransitionOverlay` from the pure `transition-look.ts`, on its own
animation-frame loop; audio fades aren't previewed.

**Scene padding**: a `pad` operation (`at` = a scene start, `size`
2-25% per side, `color` '#RRGGBB') shrinks that scene's footage and
centres it on a solid border; the output size never changes. Scenes are
matched and the latest pad wins like transitions
(`program.ts#placePads`); a padded scene's edges become ordinary cut
joins in the program, so its length doesn't change either. Rendered per
segment after the grade (`plan/video.ts#buildPadFilter`: scale, then `pad`
back to the source size, so xfade inputs still match); card, B-roll,
caption and logo layers are unaffected, and clips skip it. Merging a
scene removes its padding. The preview (`PaddingLayer`) scales the
`<video>` over the border color on its own animation-frame loop.

In the transcript, clicking a word sets a cursor before it and `/`
starts a new scene there (`useEditorShortcuts`, via `gapBefore` +
`splitAt`); with no cursor `/` splits at the playhead like `S`.

**Scene suggestions** are explicit buttons that only ever propose:
"Suggest scenes" (gpt-4o-mini, sentence indices and titles only --
`lib/ai/scenes.ts`, validated by `lib/scenes/suggest.ts`: whole
sentences, the first scene at 0, at least 45s apart, boundaries in the
silence before a sentence) and "From chapters" (client-side, no AI).
Shot-change detection (`lib/ffmpeg/shots.ts`, a `shots` TranscriptionJob
storing its times in `resultJson`) scores frames at 320px wide; a
suggestion within 1.5s of a cut -- and not inside a word -- moves onto
it. The user reviews the list and Apply adds the kept splits (and
optional numbered chapter cards) as one undo step, renaming a split
already within 1s instead of adding a sliver.

**B-roll**: `media` assets (many per project, stored under a unique
prefix, with name/size/length columns) placed by `overlay` operations:
an asset shown from `start` to `end` in source time (so it follows cuts),
full screen (scaled to fill, cropped) or picture-in-picture (32% wide,
4% inset, a chosen corner). Placed on program time like captions
(`program.ts#placeOverlays`), composited as extra ffmpeg inputs after the
join and grade, before any clip reframe, card text, captions and logo --
an image looped for its slot, a video trimmed from its offset holding its
last frame. B-roll audio is never used. It plays in clips too.

**ffmpeg 9 xfade gotchas** (`plan/video.ts`, measured on 9.0.2): every segment
must be pinned to the source's frame rate with `fps=` (without it xfade
drops the start of each later segment), must not get a `settb` after
that (brings the bug back), and every segment but the last is padded
with `tpad` clone frames (a segment a frame short of its computed length
otherwise ends the whole chain at that join).

**Render memory** (measured on 9.0.2): every chain that reads the source
costs a fixed slice of memory for the whole render, so one chain per cut
got a 106-cut 1080p60 episode OOM-killed. Footage joined only by plain
cuts is one chain per *run* (`plan/layout.ts#videoRuns`: `select` the ranges,
`setpts` closes each gap, so the 30ms join overlap is a plain splice on
video); xfade only joins runs, cards and transitions. A join's overlap
never shortens the export: one side renders that much longer (a card, else
the footage before it, reading on into the source), so the file is exactly
the program length captions and chapters are timed against. Long `select`/
`setpts` sums are balanced trees -- ffmpeg's parser refuses a flat sum of
~100 terms. A video export also renders its audio first in its own pass
(float PCM in Matroska) and the encode only muxes it in: editing audio
in the video graph made ffmpeg hold GBs of decoded video; the export
came out byte-identical with the pass split out. A SIGKILLed ffmpeg is reported as likely out
of memory (`run.ts#describeFfmpegFailure`).
Audio uses the same runs: a run's stretches are spliced by one `concat`
with a half-overlap fade out/in at each join, and only runs (cards,
transitions) are joined by `acrossfade` -- a chain of one acrossfade per
cut costs ~n² (177 cuts: ~13 min per pass on a 45-min episode). The
render also cuts the audio **once** (`buildAudioEditArgs`, float PCM
`.edit.mka`); loudness measuring and the cleanup pass read that file
(`editedAudioPath`) instead of re-cutting the source each time.

**Export speed**: `Project.speed` (1 to 2 in 0.05 steps --
`shared/src/timeline/speed.ts`) plays the whole export faster with pitch
kept. It is the render's very last step (`setpts=PTS/s,fps=` after the
logo; `atempo` before the audio cleanup, so the limiter stays last), so
everything laid out on program time speeds up with the footage untouched.
Only times written into or beside the file are divided by it
(`outputTime`): FFMETADATA chapters, SRT/VTT, the transcript export and
the Publish panel's chapter times. The editor keeps working at 1x; the
player's own speed (`playerStore.playbackRate`, also used by B-roll and
the card clock) starts at the export speed and can be changed on its own.

**Caption styles**: `CaptionStyle` (`shared/src/captions/style.ts`)
holds only options both renderers draw identically -- font, size, bold,
capitals, text colour, outline width (none/thin/medium/thick) and colour,
an optional box (colour + opacity), word highlight and position -- and
`CAPTION_THEMES` are presets of those. Options added later default (in
`normalizeCaptionStyle` and the Zod schema) to the old look, so saved
projects don't change. Fonts are files, not names: Poppins, Anton, Bebas
Neue and Liberation (as Arial/Helvetica/Courier New) live in
`server/assets/fonts` (OFL), go to libass as `fontsdir` and to the browser
via `GET /api/fonts/:file` + `@font-face` in `globals.css`; the .ass names
the real family (`CAPTION_FONT_INFO.assFamily`) because Helvetica Bold
resolved to DejaVu through fontconfig. Verdana/Georgia/Impact stay valid
for old projects but aren't offered (Docker draws them with DejaVu). The
player and the Captions panel's preset thumbnails both draw with
`components/video-player/CaptionText.tsx`.

**Preview = export for captions and the logo.** Every caption burn-in is
a generated `.ass` file (`format.ts#toAssCaptions`) with PlayRes set to
the output frame, never SRT + `force_style` (ffmpeg turns an SRT into a
288-line script, so libass scaled `FontSize` 3.75x at 1080p). libass
sizes a font's whole line (OS/2 winAscent + winDescent), not the em as
CSS does: `style.ts#ASS_LINE_PER_EM` converts per font (measured on the
Docker image's Liberation/DejaVu fonts), and the preview uses the same
ratio as its line height. Shared constants set the outline
(`CAPTION_OUTLINE_PERCENT`, a doubled stroke painted under the fill in
CSS) and the box padding (`CAPTION_BOX_PADDING_EM`). The 70% black box is
its own `Box` layer under the outlined text: libass's BorderStyle 3 box
replaces the letters' outline (and takes **OutlineColour**, not
BackColour), so one style can't do both; `\xbord`/`\ybord` pad it. Card
text uses the same em conversion and greedy wrapping (`cards/ass.ts`).
Word highlight is one event per stretch of spoken words with inline
`\1c` colours, not karaoke `\k` (which keeps sung words lit). Lines
wrap greedily (`WrapStyle: 1`) at 90% of the width. In the player, every
layer sits in a box that is exactly the video frame (the aspect box
also holds the controls), stacked in the export's filter order --
footage and card backgrounds, dips/fades, B-roll, card text, captions,
logo (so a dip never darkens B-roll, card text, captions or the logo) -- and the logo's size comes from
`logo.ts#logoFrameFraction` against the video's own pixels, as ffmpeg's
scale does. Checked by rendering the same captions in headless Chrome
and libass: within ~5px on a 1920px frame.

---

# 13. Architecture (local-first)

No cloud account is required to run or develop this project.

The app is two local processes, not one: a Vite-built React SPA
(`client/`, no server-side rendering) and a Bun/Hono backend (`server/`)
that owns the database, filesystem, FFmpeg, and AI calls. `pnpm run dev`
from the repo root runs both together; in production the built client is
served as static files, optionally by the same Bun process
(`CLIENT_DIST_DIR`). This split — no server rendering, one deployable
backend unit with a clear entrypoint — keeps deployment simple; it's
still one machine, one data directory, no accounts.

* **Database:** SQLite via Prisma, using the `@prisma/adapter-libsql`
  driver adapter (chosen over `better-sqlite3` specifically to avoid
  native-binding packaging pain under Bun). Still a single file, no
  server process, no connection string to configure.
* **Storage:** the local filesystem, under a configurable data directory
  (see section 15).
* **Rendering:** FFmpeg, invoked as a local child process from the Bun
  backend (see section 14).
* **AI:** an LLM provider API key (OpenAI by default) for transcription and
  editing calls only — never for storage. Keep the provider behind a
  service interface (section 29) so it can be swapped.

Do not introduce Firebase, AWS, or GCP. If someone wants to deploy this
somewhere (a VPS, a container, a home server), that should work by
pointing the data directory at a persistent volume — no rewrite required.
Cloud-native scaling (managed Postgres, object storage, a real job queue)
is a legitimate future path (see section 29) but is not a v1 requirement,
and shouldn't be added speculatively.

---

# 14. Rendering Architecture

Do not perform long-running FFmpeg rendering inside the main API request.

Use:

```text
Frontend
   ↓
Hono API route (Bun)
   ↓
Create RenderJob row (SQLite, status: "queued")
   ↓
Kick off a local async render task
   ↓
FFmpeg (child process)
   ↓
Write output to local disk
   ↓
Update RenderJob row
   ↓
Frontend polls for status
```

Render status:

```typescript
type RenderStatus =
  | "queued"
  | "processing"
  | "completed"
  | "failed";
```

**Progress**: every ffmpeg pass of a render runs with `-progress pipe:1`,
and its output position over the expected output length (program length
/ export speed) becomes `RenderJob.progress` (0-1 across the passes, by
rough per-stage weights: loudness, audio, video -- `lib/jobs/render-progress.ts`)
plus the running `stage`. The GET route adds `secondsLeft`, estimated from
`startedAt`; the Export and clip buttons show it (`client/src/lib/render-progress.ts`).

For v1 (single local user, one render at a time is fine), an in-process
async task kicked off from the API route and tracked via the `RenderJob`
row is sufficient — there's no need for Pub/Sub, Cloud Run Jobs, or a
separate worker process. Only reach for a real job queue (e.g. a
SQLite-backed queue, or BullMQ + Redis) if concurrent renders become an
actual requirement, not preemptively.

---

# 15. Storage

Use the local filesystem, rooted at a configurable data directory (an env
var, e.g. `DATA_DIR`, defaulting to `./data`) so self-hosters can point it
at a mounted volume.

Recommended structure:

```text
data/
  projects/{projectId}/
    original/
    proxy/
    audio/
    thumbnails/
    renders/
```

No `users/{userId}/` prefix for v1 (see section 2). `data/` must be
gitignored — it holds user media, not source.

Original videos must never be overwritten.

Rendered outputs should be separate files.

---

# 16. Proxy Video

For MVP, support a proxy workflow if practical.

Example:

```text
Original 1080p/4K
       │
       ├── Original → local disk
       │
       └── Proxy → Editor
```

The editor should use the proxy where possible.

Final rendering should use the original media.

---

# 17. Database Schema (SQLite via Prisma)

Suggested Prisma models:

```text
Project

Asset          — belongs to Project

Transcript     — belongs to Project

EditOperation  — belongs to Project

RenderJob      — belongs to Project

TranscriptionJob — belongs to Project (background chunked transcription status/progress)
```

No `User` model, no ownership checks for v1 (see section 2) — every
project belongs to the one local user implicitly. Still key every table
by `projectId` with a foreign key and cascading delete, so the schema
stays relationally sound and an `ownerId` column could be added later
without restructuring anything.

---

# 18. Security

Even without accounts, this is still an app that runs FFmpeg and touches
the filesystem on the user's behalf — validate accordingly:

Never trust client-provided:

* project id (must exist, and resolve only to paths under the data directory)
* storage path (reject any path that escapes the data directory — no `..` traversal)
* render parameters

Specifically:

* Sanitize and validate all FFmpeg parameters — never interpolate
  user/AI-provided strings directly into a shell command (see section 6).
* Validate every file path against the configured data directory root
  before reading or writing.
* Never commit `.env` or API keys. This matters more, not less, for an
  OSS repo — contributors must never commit their own local
  `OPENAI_API_KEY`. Keep `.env*` gitignored and ship a `.env.example`.
* Never expose model API keys in the browser — API calls happen only in
  server-side route handlers.

**OSS self-hosting note:** v1 has no authentication (section 2). That's a
reasonable default for running the app on your own machine, and a real
risk if you expose it to a network beyond that — don't put the no-auth
version on the public internet or a shared network without adding real
authentication first.

---

# 19. Frontend State

Use Zustand for editor state.

Possible stores:

```text
useProjectStore
useTimelineStore
useTranscriptStore
usePlayerStore
useEditorHistoryStore
useAIStore
```

The editor should support:

* undo
* redo
* seek
* transcript selection
* clip selection
* play/pause
* timeline zoom

---

# 20. Undo / Redo

Every edit should be represented as an operation.

Example:

```text
Operation 1
Operation 2
Operation 3
```

Undo removes/reverts the latest operation.

Do not mutate the original video file for every edit.

---

# 21. API Design

Example endpoints:

```text
POST   /api/projects
GET    /api/projects
GET    /api/projects/:id

POST   /api/projects/:id/upload
POST   /api/projects/:id/upload/parts        (one of several videos for a new project; stored as a "part")
POST   /api/projects/:id/upload/join         ({partIds} in play order; 202 + jobId, joins them into the original)
GET    /api/projects/:id/upload/join/:jobId
POST   /api/projects/:id/transcribe          (202 + jobId; runs in the background)
GET    /api/projects/:id/transcribe/:jobId   (status + chunk progress)

GET    /api/projects/:id/video[?variant=proxy]
GET    /api/projects/:id/audio               (extracted speech track, for the waveform)

GET    /api/projects/:id/transcript

POST   /api/projects/:id/operations
DELETE /api/projects/:id/operations/:operationId

POST   /api/projects/:id/render                 (body: format mp4|mp3|wav, captions)
GET    /api/projects/:id/render/:jobId
POST   /api/projects/:id/render/audio-preview   (15s before/after sample of the audio settings)

GET    /api/projects/:id/publishing                 (chapters on the edited timeline + show notes)
POST   /api/projects/:id/publishing/chapters        (AI-generate)   PUT (save user edits)
POST   /api/projects/:id/publishing/show-notes      (AI-generate)   PUT (save user edits)
GET    /api/projects/:id/transcript/export?format=txt|md

POST   /api/projects/:id/speakers/detect         (202 + jobId; background speaker detection)
GET    /api/projects/:id/speakers/detect/:jobId
POST   /api/projects/:id/speakers/rename         ({from, to|null} on every segment)

GET    /api/projects/:id/clips
POST   /api/projects/:id/clips/highlights        (GPT-5.6 Luna picks; replaces earlier AI picks)
POST   /api/projects/:id/clips                   PATCH/DELETE /api/projects/:id/clips/:clipId
(render a clip: POST /api/projects/:id/render with {clipId})

GET    /api/projects/:id/media                    (media library: images and clips for B-roll)
POST   /api/projects/:id/media?filename=          (raw body, image/png|jpeg|webp or video/*; probed, refused if unreadable)
GET    /api/projects/:id/media/:assetId/file      DELETE /api/projects/:id/media/:assetId (409 while B-roll uses it)

POST   /api/projects/:id/scenes/shots            (202 + jobId; background shot-change detection)
GET    /api/projects/:id/scenes/shots            (latest detection)   GET /api/projects/:id/scenes/shots/:jobId
POST   /api/projects/:id/scenes/suggest          (gpt-4o-mini scene suggestions for review; never applied server-side)

POST   /api/projects/:id/cleanup                 ({tasks: ["fillers"|"pauses"|"repeats"|"unwanted"], range?}; 202 + jobId; cleanup agent, proposals only)
GET    /api/projects/:id/cleanup/:jobId          (status + CleanupResult: fillerWordIds, pauses, repeats, unwanted, habitPhrases)
```

(No `POST /api/projects/:id/ai/edit` — the free-text AI command bar this
would have backed was removed; see section 3's status note.)

`POST /api/projects/:id/upload` takes the raw video body (`Content-Type:
video/*`, filename via a `?filename=` query param), not
`multipart/form-data` — this lets the server stream the body straight to
disk (`Bun.write`) without buffering the whole upload in memory.

Use typed request/response schemas.

Prefer Zod.

---

# 22. AI Response Schema

Never accept arbitrary text as an edit plan.

Use structured output.

Example:

```typescript
const editPlanSchema = z.object({
  operations: z.array(
    z.object({
      type: z.enum([
        "cut",
        "trim",
        "split",
        "caption"
      ]),
      start: z.number().optional(),
      end: z.number().optional(),
      reason: z.string().optional()
    })
  )
});
```

Validate every model response.

---

# 23. Error Handling

AI failures must never corrupt the project.

If the model produces:

```text
invalid JSON
invalid timestamp
unsupported operation
```

do not apply the operation.

Return:

```json
{
  "success": false,
  "error": {
    "code": "INVALID_EDIT_PLAN",
    "message": "The requested edit could not be safely applied."
  }
}
```

---

# 24. Observability

LangSmith (or an equivalent) is useful for AI traces, but it's a
third-party SaaS — keep it **optional and opt-in**, disabled by default,
enabled via an env var. An OSS tool people self-host shouldn't silently
phone traces home.

When enabled, track:

* model used
* latency
* token usage
* input
* structured output
* validation failures
* tool calls
* retry count
* final result

The goal is to understand:

```text
cost
latency
quality
failure rate
```

for GPT-4o-mini vs GPT-5.6 Luna.

Do not log sensitive video/transcript content unnecessarily.

---

# 25. Testing

Prioritize deterministic tests.

## Unit tests

Test:

* timestamp conversion
* transcript mapping
* cut operations
* timeline operations
* edit-plan validation
* FFmpeg command generation

## AI tests

Create a fixed evaluation dataset:

```text
"Remove the first 10 seconds"
"Remove filler words"
"Cut the pricing section"
"Make this shorter"
"Remove everything after 5 minutes"
```

Check that the generated operations are valid.

AI output must never be considered correct merely because the model returned valid JSON.

---

# 26. MVP UI

Build only these screens (no login screen — the dashboard is the entry point):

### Dashboard

```text
Projects

[+ New Project]

Project A
Project B
Project C
```

### Editor

```text
┌──────────────────────────────────────────────┐
│ Project Name                     Export      │
├───────────────────────┬──────────────────────┤
│                       │                      │
│                       │ Transcript           │
│       Video           │                      │
│                       │ Hello everyone...    │
│                       │ Today we...          │
│                       │                      │
├───────────────────────┴──────────────────────┤
│ Timeline                                     │
│ ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  │
└──────────────────────────────────────────────┘
```

No free-text "Ask AI" bar (see section 3's status note) -- AI actions
(filler-word removal, silence removal) are explicit buttons in the
transcript/timeline panels, not an open text field.

Do not build a huge traditional Premiere/Final Cut-style editor initially.

The transcript is the primary editing interface.

---

# 27. MVP AI Features

Implement in this order:

### 1. Trim

```text
"Remove the first 30 seconds."
```

### 2. Transcript deletion

Delete transcript → delete corresponding video section.

### 3. Filler-word removal

Examples:

```text
um
uh
you know
basically
like
```

Do not blindly remove words such as "like" when they are semantically meaningful.

### 4. Silence removal

Detect long pauses and create cut operations.

### 5. Natural-language editing -- removed (see section 3's status note)

Built and verified, then deliberately removed in favor of scoped,
explicit AI actions instead of an open text field. Left here for
history; not part of the current app.

### 6. Export

Render final MP4.

---

# 28. Explicitly Out of MVP

Do NOT initially build:

* collaborative editing
* AI avatar
* voice cloning
* advanced color grading
* advanced transitions
* generative video
* AI-generated B-roll
* automatic social-media publishing
* complex animation system
* multi-user real-time editing
* mobile application
* GPU rendering
* full Descript feature parity

These can be added later.

---

# 29. Future AI Features

After MVP is stable:

```text
AI Director
    ↓
Understand entire video
    ↓
Identify important moments
    ↓
Create highlights
    ↓
Generate Shorts
    ↓
Generate captions
    ↓
Generate B-roll
    ↓
Generate title/description
```

Potential future integrations:

* AI video generation
* AI voice generation
* voice enhancement
* background removal
* speaker detection
* scene understanding
* automatic reframing
* multilingual dubbing

Keep these integrations behind clear service interfaces so providers can be changed later.

Potential future infrastructure (only if a real need appears — see
section 30):

* an optional Postgres backend, for anyone who outgrows SQLite
* an optional cloud storage backend (S3-compatible), for anyone who
  doesn't want to keep media on the local disk
* a real background job queue, if concurrent rendering becomes necessary

Keep these behind the same storage/queue interfaces the local
implementation uses, so they're additive rather than a migration.

---

# 30. Coding Principles

### Prefer simple architecture.

Do not introduce infrastructure without a concrete requirement.

### Type everything.

Use TypeScript throughout the application.

### Keep AI deterministic where possible.

Temperature should be low for structured editing tasks.

### Separate AI from execution.

LLMs produce plans.

Application code executes plans.

### Make operations reversible.

Every edit should support undo/redo.

### Keep rendering asynchronous.

Never block the API request on FFmpeg.

### Validate everything.

Validate:

* user input
* model output
* timestamps
* file paths (stay inside the data directory)
* rendering parameters

### Optimize for MVP.

A working transcript-based editor is more valuable than an unfinished full-featured video editor.

---

# 31. Repository Structure

Three packages in one pnpm workspace — `client/` (Vite + React, no server
rendering), `server/` (Bun + Hono, owns the database/filesystem/
FFmpeg/AI calls) and `shared/` (`@transcriptcut/shared`: pure TypeScript
both of them import, consumed as source with no build step):

```text
client/
├── index.html
├── vite.config.mts
└── src/
    ├── main.tsx, App.tsx          (entry, React Router root)
    ├── routes/                    (DashboardRoute, EditorRoute, NewProjectRoute, ...)
    ├── components/
    │   ├── editor/                (side panels: Captions, Audio, Clips, ...)
    │   ├── timeline/
    │   ├── transcript/
    │   ├── ui/                    (shadcn primitives + panel-controls.tsx)
    │   └── video-player/          (VideoPlayer: frame box + export-ordered layers)
    ├── lib/                       (client-only logic and hooks; api.ts, useJobPolling.ts)
    ├── types/
    └── stores/                    (Zustand: project, timeline, transcript, player, caption-style)

server/
├── prisma/
│   └── schema.prisma
└── src/
    ├── index.ts                   (Hono app entrypoint)
    ├── routes/                    (one file per resource, mounted under /api/projects)
    └── lib/
        ├── db/                    (Prisma client, @prisma/adapter-libsql; stored.ts decodes JSON columns)
        ├── jobs/                  (tracked-job.ts: queued -> processing -> completed/failed)
        ├── ai/                    (Whisper transcription, model calls, filler-word scan)
        ├── agents/                (LangGraph agents: cleanup/ -- filler words, long pauses, repeated takes)
        ├── ffmpeg/                (render-job.ts orchestrator, plan/ argv builder, execFile wrapper)
        ├── storage/               (local filesystem helpers)
        ├── validation/            (Zod request schemas)
        └── captions/, cards/, timeline/, ...  (server-only: .ass writers, ffmpeg glue)

shared/src/                        (imported as @transcriptcut/shared/<path>)
├── timeline/                      (cuts, program time, sentences)
├── captions/                      (caption styles + themes, cue generation)
├── cards/layout.ts, video/        (card layout, colour filters, properties, logo math)
└── types/                         (edit operations, transcript, clips, publishing, ...)
```

Anything the preview and the export must agree on (timing, caption and
card layout, logo placement) belongs in `shared/`, so there is one copy
and one set of tests. Keep it free of React, Node and Bun APIs.

Reuse before adding:

* **Client → server calls** go through `client/src/lib/api.ts` (`api.get/
  post/put/patch/del` unwrap the `{ success, error }` envelope and throw
  `ApiError` with the server's message; `saveProject` for background
  settings saves). Poll a background job with `useJobPolling` (or
  `waitForJob` outside React), never a hand-rolled timer.
* **Panel UI** uses `components/ui/panel-controls.tsx` (`PanelSection`,
  `Field`, `Slider`, `Switch`/`SwitchField`, `Segmented`, `Chip`,
  `Toggle`, `ColorSwatches`), so every panel looks the same.
* **Server routes and jobs** read stored JSON columns through
  `lib/db/stored.ts` and run background work through
  `lib/jobs/tracked-job.ts`; use `cutsOf` (shared) to pick out cuts.

`server/src/lib/agents/` holds the one agent the app runs, the cleanup
agent (section 12). The LangGraph Director/Editor/Validator pipeline
(sections 5–8) was built, verified, then deliberately removed per section
3's status note; treat those sections as a historical design record, not a
structure to scaffold. A new agent goes under `lib/agents/<name>/`, behind
an explicit button, with deterministic scan/validate nodes around the
model.

---

# 32. Definition of Done

The MVP is complete when a user can:

```text
Create project
  ↓
Upload a video
  ↓
Wait for transcription
  ↓
See video + transcript
  ↓
Delete transcript text
  ↓
See corresponding video section removed
  ↓
Click "Find filler words" (or "Find long pauses")
  ↓
Review flagged words
  ↓
Remove them
  ↓
Preview
  ↓
Export MP4
```

The entire workflow must work end-to-end, entirely locally, before adding
advanced AI features.

---

# 33. Core Product Principle

The product should feel like:

> **"I don't need to learn video editing. I can just tell the editor what I want."**

The traditional timeline remains available, but AI + transcript should be the primary interaction model.

Build the smallest reliable version of this experience first.

---

# 34. Commit Discipline (OSS)

This project is open source. Git history is public-facing documentation,
not just internal bookkeeping — treat every commit as something a
stranger will read, because eventually one will.

## Before every commit

* Run `git status` and review the actual diff (not just what you *meant*
  to change) before staging anything.
* Never commit `.env` files, API keys, tokens, or any other secret, even
  temporarily. Check by eye — don't rely on `.gitignore` alone to catch a
  mistake.
* Never commit `data/`, `node_modules/`, generated build output, or the
  SQLite database file. These are gitignored on purpose (section 15) —
  if one shows up as unstaged/untracked and you're not sure why, stop and
  find out before adding it.
* Never commit real user-uploaded video/audio/transcript content used for
  local testing. Test fixtures that do get committed must be synthetic
  (e.g. generated speech), never a real recording or real personal data.
* Make sure commit messages and code comments don't leak personal
  information — real names, email addresses, local machine paths, etc. —
  beyond what's already intentionally public in the repo.

## Shape of a commit

* Prefer several small, logically atomic commits over one large one — one
  commit per concern (schema, storage layer, API routes, frontend wiring,
  and so on), mirroring how the feature was actually built, the way a
  careful human contributor would submit a PR.
* Each commit message explains *why*, not just *what* — the diff already
  shows what changed; the message is for the part that isn't obvious from
  the code.
* Every commit should build and lint cleanly on its own. Don't commit a
  known-broken intermediate state, even if a later commit in the same
  batch fixes it.
* Never rewrite or force-push history that's already been pushed to
  `main`.

None of this is optional polish. For an OSS project, the commit history
is part of what contributors read to understand the codebase — treat it
with the same care as the code itself.

---

# 35. Web Only (no native app)

The app ships as the web setup only: `docker compose up` to run it, or
`pnpm run dev` to develop it. A Tauri-wrapped macOS
`.app` (and its CI release workflow) existed earlier and was deliberately
removed to keep the project to one supported setup; don't re-add native
packaging speculatively.

Two pieces that started with the Mac app stay, because they're useful to
any deployment:

* `server/src/lib/db/migrate.ts` applies pending Prisma migrations at
  server startup, so an existing data directory upgrades without the
  Prisma CLI.
* The OpenAI API key can be entered on first run through
  `client/src/routes/SetupRoute.tsx`, stored in `DATA_DIR/settings.json`
  (`server/src/lib/settings.ts`), which is checked before falling back to
  the root `.env`'s `OPENAI_API_KEY`.

## Docker

The run path is one container (`Dockerfile`, `compose.yaml` at the repo
root): a Node build stage installs the workspace, runs `prisma generate`,
builds the client and `pnpm deploy`s a production-only server; the
runtime is `oven/bun` running `src/index.ts`, serving the client from
`CLIENT_DIST_DIR` and keeping everything under `DATA_DIR=/data` (a named
volume). A fresh volume works because startup migrations build the
schema. Choices worth knowing before changing them:

* FFmpeg is the pinned static build `mwader/static-ffmpeg:9.0.2`, not
  Debian's (5.1): it has libass, and 9.0.2 is the version the xfade
  workarounds in section 12 were measured on.
* Caption and card fonts are bundled OFL files (`server/assets/fonts`,
  including Liberation for Arial/Helvetica/Courier New), which the
  browser loads too, so burned-in text matches the preview; Microsoft's
  core fonts aren't used (a build-time download with licensing caveats).
* compose publishes on `127.0.0.1` only, since there's no auth
  (section 18).
* There's one `.env`, at the repo root (`.env.example` documents it),
  shared by both setups: the dev server loads it with
  `bun --env-file=../.env` (Bun's own `.env` loading would look in
  `server/`), the Prisma CLI through `prisma7.config.ts`, and compose
  through `env_file`. compose pins the paths, port and FFmpeg binaries
  over it, since dev values (relative paths, a Homebrew `FFMPEG_PATH`)
  don't exist in the container.
