import { describe, expect, it } from "vitest";
import { toAssCaptions, toSrt, toVtt } from "@/lib/captions/format";
import { DEFAULT_CAPTION_STYLE } from "@transcriptcut/shared/captions/style";
import type { CaptionCue } from "@transcriptcut/shared/captions/generate";

const cues: CaptionCue[] = [
  {
    start: 0,
    end: 1.5,
    text: "Hello world",
    words: [
      { start: 0, end: 0.5, text: "Hello" },
      { start: 0.5, end: 1.5, text: "world" },
    ],
  },
  {
    start: 62.25,
    end: 63,
    text: "Second cue",
    words: [
      { start: 62.25, end: 62.6, text: "Second" },
      { start: 62.6, end: 63, text: "cue" },
    ],
  },
];

describe("toSrt", () => {
  it("numbers cues sequentially with HH:MM:SS,mmm timestamps", () => {
    const srt = toSrt(cues);
    expect(srt).toBe(
      "1\n00:00:00,000 --> 00:00:01,500\nHello world\n\n2\n00:01:02,250 --> 00:01:03,000\nSecond cue"
    );
  });

  it("returns an empty string for no cues", () => {
    expect(toSrt([])).toBe("");
  });
});

describe("toVtt", () => {
  it("starts with the WEBVTT header and uses dot decimal separators", () => {
    const vtt = toVtt(cues);
    expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
    expect(vtt).toContain("00:00:00.000 --> 00:00:01.500");
    expect(vtt).toContain("00:01:02.250 --> 00:01:03.000");
  });
});

