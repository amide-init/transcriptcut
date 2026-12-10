import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, debounced, errorMessage, waitForJob } from "./api";

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("api", () => {
  it("returns the data of a successful answer and sends JSON bodies", async () => {
    const fetchMock = vi.fn(() => reply(200, { success: true, jobId: "j1" }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.post<{ jobId: string }>("/api/x", { a: 1 })).resolves.toMatchObject({ jobId: "j1" });
    expect(fetchMock).toHaveBeenCalledWith("/api/x", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"a":1}',
    });
  });

  it("throws the server's message and code as an ApiError", async () => {
    vi.stubGlobal("fetch", () => reply(400, { success: false, error: { code: "NO_VIDEO", message: "Upload a video first." } }));
    const err = await api.get("/api/x").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ message: "Upload a video first.", code: "NO_VIDEO", status: 400 });
  });

  it("treats a non-JSON answer as an ApiError", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("<html>Bad gateway</html>", { status: 502 })));
    await expect(api.get("/api/x")).rejects.toMatchObject({ status: 502 });
  });

  it("only shows server messages, falling back for network failures", () => {
    expect(errorMessage(new ApiError("Nope."), "fallback")).toBe("Nope.");
    expect(errorMessage(new TypeError("Failed to fetch"), "fallback")).toBe("fallback");
  });
});

describe("waitForJob", () => {
  it("polls through progress and network hiccups until the job finishes", async () => {
    const answers = [
      () => reply(200, { success: true, job: { status: "queued" } }),
      () => Promise.reject(new TypeError("Failed to fetch")),
      () => reply(200, { success: true, job: { status: "processing" } }),
      () => reply(200, { success: true, job: { status: "completed", downloadUrl: "/d" } }),
    ];
    vi.stubGlobal("fetch", () => answers.shift()!());
    const seen: string[] = [];
    const job = await waitForJob<{ status: "completed"; downloadUrl: string }>("/api/job", {
      intervalMs: 1,
      onProgress: (j) => seen.push(j.status),
    });
    expect(job).toEqual({ status: "completed", downloadUrl: "/d" });
    expect(seen).toEqual(["queued", "processing", "completed"]);
  });

  it("resolves with a failed job instead of throwing", async () => {
    vi.stubGlobal("fetch", () => reply(200, { success: true, job: { status: "failed", error: "Boom." } }));
    await expect(waitForJob("/api/job", { intervalMs: 1 })).resolves.toEqual({ status: "failed", error: "Boom." });
  });

  it("stops on an error answer from the server", async () => {
    vi.stubGlobal("fetch", () => reply(404, { success: false, error: { message: "Render job not found." } }));
    await expect(waitForJob("/api/job", { intervalMs: 1 })).rejects.toThrow("Render job not found.");
  });

  it("stops when aborted", async () => {
    vi.stubGlobal("fetch", () => reply(200, { success: true, job: { status: "processing" } }));
    const controller = new AbortController();
    const done = waitForJob("/api/job", { intervalMs: 50, signal: controller.signal });
    setTimeout(() => controller.abort(), 5);
    await expect(done).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("debounced", () => {
  it("runs once with the last arguments", () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const later = debounced(400, save);
    later(1);
    later(2);
    vi.advanceTimersByTime(399);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledExactlyOnceWith(2);
  });
});
