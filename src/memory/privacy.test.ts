import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  defaultMemoryPrivacy,
  memoryPrivacyAllowsCapture,
  memoryPrivacyAllowsKindCapture,
  memoryPrivacyAllowsWrite,
  MEMORY_CAPTURE_KINDS,
  memoryPrivacyRequiresReview,
  memoryRetentionCutoffIso,
  mutateMemoryPrivacy,
  pruneMemoryForPrivacy,
  readMemoryPrivacy,
  writeMemoryPrivacy,
} from "./privacy";
import { openMemoryStore } from "./store";

describe("memory/privacy", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-mem-privacy-"));
    path = join(dir, "memory-privacy.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("defaults to local plaintext storage, no sync, and learning on", async () => {
    const settings = await readMemoryPrivacy(path);

    expect(settings).toEqual(defaultMemoryPrivacy);
    expect(settings.captureKinds).toEqual(MEMORY_CAPTURE_KINDS);
    expect(memoryPrivacyAllowsCapture(settings)).toBe(true);
    expect(memoryPrivacyAllowsWrite(settings)).toBe(true);
    expect(memoryPrivacyRequiresReview(settings)).toBe(false);
  });

  test("persists learning and retention while storage and sync stay locked", async () => {
    await writeMemoryPrivacy(path, { storage: "local_plaintext", sync: "off", learning: "off", retentionDays: 90, captureKinds: ["profile"] });

    const settings = await readMemoryPrivacy(path);
    expect(settings).toEqual({ storage: "local_plaintext", sync: "off", learning: "off", retentionDays: 90, captureKinds: ["profile"] });
    expect(memoryPrivacyAllowsCapture(settings)).toBe(false);
    expect(memoryPrivacyAllowsWrite(settings)).toBe(false);
  });

  test("review mode captures candidates without direct durable writes", async () => {
    await writeMemoryPrivacy(path, { storage: "local_plaintext", sync: "off", learning: "review", retentionDays: null, captureKinds: MEMORY_CAPTURE_KINDS });

    const settings = await readMemoryPrivacy(path);
    expect(settings.learning).toBe("review");
    expect(memoryPrivacyAllowsCapture(settings)).toBe(true);
    expect(memoryPrivacyAllowsWrite(settings)).toBe(false);
    expect(memoryPrivacyRequiresReview(settings)).toBe(true);
  });

  test("capture kinds can disable specific automatic memory categories", async () => {
    await writeMemoryPrivacy(path, { storage: "local_plaintext", sync: "off", learning: "on", retentionDays: null, captureKinds: ["profile", "preference"] });

    const settings = await readMemoryPrivacy(path);
    expect(memoryPrivacyAllowsCapture(settings)).toBe(true);
    expect(memoryPrivacyAllowsKindCapture(settings, "profile")).toBe(true);
    expect(memoryPrivacyAllowsKindCapture(settings, "fact")).toBe(false);
  });

  test("an empty capture kind list disables automatic capture without pausing manual learning", async () => {
    await writeMemoryPrivacy(path, { storage: "local_plaintext", sync: "off", learning: "on", retentionDays: null, captureKinds: [] });

    const settings = await readMemoryPrivacy(path);
    expect(memoryPrivacyAllowsCapture(settings)).toBe(false);
    expect(memoryPrivacyAllowsWrite(settings)).toBe(true);
  });

  test("mutates the policy atomically", async () => {
    const updated = await mutateMemoryPrivacy(path, (current) => ({ ...current, learning: "off", retentionDays: 30 }));

    expect(updated.learning).toBe("off");
    expect(updated.retentionDays).toBe(30);
    expect((await readMemoryPrivacy(path)).learning).toBe("off");
  });

  test("loads old privacy files with retention set to forever", async () => {
    await writeFile(path, JSON.stringify({ learning: "off" }), "utf8");

    expect(await readMemoryPrivacy(path)).toEqual({
      storage: "local_plaintext",
      sync: "off",
      learning: "off",
      retentionDays: null,
      captureKinds: MEMORY_CAPTURE_KINDS,
    });
  });

  test("prunes memory records older than the retention window", () => {
    const store = openMemoryStore(":memory:");
    try {
      store.remember({ kind: "fact", text: "old project", source: "s", createdAt: "2026-01-01T00:00:00.000Z" });
      store.remember({ kind: "fact", text: "recent project", source: "s", createdAt: "2026-06-01T00:00:00.000Z" });

      const pruned = pruneMemoryForPrivacy(
        store,
        { storage: "local_plaintext", sync: "off", learning: "on", retentionDays: 90, captureKinds: MEMORY_CAPTURE_KINDS },
        new Date("2026-06-08T00:00:00.000Z"),
      );

      expect(memoryRetentionCutoffIso(
        { storage: "local_plaintext", sync: "off", learning: "on", retentionDays: 90, captureKinds: MEMORY_CAPTURE_KINDS },
        new Date("2026-06-08T00:00:00.000Z"),
      )).toBe("2026-03-10T00:00:00.000Z");
      expect(pruned).toBe(1);
      expect(store.all().map((record) => record.text)).toEqual(["recent project"]);
    } finally {
      store.close();
    }
  });

  test("corrupt JSON is surfaced loudly", async () => {
    await writeFile(path, "{ nope", "utf8");

    await expect(readMemoryPrivacy(path)).rejects.toThrow("corrupt memory privacy store");
  });
});
