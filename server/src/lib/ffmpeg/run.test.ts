import { describe, expect, it } from "vitest";
import { describeFfmpegFailure } from "@/lib/ffmpeg/run";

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
