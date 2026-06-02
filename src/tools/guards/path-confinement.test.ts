import { test, expect, describe } from "bun:test";
import { resolve } from "node:path";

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
});
