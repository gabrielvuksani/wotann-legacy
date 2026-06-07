import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  defaultMemoryPrivacy,
  memoryPrivacyAllowsWrite,
  mutateMemoryPrivacy,
  readMemoryPrivacy,
  writeMemoryPrivacy,
} from "./privacy";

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
    expect(memoryPrivacyAllowsWrite(settings)).toBe(true);
  });

  test("persists only the learning toggle; storage and sync stay locked", async () => {
    await writeMemoryPrivacy(path, { storage: "local_plaintext", sync: "off", learning: "off" });

    const settings = await readMemoryPrivacy(path);
    expect(settings).toEqual({ storage: "local_plaintext", sync: "off", learning: "off" });
    expect(memoryPrivacyAllowsWrite(settings)).toBe(false);
  });

  test("mutates the policy atomically", async () => {
    const updated = await mutateMemoryPrivacy(path, (current) => ({ ...current, learning: "off" }));

    expect(updated.learning).toBe("off");
    expect((await readMemoryPrivacy(path)).learning).toBe("off");
  });

  test("corrupt JSON is surfaced loudly", async () => {
    await writeFile(path, "{ nope", "utf8");

    await expect(readMemoryPrivacy(path)).rejects.toThrow("corrupt memory privacy store");
  });
});
