import { beforeEach, describe, expect, it, vi } from "vitest";

const updates: { table: string; data: Record<string, unknown> }[] = [];
const fakeTable = (table: string) => ({
  update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
    updates.push({ table, data });
    return { id: "job1", projectId: "p1" };
  }),
});

vi.mock("@/lib/db/client", () => ({
  prisma: { renderJob: fakeTable("render"), transcriptionJob: fakeTable("analysis") },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));

const { trackAnalysisJob, trackRenderJob } = await import("./tracked-job");

beforeEach(() => {
  updates.length = 0;
});

describe("tracked jobs", () => {
  it("marks the job processing, then completed with what the work returns", async () => {
    await trackRenderJob("Render", "job1", async (job) => {
      expect(job.projectId).toBe("p1");
      return { outputPath: "projects/p1/renders/job1.mp4" };
    });
    expect(updates).toEqual([
      { table: "render", data: { status: "processing", startedAt: expect.any(Date) } },
      { table: "render", data: { outputPath: "projects/p1/renders/job1.mp4", status: "completed", error: null } },
    ]);
  });

  it("completes a job whose work returns nothing", async () => {
    await trackAnalysisJob("Transcription", "job1", async () => {});
    expect(updates.at(-1)).toEqual({ table: "analysis", data: { status: "completed", error: null } });
  });

  it("records the error's message and never throws to the caller", async () => {
    await expect(
      trackAnalysisJob("Shot detection", "job1", async () => {
        throw new Error("No video for this project.");
      })
    ).resolves.toBeUndefined();
    expect(updates.at(-1)).toEqual({
      table: "analysis",
      data: { status: "failed", error: "No video for this project." },
    });
  });

  it("names the job in the message when what was thrown isn't an Error", async () => {
    await trackRenderJob("Audio preview", "job1", async () => {
      throw "boom";
    });
    expect(updates.at(-1)?.data.error).toBe("Audio preview failed for an unknown reason.");
  });
});