describe("toAssCaptions", () => {
  const highlight = { ...DEFAULT_CAPTION_STYLE, wordHighlight: true };

  it("declares PlayResX/PlayResY so libass scales to the real output resolution", () => {
    const ass = toAssCaptions(cues, DEFAULT_CAPTION_STYLE);
    expect(ass).toContain("PlayResX: 1920");
    expect(ass).toContain("PlayResY: 1080");
  });

  it("highlights only the word being spoken, like the preview", () => {
    const ass = toAssCaptions(cues, highlight);
    const first = ass.split("\n").filter((l) => l.startsWith("Dialogue:") && l.includes("Hello"));
    // "Hello" 0-0.5, "world" 0.5-1.5: one event each, with only that word red.
    expect(first).toEqual([
      "Dialogue: 1,0:00:00.00,0:00:00.50,Default,,0,0,0,,{\\1c&H0000FF&}Hello{\\1c&HFFFFFF&} world",
      "Dialogue: 1,0:00:00.50,0:00:01.50,Default,,0,0,0,,Hello {\\1c&H0000FF&}world{\\1c&HFFFFFF&}",
    ]);
    expect(ass).not.toContain("\\k");
  });

  it("shows no word highlighted in a pause between words", () => {
    const gap: CaptionCue[] = [
      { start: 0, end: 2, text: "a b", words: [{ start: 0, end: 0.5, text: "a" }, { start: 1, end: 2, text: "b" }] },
    ];
    const lines = toAssCaptions(gap, highlight).split("\n").filter((l) => l.startsWith("Dialogue:"));
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe("Dialogue: 1,0:00:00.50,0:00:01.00,Default,,0,0,0,,a b");
  });

  it("draws the background box as a 70% black layer under the outlined text, like the preview", () => {
    const ass = toAssCaptions(cues, { ...DEFAULT_CAPTION_STYLE, textColor: "#000000", outlineColor: "#FFFFFF", background: true });
    // Text keeps its outline (BorderStyle 1), in the outline colour.
    expect(ass).toMatch(/^Style: Default,Liberation Sans,27,&H00000000,&H00000000,&H00FFFFFF,&H00000000,(?:\d+,){8}1,2,0,2,96,96,36,1$/m);
    // The box: invisible letters, 70% black OutlineColour (libass's box colour), 0.15em \ybord.
    expect(ass).toMatch(/^Style: Box,Liberation Sans,27,&HFF000000,&HFF000000,&H4D000000,&H00000000,(?:\d+,){8}3,3\.56,0,2,96,96,36,1$/m);
    const lines = ass.split("\n").filter((l) => l.startsWith("Dialogue:"));
    expect(lines).toContain("Dialogue: 0,0:00:00.00,0:00:01.50,Box,,0,0,0,,{\\xbord11.88}Hello world");
    expect(lines).toContain("Dialogue: 1,0:00:00.00,0:00:01.50,Default,,0,0,0,,Hello world");
  });

  it("strips characters that would break the {\\...} override-tag syntax", () => {
    const withBraces: CaptionCue[] = [
      {
        start: 0,
        end: 1,
        text: "a{b}c\\d",
        words: [{ start: 0, end: 1, text: "a{b}c\\d" }],
      },
    ];
    const ass = toAssCaptions(withBraces, DEFAULT_CAPTION_STYLE);
    const dialogueLine = ass.split("\n").find((l) => l.startsWith("Dialogue:"));
    // "a{b}c\d" with {, }, and \ stripped -> "abcd".
    expect(dialogueLine).toContain("abcd");
    expect(dialogueLine).not.toContain("{b}");
  });

  it("skips a zero-length word without writing an empty event", () => {
    const zeroLength: CaptionCue[] = [
      {
        start: 0,
        end: 1,
        text: "a b",
        words: [
          { start: 0, end: 0, text: "a" },
          { start: 0, end: 1, text: "b" },
        ],
      },
    ];
    const lines = toAssCaptions(zeroLength, highlight).split("\n").filter((l) => l.startsWith("Dialogue:"));
    expect(lines).toEqual(["Dialogue: 1,0:00:00.00,0:00:01.00,Default,,0,0,0,,a {\\1c&H0000FF&}b{\\1c&HFFFFFF&}"]);
  });

  it("writes plain captions as the cue text in textColor, without karaoke tags", () => {
    const ass = toAssCaptions(cues, { ...DEFAULT_CAPTION_STYLE, textColor: "#FFEE00" });
    const dialogueLines = ass.split("\n").filter((l) => l.startsWith("Dialogue:"));
    expect(dialogueLines[0]).toMatch(/,,Hello world$/);
    expect(ass).not.toContain("\\k");
    // Primary colour is the text colour (ASS &HAABBGGRR).
    expect(ass).toMatch(/Style: Default,Liberation Sans,\d+,&H0000EEFF,/);
  });

  it("lays out for the frame it's given, wrapping at 90% of its width like the preview", () => {
    const ass = toAssCaptions(cues, DEFAULT_CAPTION_STYLE, { width: 1440, height: 1080 });
    expect(ass).toContain("PlayResX: 1440");
    expect(ass).toMatch(/,2,72,72,32,1$/m);
  });

  it("draws the new options: bold face, capitals, outline width, box colour and opacity", () => {
    const ass = toAssCaptions(cues, {
      ...DEFAULT_CAPTION_STYLE,
      font: "Poppins",
      bold: true,
      uppercase: true,
      outlineWidth: "thick",
      background: true,
      backgroundColor: "#FFE600",
      backgroundOpacity: 1,
    });
    // Poppins' line is 1.762 em; bold is -1; a thick outline is 3.5 x 2px.
    expect(ass).toMatch(/^Style: Default,Poppins,42,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,7,/m);
    // An opaque yellow box (ASS colours are &HAABBGGRR).
    expect(ass).toMatch(/^Style: Box,Poppins,42,&HFF000000,&HFF000000,&H0000E6FF,&H00000000,-1,/m);
    expect(ass).toContain(",,HELLO WORLD");
  });

  it("keeps fonts without a bold face regular, and drops the outline when it's off", () => {
    const ass = toAssCaptions(cues, { ...DEFAULT_CAPTION_STYLE, font: "Anton", bold: true, outlineWidth: "none" });
    expect(ass).toMatch(/^Style: Default,Anton,\d+,(?:&H[0-9A-F]+,){4}0,0,0,0,100,100,0,0,1,0,/m);
  });
});
