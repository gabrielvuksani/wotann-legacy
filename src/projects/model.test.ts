import { test, expect, describe } from "bun:test";

import {
  PALETTE,
  paletteColor,
  nextOrder,
  makeProject,
  addProject,
  updateProject,
  reorderProjects,
  projectById,
  sortByOrder,
  projectKind,
  renderProjectContext,
} from "./model";
import type { Project } from "./types";

const at = "2026-06-04T12:00:00.000Z";

function sample(over: Partial<Project> = {}): Project {
  return {
    id: "p1",
    name: "Lisbon trip",
    color: "#B0552F",
    instructions: "",
    folder: null,
    branch: null,
    order: 0,
    createdAt: at,
    ...over,
  };
}

describe("projects/model (pure transforms)", () => {
  test("paletteColor wraps around the palette", () => {
    expect(paletteColor(0)).toBe(PALETTE[0]!);
    expect(paletteColor(PALETTE.length)).toBe(PALETTE[0]!);
    expect(paletteColor(PALETTE.length + 1)).toBe(PALETTE[1]!);
  });

  test("nextOrder is one past the current max (0 for an empty list)", () => {
    expect(nextOrder([])).toBe(0);
    expect(nextOrder([sample({ order: 0 }), sample({ id: "p2", order: 3 })])).toBe(4);
  });

  test("makeProject fills defaults: next order, palette color by index, trimmed name, empty instructions", () => {
    const existing = [sample()];
    const p = makeProject({ name: "  Home & admin  " }, existing, "p2", at);
    expect(p).toEqual({
      id: "p2",
      name: "Home & admin",
      color: PALETTE[1]!, // existing.length === 1 -> second palette color
      instructions: "",
      folder: null,
      branch: null,
      order: 1,
      createdAt: at,
    });
  });

  test("makeProject respects explicit color, instructions, folder, and branch", () => {
    const p = makeProject(
      { name: "wotann.com", color: "#5E7E48", instructions: "  ship small PRs  ", folder: "/code/wotann", branch: "main" },
      [],
      "p3",
      at,
    );
    expect(p.color).toBe("#5E7E48");
    expect(p.instructions).toBe("ship small PRs");
    expect(p.folder).toBe("/code/wotann");
    expect(p.branch).toBe("main");
    expect(p.order).toBe(0);
  });

  test("addProject returns a new list and never mutates the original", () => {
    const list = [sample()];
    const p2 = makeProject({ name: "Two" }, list, "p2", at);
    const next = addProject(list, p2);
    expect(next).toHaveLength(2);
    expect(list).toHaveLength(1); // original untouched
    expect(next[1]).toBe(p2);
  });

  test("updateProject patches only the target, immutably, trimming name and instructions", () => {
    const list = [sample(), sample({ id: "p2", name: "Other" })];
    const next = updateProject(list, "p1", { name: "  Renamed  ", instructions: "  be brief  " });
    expect(next[0]?.name).toBe("Renamed");
    expect(next[0]?.instructions).toBe("be brief");
    expect(next[1]?.name).toBe("Other"); // sibling untouched
    expect(list[0]?.name).toBe("Lisbon trip"); // original untouched
  });

  test("updateProject can clear a folder back to null (un-code a project)", () => {
    const list = [sample({ folder: "/code/x", branch: "main" })];
    const next = updateProject(list, "p1", { folder: null, branch: null });
    expect(next[0]?.folder).toBeNull();
    expect(next[0]?.branch).toBeNull();
  });

  test("updateProject of an unknown id changes nothing", () => {
    const list = [sample()];
    expect(updateProject(list, "nope", { name: "X" })).toEqual(list);
  });

  test("reorderProjects reassigns order 0..n by the given id sequence; unlisted ids fall to the end", () => {
    const list = [
      sample({ id: "a", order: 0 }),
      sample({ id: "b", order: 1 }),
      sample({ id: "c", order: 2 }),
    ];
    const next = reorderProjects(list, ["c", "a"]); // b not listed -> last
    const byId = Object.fromEntries(next.map((p) => [p.id, p.order]));
    expect(byId).toEqual({ c: 0, a: 1, b: 2 });
    expect(list[0]?.order).toBe(0); // original untouched
  });

  test("projectById finds by id or returns undefined", () => {
    const list = [sample(), sample({ id: "p2" })];
    expect(projectById(list, "p2")?.id).toBe("p2");
    expect(projectById(list, "missing")).toBeUndefined();
  });

  test("sortByOrder returns a new ascending-order list", () => {
    const list = [sample({ id: "b", order: 2 }), sample({ id: "a", order: 0 })];
    expect(sortByOrder(list).map((p) => p.id)).toEqual(["a", "b"]);
    expect(list[0]?.id).toBe("b"); // original untouched
  });

  test("projectKind is code when a folder is bound, context otherwise", () => {
    expect(projectKind(sample({ folder: "/code/x" }))).toBe("code");
    expect(projectKind(sample({ folder: null }))).toBe("context");
  });

  test("renderProjectContext is null without instructions, and names the project when present", () => {
    expect(renderProjectContext(sample({ instructions: "" }))).toBeNull();
    const block = renderProjectContext(sample({ name: "Lisbon trip", instructions: "Prefer quiet areas." }));
    expect(block).toContain("Lisbon trip");
    expect(block).toContain("Prefer quiet areas.");
  });
});
