import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defaultRegistry } from "../index";

const reg = defaultRegistry();
const search = reg.get("files_search")!;
const read = reg.get("files_read")!;
const list = reg.get("files_list")!;
const readMany = reg.get("files_read_many")!;

describe("tools/builtins files_search + files_read", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "agentic-tools-"));
    await writeFile(join(root, "notes.md"), "remember to buy milk", "utf8");
    await mkdir(join(root, "sub"), { recursive: true });
    await writeFile(join(root, "sub", "todo.txt"), "call the dentist tomorrow", "utf8");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("files_search matches by filename", async () => {
    const res = await search.invoke({ query: "notes" }, { root });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("notes.md");
  });

  test("files_search matches by file content", async () => {
    const res = await search.invoke({ query: "dentist" }, { root });
    expect(res.ok).toBe(true);
    expect(res.content).toContain(join("sub", "todo.txt"));
  });

  test("files_search reports no matches cleanly", async () => {
    const res = await search.invoke({ query: "zzz-not-here" }, { root });
    expect(res.ok).toBe(true);
    expect(res.content.toLowerCase()).toContain("no files");
  });

  test("files_read reads a file's contents", async () => {
    const res = await read.invoke({ path: "notes.md" }, { root });
    expect(res.ok).toBe(true);
    expect(res.content).toBe("remember to buy milk");
  });

  test("files_read refuses to escape the workspace", async () => {
    const res = await read.invoke({ path: "../../../etc/passwd" }, { root });
    expect(res.ok).toBe(false);
    expect(res.content.toLowerCase()).toContain("escape");
  });

  test("files_read reports a missing file as a failure, not a crash", async () => {
    const res = await read.invoke({ path: "ghost.txt" }, { root });
    expect(res.ok).toBe(false);
  });

  test("files_list returns files with byte sizes, largest first", async () => {
    const res = await list.invoke({}, { root });
    expect(res.ok).toBe(true);
    const lines = res.content.split("\n");
    // sub/todo.txt (25 bytes) is larger than notes.md (20 bytes), so it comes first
    expect(lines[0]).toContain(join("sub", "todo.txt"));
    expect(lines[0]).toMatch(/^\d+\t/); // "<bytes>\t<path>"
    expect(res.content).toContain("notes.md");
  });

  test("files_read_many reads multiple files in one call", async () => {
    const res = await readMany.invoke({ paths: ["notes.md", join("sub", "todo.txt")] }, { root });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("FILE: notes.md");
    expect(res.content).toContain("remember to buy milk");
    expect(res.content).toContain("call the dentist tomorrow");
  });

  test("files_read_many reports a bad path inline without failing the whole call", async () => {
    const res = await readMany.invoke({ paths: ["notes.md", "../../../etc/passwd"] }, { root });
    expect(res.ok).toBe(true); // partial success - the call itself didn't fail
    expect(res.content).toContain("remember to buy milk"); // the good file still read
    expect(res.content).toContain("ERROR"); // the bad path flagged inline
    expect(res.content.toLowerCase()).toContain("escape"); // and confined (path guard ran)
  });
});
