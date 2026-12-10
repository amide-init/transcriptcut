import { execFile } from "node:child_process";

export class FfmpegNotFoundError extends Error {
  constructor() {
    super(
      "ffmpeg was not found on this machine. Install it and make sure it's on PATH -- see https://ffmpeg.org/download.html."
    );
    this.name = "FfmpegNotFoundError";
  }
}

/**
 * Runs ffmpeg with the given argv via execFile -- never a shell string, so
 * there's no command-injection surface no matter what ends up in `args`
 * (spec section 18). Rejects with the captured stderr tail on a non-zero
 * exit so callers can surface a useful error.
 *
 * The binary defaults to `ffmpeg` on PATH, but can be overridden with
 * FFMPEG_PATH -- useful on platforms (e.g. Homebrew) where the default
 * ffmpeg build lacks libass and can't burn in captions, but a full build
 * (e.g. `ffmpeg-full`) is installed alongside it.
 */
export async function runFfmpeg(args: string[]): Promise<void> {
  await runFfmpegCapturingStderr(args);
}

/**
 * Same as runFfmpeg, but resolves with ffmpeg's stderr on success -- for
 * analysis passes (e.g. silencedetect) whose results ffmpeg only reports as
 * log lines, never as an output file.
 */
export function runFfmpegCapturingStderr(args: string[]): Promise<string> {
  const binary = process.env.FFMPEG_PATH || "ffmpeg";
  return new Promise((resolve, reject) => {
    // turbopackIgnore: binary is an external system executable (resolved via
    // PATH or FFMPEG_PATH), never a project file -- it must not be traced.
    execFile(/* turbopackIgnore: true */ binary, args, { maxBuffer: 1024 * 1024 * 50 }, (error, _stdout, stderr) => {
      if (!error) {
        resolve(stderr);
        return;
      }
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        reject(new FfmpegNotFoundError());
        return;
      }
      reject(new Error(describeFfmpegFailure(error, stderr)));
    });
  });
}

/**
 * The message for a failed ffmpeg run: why it stopped, then the last lines
 * of its log. Progress lines (frame=/size=, separated by carriage returns,
 * not newlines) are dropped -- otherwise a run that was killed mid-encode,
 * and so printed no error of its own, reports nothing but its progress.
 */
export function describeFfmpegFailure(error: { signal?: NodeJS.Signals | null; code?: unknown }, stderr: string): string {
  const tail = stderr
    .split(/[\r\n]+/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "" && !/^\s*(frame|size)=/.test(line))
    .slice(-20)
    .join("\n");
  const reason =
    error.signal === "SIGKILL"
      ? "ffmpeg was killed by the system (SIGKILL), most likely because it ran out of memory. Give it more memory (in Docker Desktop: Settings > Resources > Memory) and try again."
      : error.signal
        ? `ffmpeg was stopped by signal ${error.signal}.`
        : "ffmpeg exited with an error:";
  return tail ? `${reason}\n${tail}` : reason;
}
