# Getting Started

Welcome! You'll have transcriptcut running in a few minutes.

Everything runs on your own machine. The only thing you need from
outside is an OpenAI API key, which is used for transcription and the AI
buttons (cleanup, speakers, chapters, show notes, highlights). Your
videos never leave your disk.

## Run with Docker

The easiest way to run it. All you need is
[Docker](https://docs.docker.com/get-docker/); the image includes Bun,
FFmpeg (with subtitle burn-in support) and the fonts captions need.

```bash
git clone https://github.com/amide-init/transcriptcut.git
cd transcriptcut
docker compose up --build
```

Open `http://localhost:3001`. On first launch the app asks
for your OpenAI API key. To skip that, run `cp .env.example .env` and set
`OPENAI_API_KEY` before starting. It's the same root `.env` the
development setup uses.

Projects, uploads and renders live in the `transcriptcut-data` Docker
volume, so they survive restarts and rebuilds. To update, run
`git pull && docker compose up --build`.

The app is published on `127.0.0.1` only, since it has no login (see
[Security & Self-Hosting](/guide/security)). Caption fonts use free Liberation and DejaVu equivalents of Arial,
Helvetica, Verdana and the rest, so burned-in captions can look slightly
different from the same export on a Mac.

## Development setup

For working on the code, with hot reload.

### Requirements

- [Node.js](https://nodejs.org/) 20+
- [pnpm](https://pnpm.io/) 10+
- [Bun](https://bun.sh) (the backend's runtime)
- [FFmpeg](https://ffmpeg.org/download.html) and `ffprobe` on your
  `PATH` (used for audio extraction, cuts, audio cleanup and export)
- An OpenAI API key (used server-side only)

### Setup

```bash
git clone https://github.com/amide-init/transcriptcut.git
cd transcriptcut
pnpm install                      # installs deps for client, server and shared
cp .env.example .env              # then fill in OPENAI_API_KEY
pnpm --filter server db:generate  # generates the Prisma client
pnpm run dev                      # runs the Vite client and Bun backend together
```

Open `http://localhost:5173`. See
[`.env.example`](https://github.com/amide-init/transcriptcut/blob/main/.env.example)
for what each variable does. `MAX_UPLOAD_MB` raises or lowers the upload
limit, which defaults to 10 GB.

::: tip Long dev sessions
`pnpm run dev` runs the backend with `bun --watch`, which holds on to a
few file handles every time it reloads. After a long session with many
server code edits, starting FFmpeg can fail with `EBADF: bad file
descriptor, posix_spawn`. Restarting `pnpm run dev` clears it.
:::

## Your first edit

1. **Create a project** from the dashboard.
2. **Add your video.** Recorded in a few parts? Add them all and put
   them in order, and they'll be joined into one. Your original files
   are never changed.
3. **Grab a coffee while it transcribes.** Every word gets its own
   timestamp. Long episodes are done in chunks in the background, with
   progress shown. An 18-minute episode takes about a minute.
4. **Edit the transcript like a document.** Select some words and press
   **Backspace**. That part of the video is cut, shown on the timeline
   and skipped when you play it back. Changed your mind? **⌘Z**.
5. **Let the AI tidy up.** Open the **AI tools** tab and click
   **Clean up all**. Review the filler words, long pauses, repeated
   takes and mistakes it found, then remove what you don't want.
6. **Make it yours.** Pick a caption style in the **Captions** tab, and
   add color, a logo or audio cleanup if you like.
7. **Export.** Choose MP4, or MP3 / WAV for an audio-only podcast feed,
   and optionally speed it up a little. Everything you saw in the
   preview is baked in.

That's it, you've edited a video! 🎉

Making a podcast? The [Podcast Workflow](/guide/podcasting) guide covers
speakers, audio cleanup, chapters, show notes and Shorts. See
[Editing Workflow](/guide/editing-workflow) for how transcript edits map
to video cuts, and [AI-Assisted Editing](/guide/ai-editing) for what the
AI does (and deliberately does not do).

## Testing

```bash
pnpm run test   # runs the client, server and shared test suites
```

Deterministic Vitest unit tests (client, server and `shared/`) cover timeline cut/trim math,
transcript-to-caption mapping, the FFmpeg render-plan builder (cuts,
audio cleanup, reframing, chapters), chunked transcription and speaker
alignment, chapter and highlight validation, path-traversal safety, and
CSS-preview ↔ FFmpeg-export parity. CI runs the same command on every PR.

## Project structure

```text
docs/        — this documentation site (VitePress)
claude.md    — full product spec
client/      — Vite + React editor UI (SPA, no server rendering)
server/      — Bun + Hono backend (API routes, FFmpeg, Prisma/SQLite, AI agents)
shared/      — TypeScript both client and server use, so preview and export agree
```

The client and server run as separate processes, started together by
`pnpm run dev` from the repo root. See [Architecture](/guide/architecture)
for how it all fits.
