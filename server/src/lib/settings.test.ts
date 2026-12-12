import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getOpenAiApiKey, PLACEHOLDER_OPENAI_KEY, writeSettings } from "@/lib/settings";

describe("getOpenAiApiKey", () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "settings-test-"));
    vi.stubEnv("DATA_DIR", dataDir);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("treats the unedited .env.example placeholder as no key", () => {
    vi.stubEnv("OPENAI_API_KEY", PLACEHOLDER_OPENAI_KEY);
    expect(getOpenAiApiKey()).toBeUndefined();
  });

  it("treats a blank key as no key", () => {
    vi.stubEnv("OPENAI_API_KEY", "   ");
    expect(getOpenAiApiKey()).toBeUndefined();
  });

  it("returns a real .env key, trimmed", () => {
    vi.stubEnv("OPENAI_API_KEY", " sk-test-real \n");
    expect(getOpenAiApiKey()).toBe("sk-test-real");
  });

  it("prefers the key saved from the setup screen", () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-from-env");
    writeSettings({ openaiApiKey: "sk-from-setup" });
    expect(getOpenAiApiKey()).toBe("sk-from-setup");
  });
});
