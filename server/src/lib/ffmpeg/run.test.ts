import { describe, expect, it } from "vitest";
import { describeFfmpegFailure, parseProgressSeconds } from "@/lib/ffmpeg/run";

// ffmpeg separates its progress updates with carriage returns, not newlines.
const progress = "frame=  100 fps= 36 size=  3072KiB time=00:00:46.18\rframe=  130 fps= 36 size=  3328KiB time=00:00:48.19\r";

describe("describeFfmpegFailure", () => {
  it("says the process was killed, which is how an out-of-memory render ends", () => {
    const message = describeFfmpegFailure({ signal: "SIGKILL" }, `Stream #0:0: Video: h264\n${progress}`);
    expect(message).toMatch(/killed by the system \(SIGKILL\).*ran out of memory/);
    expect(message).toContain("Stream #0:0: Video: h264");
  });

  it("leaves progress lines out of the log tail", () => {
    const message = describeFfmpegFailure({ code: 1 }, `${progress}[AVFilterGraph] No such filter: 'subtitles'\n`);
    expect(message).toBe("ffmpeg exited with an error:\n[AVFilterGraph] No such filter: 'subtitles'");
  });

  it("names any other signal", () => {
    expect(describeFfmpegFailure({ signal: "SIGTERM" }, "")).toBe("ffmpeg was stopped by signal SIGTERM.");
  });
});

describe("parseProgressSeconds", () => {
  it("reads the last output position in a -progress report", () => {
    const chunk = "frame=120\nout_time_us=4000000\nout_time=00:00:04.000000\nprogress=continue\nframe=150\nout_time_us=5005000\n";
    expect(parseProgressSeconds(chunk)).toBe(5.005);
  });

  it("ignores N/A before the first frame and chunks without a position", () => {
    expect(parseProgressSeconds("out_time_us=N/A\nprogress=continue\n")).toBeNull();
    expect(parseProgressSeconds("frame=1\n")).toBeNull();
  });
});
