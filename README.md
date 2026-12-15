# transcriptcut

[![Release](https://img.shields.io/github/v/release/amide-init/transcriptcut)](https://github.com/amide-init/transcriptcut/releases/latest)

![transcriptcut editor: video preview, transcript with word-level cuts, and a frame-thumbnail timeline](docs/public/screenshots/hero.png)

Edit your video by editing its transcript. If you can edit a document,
you can edit your podcast: select words, press Backspace, and that part
of the video is gone.

transcriptcut is built for **video podcasts**. Long multi-speaker
episodes go in. Clean audio, chapters, show notes, an MP3 for your feed
and vertical Shorts come out. AI helps through clear buttons that
**suggest**, and you decide. There's no "ask the AI to edit this" chat box
(an early version had one; see `claude.md` section 3 for why it went).

**Free, open source and local-first.** It runs on your own machine with
your own OpenAI key, and your videos never leave your disk.

📖 **Docs:** https://transcriptcut.aamin.me/ (start with
[Getting Started](https://transcriptcut.aamin.me/guide/getting-started)
or the [Podcast Workflow](https://transcriptcut.aamin.me/guide/podcasting)).

## What it can do

**Edit like a document**

- Click, select (drag, double-click or Shift+arrows), press Backspace to
  cut. Every cut is exact to the word, shows on the timeline and is
  skipped in playback.
- The transcript reads in paragraphs. Long cuts fold into a
  "⋯ N words deleted" chip, deleted text can be hidden, and the view
  follows playback.
- Pauses over a second show right in the text (⏸ 2.4s). Click to
  shorten one.
- Zoomable timeline with frame thumbnails and a live waveform.
- Every edit, even bulk ones, is one undo step (**⌘Z** / **⇧⌘Z**).

**Let the AI do the tedious part**

- **Clean up all** finds filler words and stutters, long pauses,
  repeated takes, and mistakes and swearing ("sorry, let me say that
  again"). Review each one, or remove them all at once.
- Each paragraph has its own ✨ button to clean just that bit.
- Under the hood it's a small LangGraph agent: code finds candidates,
  the model judges them, and code checks every pick against the real
  transcript before you see it.

**Made for podcasts**

- **Long episodes:** uploads up to 10 GB, background transcription in
  chunks with progress, and a 720p editing proxy so 4K stays smooth.
- **Several recordings:** start a project from up to 20 videos, put in
  order and joined into one.
- **Speakers:** "Detect speakers" labels who said what. Rename someone
  everywhere, or cut (and restore) everything one person said.
- **Audio:** a one-click podcast preset with -16 / -14 LUFS loudness,
  noise reduction, speaker leveling and a rumble filter, plus a
  15-second before/after preview.
- **Publishing:** AI chapters (built into MP4/MP3 exports and copyable as
  YouTube timestamps), editable show notes and title ideas, TXT/Markdown
  transcripts, and MP3/WAV export.
- **Clips / Shorts:** AI picks standalone 15–90s highlights, or clip a
  transcript selection. Render 9:16 / 1:1 / 16:9 with a crop you
  position and big word-by-word captions.

**Shape the episode**

- **Scenes:** split at the playhead (**S**) or before any word (**/**),
  then name, cut or merge whole scenes. **Suggest scenes** proposes topic
  changes, landed on detected camera cuts.
- **Title cards** for the intro, chapters, quotes and outro.
- **Transitions:** dips to black or white, crossfades into cards, and
  fades in and out.
- **B-roll:** cover a transcript selection with an image or clip, full
  screen or picture-in-picture.

**Look and export**

- **Captions:** 12 presets, or tune the font, outline, background box
  and word highlight yourself. Fonts ship with the app, so the preview
  matches the export. SRT/VTT download too.
- **Filters**, color **Settings** sliders, and a logo/watermark overlay.
- **Export speed:** 1× to 2× with the pitch kept. Chapters and subtitle
  times adjust to match.
- **Render progress** with the current stage and time left.

Export renders the final MP4 (or MP3/WAV) with everything above baked in.
Preview and export share their math through the `shared/` package, and
it's unit-tested so they can't quietly drift apart.

AI models never pick timestamps or make edits on their own. They point
at words and sentences, and the times always come from the transcript.
See the [AI guide](https://transcriptcut.aamin.me/guide/ai-editing) for
which model does what.

There's no login: v1 is a single local user by design. **Don't expose
this to a public or shared network** without adding real authentication
first; see `claude.md` section 18.

## Structure

```text
claude.md    — product spec
client/      — Vite + React editor UI (SPA, no server rendering)
server/      — Bun + Hono backend (API routes, FFmpeg, Prisma/SQLite, AI agents)
shared/      — TypeScript both client and server import, so preview and export agree
docs/        — documentation site (VitePress, deployed to GitHub Pages)
```

## Documentation

The full docs site — getting started, architecture, the editing
workflow, screenshots, and how to get involved — is published from
[`docs/`](./docs) via GitHub Pages at
**https://transcriptcut.aamin.me/**.

To run it locally:

```bash
cd docs
pnpm install
pnpm run dev
```

## Running the app

The easiest way to run it is with [Docker](https://docs.docker.com/get-docker/).
The image includes Bun, FFmpeg (with subtitle burn-in support) and the
fonts captions need. You only bring an OpenAI API key, used server-side
for transcription and the AI buttons.

### With Docker

```bash
git clone https://github.com/amide-init/transcriptcut.git
cd transcriptcut
docker compose up --build
```

Open [http://localhost:3001](http://localhost:3001). On first launch the
app asks for your OpenAI API key. To skip that, run `cp .env.example .env`
and set `OPENAI_API_KEY` before starting. It's the same root `.env` the
development setup uses.

Projects, uploads and renders live in the `transcriptcut-data` Docker
volume, so they survive restarts and rebuilds. To update, run
`git pull && docker compose up --build`.

The app is published on `127.0.0.1` only, since it has no login (see
`claude.md` section 18). Caption fonts use free Liberation and DejaVu equivalents of Arial,
Helvetica, Verdana and the rest, so burned-in captions can look slightly
different from the same export on a Mac.

### Development setup

For working on the code, with hot reload. Requires
[FFmpeg](https://ffmpeg.org/download.html) (with `ffprobe`) and
[Bun](https://bun.sh) on your machine:

```bash
git clone https://github.com/amide-init/transcriptcut.git
cd transcriptcut
pnpm install                      # installs deps for client, server and shared
cp .env.example .env              # then fill in OPENAI_API_KEY
pnpm --filter server db:generate  # generates the Prisma client
pnpm run dev                      # runs the Vite client and Bun backend together
```

Open [http://localhost:5173](http://localhost:5173). See
[`.env.example`](./.env.example) for what each variable
does, and [`CONTRIBUTING.md`](./CONTRIBUTING.md) for more.

One thing to know during development:

- **`bun --watch` leaks a few file handles on every reload.** After a long
  session with many server edits, FFmpeg can fail to start with
  `EBADF: bad file descriptor, posix_spawn`. Restart `pnpm run dev` to
  clear it.

## Testing

Deterministic unit tests (Vitest) cover the core editing logic: timeline
cut/trim math, paragraphs and export speed, the cleanup agent's checks, transcript-to-caption mapping, the ffmpeg render-plan
builder (cuts, audio cleanup, reframing, chapter metadata), chunked
transcription and speaker alignment, chapter and highlight validation,
database migrations, path-traversal safety, and the
CSS-preview/ffmpeg-export formula parity work described in the issue
tracker:

```bash
pnpm run test   # runs the client, server and shared test suites
```

CI runs the same command on every PR. There's no end-to-end/UI test suite
yet — see the issue tracker if that's something you'd like to help with.
