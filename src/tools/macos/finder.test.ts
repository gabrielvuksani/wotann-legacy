import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { humanLoopClass } from "../../access/human-loop";
import {
  FINDER_SELECTION_SCRIPT,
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
        results: readonly { path: string; name: string; parent: string; kind: string; bytes?: number; modifiedAt?: string }[];
      };
      expect(data).toMatchObject({ resultCount: 2, truncated: true });
      expect(data.results[0]).toMatchObject({ path: note, name: "Note.md", parent: dir, kind: "file", bytes: 13 });
      expect(data.results[0]?.modifiedAt).toBeString();
      expect(data.results[1]).toMatchObject({ path: missing, name: "Missing.md", parent: dir, kind: "unknown" });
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
