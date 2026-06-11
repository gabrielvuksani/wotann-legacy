import { test, expect, describe } from "bun:test";

import { BrowserTargetNotFoundError, formatAxTree, findTarget, boxCenter, stitchOutline, targetCandidates } from "./perception";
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

  test("targetCandidates suggests nearby actionable role/name pairs", () => {
    expect(targetCandidates(TARGETS, "button", "Sign out", 3)).toEqual([
      { role: "button", name: "Sign in" },
      { role: "link", name: "Sign in to your account" },
    ]);
  });

  test("target miss errors include candidate data for self-correction", () => {
    const candidates = targetCandidates(TARGETS, "button", "Sign out", 2);
    const err = new BrowserTargetNotFoundError({ role: "button", name: "Sign out" }, candidates);
    expect(err.message).toContain('could not find a button named "Sign out"');
    expect(err.message).toContain('button "Sign in"');
    expect(err.toolData).toEqual({ target: { role: "button", name: "Sign out" }, candidates });
  });
});

describe("browser/perception boxCenter", () => {
  test("computes the center of a content quad", () => {
    expect(boxCenter([0, 0, 10, 0, 10, 10, 0, 10])).toEqual({ x: 5, y: 5 });
  });
});

describe("browser/perception stitchOutline", () => {
  test("returns the main outline unchanged when there are no frames", () => {
    expect(stitchOutline("- RootWebArea \"P\"", [])).toBe('- RootWebArea "P"');
  });

  test("appends each frame's outline under an indented [iframe N] marker", () => {
    const out = stitchOutline('- RootWebArea "Main"', ['- RootWebArea "Inner"\n  - button "Buy"']);
    expect(out).toContain('- RootWebArea "Main"');
    expect(out).toContain("- [iframe 1]");
    expect(out).toContain('  - RootWebArea "Inner"'); // frame content indented under the marker
    expect(out).toContain('    - button "Buy"');
  });

  test("numbers multiple frames and drops empty ones", () => {
    const out = stitchOutline("main", ["", '- link "A"', "   "]);
    expect(out).toContain("- [iframe 1]");
    expect(out).not.toContain("- [iframe 2]"); // the two empty frames were dropped, leaving one
    expect(out).toContain('  - link "A"');
  });
});
