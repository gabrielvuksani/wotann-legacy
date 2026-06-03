import { test, expect, describe } from "bun:test";

import { formatAxTree } from "./perception";
import type { AxNode } from "./perception";

// The shape returned by Accessibility.getFullAXTree (from the live CDP spike).
const SPIKE_NODES: AxNode[] = [
  { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Spike Page" }, childIds: ["2", "3", "4"] },
  { nodeId: "2", role: { value: "heading" }, name: { value: "Hello" }, childIds: ["5"] },
  { nodeId: "3", role: { value: "button" }, name: { value: "Click me" }, childIds: ["6"] },
  { nodeId: "4", role: { value: "link" }, name: { value: "A link" }, childIds: ["7"] },
  { nodeId: "5", role: { value: "StaticText" }, name: { value: "Hello" } },
  { nodeId: "6", role: { value: "StaticText" }, name: { value: "Click me" } },
  { nodeId: "7", role: { value: "StaticText" }, name: { value: "A link" } },
];

describe("browser/perception formatAxTree", () => {
  test("renders a compact role+name outline, skipping noise roles", () => {
    const out = formatAxTree(SPIKE_NODES);
    expect(out).toContain('- RootWebArea "Spike Page"');
    expect(out).toContain('button "Click me"');
    expect(out).toContain('link "A link"');
    expect(out).toContain('heading "Hello"');
    expect(out).not.toContain("StaticText"); // noise is skipped
  });

  test("is hierarchical (children indented under the root)", () => {
    const lines = formatAxTree(SPIKE_NODES).split("\n");
    expect(lines[0]).toBe('- RootWebArea "Spike Page"');
    expect(lines[1]?.startsWith("  - ")).toBe(true);
  });

  test("empty input -> empty string", () => {
    expect(formatAxTree([])).toBe("");
  });

  test("survives a cyclic childId reference without looping forever", () => {
    const cyclic: AxNode[] = [
      { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "R" }, childIds: ["2"] },
      { nodeId: "2", role: { value: "group" }, name: { value: "G" }, childIds: ["1"] },
    ];
    const out = formatAxTree(cyclic);
    expect(out).toContain("RootWebArea");
    expect(out).toContain("group");
  });

  test("ignored nodes are skipped", () => {
    const nodes: AxNode[] = [
      { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "R" }, childIds: ["2"] },
      { nodeId: "2", role: { value: "button" }, name: { value: "hidden" }, ignored: true },
    ];
    expect(formatAxTree(nodes)).not.toContain("hidden");
  });
});
