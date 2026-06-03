import { test, expect, describe } from "bun:test";

import { formatAxTree, findTarget, boxCenter } from "./perception";
import type { AxNode } from "./perception";

const TARGETS: AxNode[] = [
  { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "P" }, childIds: ["2", "3", "4", "5"] },
  { nodeId: "2", role: { value: "button" }, name: { value: "Sign in" }, backendDOMNodeId: 100 },
  { nodeId: "3", role: { value: "textbox" }, name: { value: "Search box" }, backendDOMNodeId: 200 },
  { nodeId: "4", role: { value: "link" }, name: { value: "Sign in to your account" }, backendDOMNodeId: 300 },
  { nodeId: "5", role: { value: "button" }, name: { value: "No DOM node" } }, // no backendDOMNodeId
];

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

describe("browser/perception findTarget", () => {
  test("matches by role + exact name, returning the backing DOM node", () => {
    expect(findTarget(TARGETS, "button", "Sign in")?.backendDOMNodeId).toBe(100);
  });

  test("matches by substring when there is no exact name", () => {
    expect(findTarget(TARGETS, "textbox", "search")?.backendDOMNodeId).toBe(200);
  });

  test("role disambiguates same-named elements (link vs button)", () => {
    expect(findTarget(TARGETS, "link", "Sign in")?.backendDOMNodeId).toBe(300);
    expect(findTarget(TARGETS, "button", "Sign in")?.backendDOMNodeId).toBe(100);
  });

  test("ignores candidates without a backing DOM node", () => {
    expect(findTarget(TARGETS, "button", "No DOM node")).toBe(null);
  });

  test("returns null when nothing matches", () => {
    expect(findTarget(TARGETS, "button", "Log out")).toBe(null);
  });

  test("an empty role matches by name alone", () => {
    expect(findTarget(TARGETS, "", "Search box")?.backendDOMNodeId).toBe(200);
  });
});

describe("browser/perception boxCenter", () => {
  test("computes the center of a content quad", () => {
    expect(boxCenter([0, 0, 10, 0, 10, 10, 0, 10])).toEqual({ x: 5, y: 5 });
  });
});
