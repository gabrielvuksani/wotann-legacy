import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { filesWrite, filesRestore } from "./files-write";
import { filesMove } from "./files-move";

describe("tools/builtins files_write + files_restore", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "agentic-write-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("file-changing tools are caution-risk, so the driver requires confirmation", () => {
    expect(filesWrite.risk).toBe("caution");
    expect(filesRestore.risk).toBe("caution");
    expect(filesMove.risk).toBe("caution");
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

  test("moves or renames a file and can be undone by moving it back", async () => {
    await writeFile(join(root, "old.txt"), "keep me", "utf8");

    const move = await filesMove.invoke({ from: "old.txt", to: "folder/new.txt" }, { root });
    expect(move.ok).toBe(true);
    expect(move.content).toContain("Undo");
    expect(await readFile(join(root, "folder/new.txt"), "utf8")).toBe("keep me");

    const undo = await filesMove.invoke({ from: "folder/new.txt", to: "old.txt" }, { root });
    expect(undo.ok).toBe(true);
    expect(await readFile(join(root, "old.txt"), "utf8")).toBe("keep me");
  });

  test("move refuses to overwrite an existing file", async () => {
    await writeFile(join(root, "from.txt"), "source", "utf8");
    await writeFile(join(root, "to.txt"), "target", "utf8");

    const move = await filesMove.invoke({ from: "from.txt", to: "to.txt" }, { root });
    expect(move.ok).toBe(false);
    expect(move.content.toLowerCase()).toContain("already exists");
    expect(await readFile(join(root, "from.txt"), "utf8")).toBe("source");
    expect(await readFile(join(root, "to.txt"), "utf8")).toBe("target");
  });

  test("refuses to escape the workspace", async () => {
    const res = await filesWrite.invoke({ path: "../../../tmp/evil.txt", content: "x" }, { root });
    expect(res.ok).toBe(false);
    expect(res.content.toLowerCase()).toContain("escape");

    const move = await filesMove.invoke({ from: "safe.txt", to: "../../../tmp/evil.txt" }, { root });
    expect(move.ok).toBe(false);
    expect(move.content.toLowerCase()).toContain("escape");
  });
});
