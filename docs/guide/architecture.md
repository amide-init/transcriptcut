# Architecture

transcriptcut keeps its setup deliberately simple: no managed database,
no object storage, no job queue, no cloud account. If you can run it on
your laptop, you can run it on a home server. The full spec lives in
[`claude.md`](https://github.com/amide-init/transcriptcut/blob/main/claude.md)
in the repo root — this page is a shorter map of the same territory.

## Local-first stack

| Concern     | Choice                                                    |
| ----------- | ---------------------------------------------------------- |
| Database    | SQLite via Prisma — a single file, no server process        |
| Storage     | The local filesystem, under a configurable `DATA_DIR`       |
| Rendering   | FFmpeg, invoked as a local child process                    |
| AI          | An LLM provider API key (OpenAI by default) for inference only |

If you want to self-host this on a VPS, a container, or a home server,
that should work by pointing `DATA_DIR` at a persistent volume — no
rewrite required.

## Three packages, one dev command

The repo is a pnpm workspace with three packages:

| Package | What it is |
| --- | --- |
| `client/` | The editor: a Vite + React single-page app (no server-side rendering) |
| `server/` | A Bun + Hono backend that owns the database, files, FFmpeg and AI calls |
| `shared/` | Plain TypeScript both of them import as `@transcriptcut/shared/...`, with no build step |

`pnpm run dev` from the repo root starts the client and server together,
with Vite passing `/api/*` through to the backend. In production the
built client is served as static files by the same Bun process, so
there's just one thing to deploy.

### Why `shared/` exists

The preview in your browser and the final FFmpeg export are drawn by two
completely different engines, and they have to agree to the pixel and
the millisecond. So anything both sides need lives in `shared/`, with
one copy and one set of tests: cut and program-time math, paragraphs and
sentences, caption styles and layout, title card layout, color filters,
logo placement and export speed. It stays free of React, Node and Bun
APIs so both sides can use it.

```text
client/src/        editor UI, player, transcript, panels
server/src/
  routes/          the REST API
  lib/agents/      LangGraph agents (today: cleanup)
  lib/ai/          transcription, speakers, chapters, highlights
  lib/ffmpeg/      render plan, joins, proxies, audio
  lib/jobs/        background job lifecycle and progress
shared/src/
  timeline/        cuts, program time, sentences, paragraphs, speed
  captions/        caption styles, themes, cue generation
  cards/, video/   card layout, color filters, logo math
  types/           edit operations, transcript, clips, cleanup…
```

## Data on disk

```text
data/
  app.db          — the SQLite database
  projects/{projectId}/
    original/     — uploaded source video, never overwritten
                    (several uploads are joined into this one file first)
    proxy/        — 720p editing proxy (made for sources above 720p or over 300 MB)
    audio/        — small speech-quality track: transcription, speaker detection, waveform
    logo/         — uploaded watermark image
    render/       — exports, clips, and audio previews
```

Rendered output is always a separate file from the original — the
project's state lives in the timeline model, not in a rendered video.

## The timeline is the source of truth

The project is represented as editable operations and timeline state,
never just a final rendered file:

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

type Track = { id: string; type: "video" | "audio" | "subtitle"; clips: Clip[] };

type Clip = {
  id: string;
  assetId: string;
  sourceStart: number;
  sourceEnd: number;
  timelineStart: number;
  timelineEnd: number;
};
```

Every edit is an operation (cut, trim, split, caption) applied to this
model — serializable, deterministic, validated, undoable, and replayable.
See [Editing Workflow](/guide/editing-workflow).

## Long work runs in the background

Transcription, speaker detection, cleanup, joining uploads and rendering
can each take minutes on a long episode, so none of them hold up an API
request. Each one gets a job row that the frontend checks on every few
seconds:

- `TranscriptionJob`, for everything that analyzes the recording. Its
  `kind` says which: transcription (with chunk progress), speaker
  detection, shot-change detection, joining several uploads, or a
  cleanup agent run.
- `RenderJob`, for exports, clips and audio previews, with a progress
  value, the current stage and an estimated time left.

They all go through one helper (`lib/jobs/tracked-job.ts`: queued →
processing → completed / failed). Jobs still running when the server
restarts are marked failed, so you can always retry.

Rendering, for example:

```text
Frontend → API route → create RenderJob row (status: "queued")
         → kick off a local async render task → FFmpeg (child process)
         → write output to disk → update RenderJob row
Frontend polls for status.
```

For a single local user, one render at a time is fine, so there's no
Pub/Sub or separate worker process. A real job queue only becomes worth
it if several renders at once turn into a real need.

### Keeping renders light

A long episode with a hundred cuts is a lot of work for FFmpeg. To keep
memory use flat, footage joined by plain cuts is read as one stretch
instead of one stream per cut. The audio is cut once, into its own
file, and the video encode just mixes it in. If FFmpeg does get killed
for running out of memory, the app tells you so plainly instead of
showing a cryptic error.

## Database upgrades

The server applies any pending Prisma migrations at startup and records
them in Prisma's own `_prisma_migrations` table, so an existing data
directory is upgraded to a newer schema without losing projects, even
where the Prisma CLI isn't available. For a database that's already
current, it does nothing.

## No accounts, by design

v1 is a single local user — whoever runs the app owns every project on
that machine. There's no `User` model and no ownership checks, but every
table is still keyed by `projectId` with a foreign key and cascading
delete, so an `ownerId` column could be added later without a schema
rewrite. See [Security & Self-Hosting](/guide/security) for what this
does and doesn't mean for exposing the app beyond your own machine.

## Keeping providers swappable

Transcription and every AI feature sit behind their own service
module, so a provider can be swapped without touching anything else.
That's useful if you'd rather point transcription at a different
Whisper-compatible endpoint, for example.

Agents live under `server/src/lib/agents/<name>/`. Today there's one,
the cleanup agent: a LangGraph graph with deterministic code before the
model (finding candidates) and after it (checking every pick). Any new
agent follows the same pattern, behind an explicit button. See
[AI-Assisted Editing](/guide/ai-editing).
