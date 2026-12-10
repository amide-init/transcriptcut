/**
 * The client's one way of calling the server. Every route answers
 * `{ success: true, ...data }` or `{ success: false, error: { code, message } }`
 * (server lib/http.ts); these helpers return the data and throw an ApiError
 * carrying the server's message, so callers handle failure in one place
 * instead of re-declaring the envelope.
 */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Failure = { success: false; error?: { code?: string; message?: string } };

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body instanceof FormData || body instanceof Blob) {
    init.body = body;
  } else if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new ApiError(`The server sent an unexpected response (${res.status}).`, undefined, res.status);
  }
  const failed = !res.ok || (data as Failure | null)?.success === false;
  if (failed) {
    const error = (data as Failure | null)?.error;
    throw new ApiError(error?.message ?? `Request failed (${res.status}).`, error?.code, res.status);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T>(url: string, body?: unknown) => request<T>("POST", url, body),
  put: <T>(url: string, body: unknown) => request<T>("PUT", url, body),
  patch: <T>(url: string, body: unknown) => request<T>("PATCH", url, body),
  del: <T>(url: string) => request<T>("DELETE", url),
};

/** The message to show for a failed call: the server's own, or `fallback` when the request never got an answer. */
export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

/**
 * Saves project settings in the background. The store has already updated
 * locally, so a failed save is logged rather than shown (as before).
 */
export function saveProject(projectId: string, changes: Record<string, unknown>, what: string): void {
  api.patch(`/api/projects/${projectId}`, changes).catch((err) => console.error(`Failed to save ${what}:`, err));
}

/** Calls `save` once things settle: each call within `ms` of the last replaces it. */
export function debounced<A extends unknown[]>(ms: number, save: (...args: A) => void): (...args: A) => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return (...args: A) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => save(...args), ms);
  };
}

export type JobStatus = "queued" | "processing" | "completed" | "failed";

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });

/**
 * Polls a background job (render, transcription, speakers, shots) until it
 * finishes, and resolves with its final state -- "completed" or "failed";
 * the caller decides what a failed job means. `onProgress` sees every poll.
 *
 * A dropped connection is retried, since the job keeps running on the
 * server; an error answer from the server (an ApiError) stops polling.
 * Aborting `signal` stops it too, rejecting with the abort reason.
 */
export async function waitForJob<J extends { status: JobStatus }>(
  url: string,
  options: { signal?: AbortSignal; intervalMs?: number; onProgress?: (job: J) => void } = {}
): Promise<J> {
  const { signal, intervalMs = 2000, onProgress } = options;
  for (;;) {
    signal?.throwIfAborted();
    try {
      const { job } = await api.get<{ job: J }>(url);
      signal?.throwIfAborted();
      onProgress?.(job);
      if (job.status === "completed" || job.status === "failed") return job;
    } catch (err) {
      if (err instanceof ApiError || signal?.aborted) throw err;
      // A network hiccup: the job is still running, so keep polling.
    }
    await sleep(intervalMs, signal);
  }
}

/** True for the rejection an aborted waitForJob (or fetch) produces. */
export function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}
