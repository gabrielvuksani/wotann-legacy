import { test, expect, describe } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { confinePath } from "./path-confinement";

describe("tools/guards/path-confinement", () => {
  const root = "/tmp/ws";

  test("allows a file directly in the workspace", () => {
    expect(confinePath(root, "a.txt")).toBe(resolve(root, "a.txt"));
  });

  test("allows a nested file", () => {
    expect(confinePath(root, "sub/dir/a.txt")).toBe(resolve(root, "sub/dir/a.txt"));
  });

  test("returns the root itself for '.'", () => {
    expect(confinePath(root, ".")).toBe(resolve(root));
  });

  test("allows an absolute path that lands inside the root", () => {
    expect(confinePath(root, resolve(root, "x.txt"))).toBe(resolve(root, "x.txt"));
  });

  test("rejects parent traversal", () => {
    expect(() => confinePath(root, "../escape")).toThrow(/escapes workspace/);
    expect(() => confinePath(root, "a/../../escape")).toThrow(/escapes workspace/);
  });

  test("rejects an absolute path outside the root", () => {
    expect(() => confinePath(root, "/etc/passwd")).toThrow(/escapes workspace/);
  });

  // A symlink that already lives inside the workspace must not become a way out:
  // node:fs dereferences symlinks on read/write/rename, so a lexical-only guard
  // would happily hand back a path that escapes once the OS follows the link.
  test("rejects a path that escapes through an in-workspace symlink", () => {
    const base = mkdtempSync(join(tmpdir(), "wotann-confine-"));
    try {
      const ws = join(base, "ws");
      mkdirSync(ws);
      const outside = join(base, "secret");
      mkdirSync(outside);
      writeFileSync(join(outside, "k.txt"), "secret");
      symlinkSync(outside, join(ws, "link")); // ws/link -> ../secret (outside the workspace)

      // The escape must be refused even though it is lexically inside ws.
      expect(() => confinePath(ws, "link/k.txt")).toThrow(/escapes workspace/);
      expect(() => confinePath(ws, "link")).toThrow(/escapes workspace/);

      // A real file genuinely inside the workspace still resolves (lexical path).
      writeFileSync(join(ws, "ok.txt"), "x");
      expect(confinePath(ws, "ok.txt")).toBe(resolve(ws, "ok.txt"));
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("still works lexically when the workspace does not exist on disk", () => {
    // The pre-existing callers pass roots that may not exist; keep that contract.
    expect(confinePath("/tmp/does-not-exist-ws", "a/b.txt")).toBe(resolve("/tmp/does-not-exist-ws", "a/b.txt"));
  });
});
