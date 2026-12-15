# AI-Assisted Editing

The AI in transcriptcut is a helper, not a driver. It **suggests**, and you
decide. Nothing gets cut until you say so, and there's no chat box where
you type "make this better" and hope for the best. Every AI feature is a
button that does one clear job.

## Clean up your recording

Open the **AI tools** tab. You'll find four kinds of cleanup there, plus
a **Clean up all** button that runs them all in one go.

| Section | What it looks for |
| --- | --- |
| **Filler words & stutters** | "um", "uh", "you know", "I mean", plus words like "like", "basically" and "okay", but only when they're really filler. Also stutters and restarts ("I think, I think we…") and the speaker's own verbal habits. |
| **Long pauses** | Silences of 1.5 seconds or more, including quiet gaps that Whisper's word timings hide. |
| **Repeated takes** | The same point said twice within 90 seconds, like when you flub a line and say it again. |
| **Mistakes & swearing** | "Sorry, let me say that again", chatter about the recording itself ("is this on?") and swear words. |

### Reviewing suggestions

Suggestions show up as a list, and they're highlighted in the transcript.
For each one you can:

- **▶ Play** from just before it, to hear it in context.
- **Remove** it, which cuts it like any other edit.
- **Keep** it, which takes it off the list.

Happy with the whole list? Click **Remove all**. Not interested?
**Dismiss** it. Every removal is an ordinary cut, so **⌘Z** brings it
back.

A few things worth knowing:

- **Pauses aren't all-or-nothing.** For each pause, the AI suggests
  removing it, shortening it to half a second, or keeping it when it's a
  deliberate beat for effect.
- **Repeated takes keep the best version.** When you said something
  twice, the most complete take stays (the last one, if they're equally
  good).
- **It learns the speaker.** Before scanning, the agent picks out up to
  10 phrases this particular speaker leans on, beyond the built-in list.

### Clean up just one paragraph

Hover any paragraph in the transcript and click its **✨** button. It
checks that paragraph only for filler words, stutters, mistakes and
swearing. That's quick, and handy when you're polishing one section. The
paragraph then shows a **−N** pill: click it to cut everything it found
in one undo step.

## Other AI buttons

- **Detect speakers** labels who said what. The words and timings still
  come from the transcript.
- **Chapters** and **show notes** are drafted in the **Publish** tab, and
  you can edit everything.
- **Suggest scenes** proposes topic changes for you to review (see
  [Scenes, Cards & B-roll](/guide/scenes)).
- **Find highlights** picks standalone moments for Shorts (see the
  [Podcast Workflow](/guide/podcasting)).

None of these change your edit on their own. You review, rename, edit or
render them yourself.

## Why you can trust the results

AI models are great at judging meaning and terrible at exact timing. So
transcriptcut never lets a model pick a timestamp:

- The model only ever answers with **numbers that point at words or
  sentences** ("sentence 14", "words 3 to 9 of paragraph 2"), plus a
  short reason.
- The app looks up the real start and end times from the transcript's
  own word timings.
- Every answer is checked before it's used. Unknown picks get dropped,
  overlapping picks get merged, and anything that breaks the rules (a
  "mistake" over 40 words long, a repeat more than 90 seconds from the
  take it duplicates) is thrown out.

So a cut can never land in the middle of a word or point at a moment
that doesn't exist, whatever the model says.

```text
Agents reason. Tools execute.

You click → code finds candidates → model judges them
          → code checks every pick → you review → cuts
```

A model is never allowed to write or run FFmpeg or shell commands. It
only produces structured, checked suggestions.

## How the cleanup agent works

For the curious: cleanup is a small [LangGraph](https://langchain-ai.github.io/langgraphjs/)
agent with code on both sides of the model.

1. **Discover habits.** The model names this speaker's verbal tics.
2. **Scan (code).** Finds filler candidates, stutters and pauses in the
   parts of the transcript you haven't cut. It also listens to the
   audio for silences the word timings miss.
3. **Judge (model, in parallel).** Separate steps confirm the fillers,
   decide on each pause, group repeated takes and spot mistakes and
   swearing.
4. **Validate (code).** Maps every pick back to real words and times,
   and drops anything that doesn't check out.

It runs as a background job, so a long episode won't time out. To help
it, transcription asks Whisper to keep the "um"s and "uh"s instead of
tidying them away.

## What was removed, and why

An early version had a free-text "Ask AI" bar. You could type *"cut the
pricing section"* and a Director → Editor → Validator pipeline would turn
that into edits. It worked, but it was **deliberately removed**. An open
text box that can make arbitrary changes to your project is hard to
trust.

The cleanup agent is what came instead: the same "agents reason, tools
execute" idea, but behind clear buttons with nothing to type. The old
design is kept in
[`claude.md`](https://github.com/amide-init/transcriptcut/blob/main/claude.md)
(sections 5–8) as a record.

## Which model does what

| Task | Model | Why |
| --- | --- | --- |
| Transcription | `whisper-1` | Word-level timestamps, which transcript editing depends on |
| Speaker detection | `gpt-4o-transcribe-diarize` | Speaker-labeled segments; Whisper still provides the words |
| Cleanup (fillers, pauses, repeats, mistakes) | `gpt-6-luna` | Judging what's filler and what's meaningful takes real understanding of context |
| Chapters, show notes, scene suggestions | `gpt-4o-mini` | Summarizing and labeling: a small, low-cost model is enough |
| Find highlights | `gpt-5.6-luna` | Judging what works as a standalone clip across a whole episode needs a stronger reasoning model |

Each sits behind its own service module on the server, so a provider can
be swapped without touching the rest of the app. All of them run on your
own OpenAI API key.
