import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { humanLoopClass } from "../../access/human-loop";
import {
  FINDER_SELECTION_SCRIPT,
  finderOpenSelection,
  finderOpenSelectionWithRunners,
  finderSelection,
  finderSelectionWithRunner,
  parseFinderSelection,
} from "./finder";
import type { OsascriptResult } from "./osascript";

describe("finder_selection", () => {
  test("parses bounded unique selected paths", () => {
    expect(parseFinderSelection("/tmp/A.txt\n\n/tmp/A.txt\n/tmp/B.txt\n/tmp/C.txt\n", 2)).toEqual([
      "/tmp/A.txt",
      "/tmp/B.txt",
    ]);
  });

  test("returns bounded structured metadata from a runner", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wotann-finder-selection-test-"));
    const note = join(dir, "Note.md");
    const missing = join(dir, "Missing.md");
    await writeFile(note, "selected note");
    const runner = async (script: string, args: readonly string[]): Promise<OsascriptResult> => {
      expect(script).toBe(FINDER_SELECTION_SCRIPT);
      expect(args).toEqual([]);
      return { ok: true, output: `${note}\n${missing}\n${join(dir, "Ignored.md")}\n` };
    };
    try {
      const result = await finderSelectionWithRunner({ limit: 2 }, { root: dir }, runner);
      expect(result.ok).toBe(true);
      expect(result.content).toContain("Finder has 2 selected items");
      expect(result.content).toContain("Selection was truncated");
      const data = result.data as {
        resultCount: number;
        truncated: boolean;
        results: readonly {
          path: string;
          name: string;
          parent: string;
          kind: string;
          bytes?: number;
          modifiedAt?: string;
          suggestedActions: readonly { tool: string; arguments: Record<string, string>; requiresConfirmation?: boolean }[];
        }[];
      };
      expect(data).toMatchObject({ resultCount: 2, truncated: true });
      expect(data.results[0]).toMatchObject({ path: note, name: "Note.md", parent: dir, kind: "file", bytes: 13 });
      expect(data.results[0]?.modifiedAt).toBeString();
      expect(data.results[0]?.suggestedActions).toEqual([
        { tool: "reveal_in_finder", arguments: { path: note } },
        { tool: "open_item", arguments: { target: note }, requiresConfirmation: true },
      ]);
      expect(data.results[1]).toMatchObject({ path: missing, name: "Missing.md", parent: dir, kind: "unknown" });
      expect(data.results[1]?.suggestedActions).toEqual([
        { tool: "reveal_in_finder", arguments: { path: missing } },
        { tool: "open_item", arguments: { target: missing }, requiresConfirmation: true },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("reports empty Finder selection clearly", async () => {
    const runner = async (): Promise<OsascriptResult> => ({ ok: true, output: "" });
    const result = await finderSelectionWithRunner({}, { root: "/tmp" }, runner);
    expect(result.ok).toBe(true);
    expect(result.content).toBe("Finder has no selected files or folders.");
    expect(result.data).toMatchObject({ resultCount: 0, truncated: false, results: [] });
  });

  test("reports runner failures without throwing", async () => {
    const runner = async (): Promise<OsascriptResult> => ({ ok: false, output: "", error: "Automation denied" });
    const result = await finderSelectionWithRunner({}, { root: "/tmp" }, runner);
    expect(result.ok).toBe(false);
    expect(result.content).toContain("Automation denied");
  });

  test("is a Mac-observation tool that asks first", () => {
    expect(finderSelection.risk).toBe("caution");
    expect(humanLoopClass("finder_selection")).toBe("desktop_observe");
  });
});

describe("finder_open_selection", () => {
  test("opens only the bounded selected items and returns metadata", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wotann-finder-open-test-"));
    const one = join(dir, "One.md");
    const two = join(dir, "Two.md");
    const three = join(dir, "Three.md");
    await writeFile(one, "one");
    await writeFile(two, "two");
    await writeFile(three, "three");
    const opened: string[] = [];
    const runner = async (script: string, args: readonly string[]): Promise<OsascriptResult> => {
      expect(script).toBe(FINDER_SELECTION_SCRIPT);
      expect(args).toEqual([]);
      return { ok: true, output: `${one}\n${two}\n${three}\n` };
    };
    try {
      const result = await finderOpenSelectionWithRunners(
        { limit: 2 },
        { root: dir },
        runner,
        async (path) => {
          opened.push(path);
          return { ok: true };
        },
      );
      expect(result.ok).toBe(true);
      expect(opened).toEqual([one, two]);
      expect(result.content).toContain("Opened 2 selected Finder items");
      expect(result.content).toContain("1 additional selected item was not opened");
      const data = result.data as {
        selectedCount: number;
        openedCount: number;
        truncated: boolean;
        opened: readonly { path: string; name: string; kind: string }[];
      };
      expect(data).toMatchObject({ selectedCount: 3, openedCount: 2, truncated: true });
      expect(data.opened[0]).toMatchObject({ path: one, name: "One.md", kind: "file" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("reports partial open failures honestly", async () => {
    const runner = async (): Promise<OsascriptResult> => ({ ok: true, output: "/tmp/A.md\n/tmp/B.md\n" });
    const opened: string[] = [];
    const result = await finderOpenSelectionWithRunners(
      { limit: 2 },
      { root: "/tmp" },
      runner,
      async (path) => {
        opened.push(path);
        return path.endsWith("B.md") ? { ok: false, error: "blocked by LaunchServices" } : { ok: true };
      },
    );
    expect(result.ok).toBe(false);
    expect(opened).toEqual(["/tmp/A.md", "/tmp/B.md"]);
    expect(result.content).toContain("Opened 1 selected Finder item");
    expect(result.content).toContain("blocked by LaunchServices");
    expect(result.data).toMatchObject({ selectedCount: 2, openedCount: 1, failedPath: "/tmp/B.md" });
  });

  test("empty Finder selections do not call the opener", async () => {
    const runner = async (): Promise<OsascriptResult> => ({ ok: true, output: "" });
    let opened = false;
    const result = await finderOpenSelectionWithRunners(
      {},
      { root: "/tmp" },
      runner,
      async () => {
        opened = true;
        return { ok: true };
      },
    );
    expect(result.ok).toBe(true);
    expect(result.content).toBe("Finder has no selected files or folders to open.");
    expect(opened).toBe(false);
    expect(result.data).toMatchObject({ selectedCount: 0, openedCount: 0, truncated: false, opened: [] });
  });

  test("is a Mac-control tool that asks first", () => {
    expect(finderOpenSelection.risk).toBe("caution");
    expect(humanLoopClass("finder_open_selection")).toBe("desktop_control");
  });
});
