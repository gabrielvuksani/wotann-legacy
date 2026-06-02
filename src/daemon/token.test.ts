import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { generateToken, loadOrCreateToken } from "./token";

describe("daemon/token", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-token-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("generates a 32-byte (64 hex char) token", () => {
    expect(generateToken()).toMatch(/^[0-9a-f]{64}$/);
  });

  test("creates a token file with 0600 permissions, then reuses it", async () => {
    const path = join(dir, "sub", "token");
    const first = await loadOrCreateToken(path);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect((await readFile(path, "utf8")).trim()).toBe(first);

    const mode = (await stat(path)).mode & 0o777;
    expect(mode).toBe(0o600);

    const second = await loadOrCreateToken(path);
    expect(second).toBe(first); // stable across calls
  });
});
