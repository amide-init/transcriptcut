import { useCallback, useEffect, useRef } from "react";
import { waitForJob, type JobStatus } from "@/lib/api";

/**
 * waitForJob tied to a component: polling stops when the component
 * unmounts, and starting a new poll stops the one before it (re-export,
 * re-detect). For several jobs at once, pass `{ concurrent: true }`.
 */
export function useJobPolling(options: { intervalMs?: number; concurrent?: boolean } = {}) {
  const { intervalMs, concurrent = false } = options;
  const controllers = useRef(new Set<AbortController>());

  useEffect(() => {
    const live = controllers.current;
    return () => live.forEach((c) => c.abort());
  }, []);

  return useCallback(
    async <J extends { status: JobStatus }>(url: string, onProgress?: (job: J) => void): Promise<J> => {
      if (!concurrent) controllers.current.forEach((c) => c.abort());
      const controller = new AbortController();
      controllers.current.add(controller);
      try {
        return await waitForJob<J>(url, { signal: controller.signal, intervalMs, onProgress });
      } finally {
        controllers.current.delete(controller);
      }
    },
    [intervalMs, concurrent]
  );
}
