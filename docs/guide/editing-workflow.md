# Editing Workflow

In transcriptcut, the transcript **is** your editor. If you can edit a
document, you already know how to edit your video. Select words, press
Backspace, and that part of the video is gone.

## Editing the transcript

The transcript reads like a document, split into paragraphs with each
speaker's name above their part.

- **Click** anywhere to place a cursor.
- **Select** text by dragging, double-clicking a word, or holding
  **Shift** with the arrow keys.
- Press **Backspace** or **Delete** to cut it.
- Press **Esc** to clear the selection.

You can't type new words, since there's no way to make someone say
something they didn't. Every keystroke that would change the text is
blocked, so the only thing you can do is cut. That makes it hard to
break anything by accident.

### Seeing what you've cut

- Cut words stay in place with a strike-through, so you can still read
  around them. **Click a cut word to restore it.**
- Longer cuts (4 words or more) fold into a small **"⋯ N words deleted"**
  chip to keep the text tidy. Click it to expand.
- Want a clean read of the final edit? Use the **Hide deleted text**
  button at the top of the transcript.

### Pauses, inline

Any pause of a second or more shows up in the text as a little
**⏸ 2.4s** marker. Click it to shorten that pause to a natural 0.3
seconds, with no need to hunt for it on the timeline.

### Whole sentences and scenes

Hover a sentence for quick buttons to **delete** or **restore** the whole
sentence, or to **start a new scene** there.

### It follows along

While the video plays, the transcript scrolls to keep the paragraph
being spoken in view. Scroll away by hand and it leaves you alone for a
few seconds. Click a paragraph's timestamp to jump the video there.

Use the 🔍 button to **search** the transcript.

## How a deleted word becomes a cut

Every word in the transcript has its own start and end time, from Whisper:

```json
{ "text": "basically", "start": 12.75, "end": 13.31 }
```

So when you delete "um basically" from:

```text
Hello everyone, um basically today we are learning AI.
```

transcriptcut looks up the times of the words you selected and creates
one cut:

```json
{ "type": "cut", "start": 12.42, "end": 13.31 }
```

It's exact, with no rounding to the nearest sentence. The cut shows up
on the timeline straight away and is skipped during playback, with a
tiny crossfade at the join so the audio doesn't pop.

## Undo, redo, restore

- **⌘Z** undoes, and **⇧⌘Z** redoes. The buttons above the timeline do
  the same.
- Big actions are **one step**: "Remove all" filler words, cutting
  everything one speaker said, or applying suggested scenes all undo in
  one go.
- You can also **restore one specific cut** (a word, a sentence) by
  clicking it, without undoing everything after it.

Your original video file is never touched. Cuts are just a list of which
parts to play, and every export is rendered fresh from the original. See
[Architecture](/guide/architecture) for how that works.

## Timeline

Under the video, the timeline shows frame thumbnails and a live
waveform. Zoom in and both get more detailed, not just stretched, which
helps when you're looking for the exact spot by eye or by ear.

## Let the AI do the tedious part

Going through an hour for every "um" is nobody's idea of fun. The
**AI tools** tab finds filler words, long pauses, repeated takes and
mistakes for you to review, and each paragraph has its own ✨ button.
See [AI-Assisted Editing](/guide/ai-editing).

## Keyboard shortcuts

| Key | Does |
| --- | --- |
| **Backspace / Delete** | Cut the selection (in the transcript) |
| **Esc** | Clear the selection |
| **⌘Z / ⇧⌘Z** | Undo / redo |
| **S** | Split a scene at the playhead |
| **/** | Start a new scene right before the selected word |
