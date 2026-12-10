import { describe, expect, it } from "vitest";
import { buildConcatList, buildReencodeJoinArgs, canStreamCopy } from "@/lib/ffmpeg/join";
import { parseJoinPart, type JoinPartInfo } from "@/lib/ffmpeg/probe";

const part = (overrides: Partial<JoinPartInfo["video"]> = {}, audio: JoinPartInfo["audio"] | undefined = undefined): JoinPartInfo => ({
  duration: 10,
  video: { codec: "h264", profile: "High", width: 1920, height: 1080, fps: "30/1", pixFmt: "yuv420p", ...overrides },
  audio: audio === undefined ? { codec: "aac", sampleRate: 48000, channels: 2 } : audio,
});

describe("canStreamCopy", () => {
  it("copies parts encoded the same way", () => {
    expect(canStreamCopy([part(), part()])).toBe(true);
  });

  it("re-encodes when frame size, rate, codec or audio differ", () => {
    expect(canStreamCopy([part(), part({ width: 1280, height: 720 })])).toBe(false);
    expect(canStreamCopy([part(), part({ fps: "60/1" })])).toBe(false);
    expect(canStreamCopy([part({ codec: "vp9" }), part({ codec: "vp9" })])).toBe(false);
    expect(canStreamCopy([part(), part({}, null)])).toBe(false);
    expect(canStreamCopy([part(), part({}, { codec: "aac", sampleRate: 44100, channels: 2 })])).toBe(false);
  });
});

describe("buildConcatList", () => {
  it("quotes each path and escapes single quotes", () => {
    expect(buildConcatList(["/data/a.mp4", "/data/it's.mp4"])).toBe("file '/data/a.mp4'\nfile '/data/it'\\''s.mp4'\n");
  });
});

describe("buildReencodeJoinArgs", () => {
  it("fits every part into the first part's frame and rate, with silence for a part with no audio", () => {
    const args = buildReencodeJoinArgs(
      [
        { path: "/a.mp4", info: part({ width: 1919, height: 1080 }) },
        { path: "/b.mov", info: { ...part({ width: 720, height: 1280, fps: "60/1" }, null), duration: 4.5 } },
      ],
      "/out.mp4"
    );
    expect(args.slice(1, 5)).toEqual(["-i", "/a.mp4", "-i", "/b.mov"]);
    const graph = args[args.indexOf("-filter_complex") + 1];
    expect(graph).toContain("[1:v:0]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080");
    expect(graph).toContain("fps=30/1");
    expect(graph).toContain("[0:a:0]aresample=48000");
    expect(graph).toContain("anullsrc=r=48000:cl=stereo,atrim=end=4.500[a1]");
    expect(graph).toContain("[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]");
    expect(args.at(-1)).toBe("/out.mp4");
  });
});

describe("parseJoinPart", () => {
  it("reads the first video and audio streams and the length", () => {
    const info = parseJoinPart({
      streams: [
        { codec_type: "audio", codec_name: "aac", sample_rate: "44100", channels: 1 },
        { codec_type: "video", codec_name: "h264", profile: "Main", width: 640, height: 360, r_frame_rate: "25/1", pix_fmt: "yuv420p" },
      ],
      format: { duration: "12.5" },
    });
    expect(info).toEqual({
      duration: 12.5,
      video: { codec: "h264", profile: "Main", width: 640, height: 360, fps: "25/1", pixFmt: "yuv420p" },
      audio: { codec: "aac", sampleRate: 44100, channels: 1 },
    });
  });

  it("refuses a file without video", () => {
    expect(() => parseJoinPart({ streams: [{ codec_type: "audio" }], format: { duration: "3" } })).toThrow();
  });
});
