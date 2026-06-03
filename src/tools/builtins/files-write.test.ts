import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { filesWrite, filesRestore } from "./files-write";

describe("tools/builtins files_write + files_restore", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "agentic-write-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("both are caution-risk, so the driver requires confirmation", () => {
    expect(filesWrite.risk).toBe("caution");
    expect(filesRestore.risk).toBe("caution");
  });

  test("creates a new file (and any parent directories)", async () => {
    const res = await filesWrite.invoke({ path: "notes/todo.md", content: "buy milk" }, { root });
    expect(res.ok).toBe(true);
    expect(res.content.toLowerCase()).toContain("created");
    expect(await readFile(join(root, "notes/todo.md"), "utf8")).toBe("buy milk");
  });

  test("overwriting backs up the previous version, and restore undoes it", async () => {
    await writeFile(join(root, "f.txt"), "v1 original", "utf8");

    const w = await filesWrite.invoke({ path: "f.txt", content: "v2 new" }, { root });
    expect(w.ok).toBe(true);
    expect((w.data as { overwrote?: boolean }).overwrote).toBe(true);
    expect(await readFile(join(root, "f.txt"), "utf8")).toBe("v2 new");

    const r = await filesRestore.invoke({ path: "f.txt" }, { root });
    expect(r.ok).toBe(true);
    expect(await readFile(join(root, "f.txt"), "utf8")).toBe("v1 original"); // undone
  });

  test("restore with no backup fails as a value, not a crash", async () => {
    const r = await filesRestore.invoke({ path: "never-written.txt" }, { root });
    expect(r.ok).toBe(false);
    expect(r.content.toLowerCase()).toContain("no backup");
  });

  test("refuses to escape the workspace", async () => {
    const res = await filesWrite.invoke({ path: "../../../tmp/evil.txt", content: "x" }, { root });
    expect(res.ok).toBe(false);
    expect(res.content.toLowerCase()).toContain("escape");
  });
});
