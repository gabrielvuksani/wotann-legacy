import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { humanLoopClass } from "../../access/human-loop";
import { parseSpotlightPaths, spotlightArgv, spotlightSearch, spotlightSearchWithRunner, type SpotlightRunner } from "./spotlight";

describe("spotlight_search", () => {
  test("builds mdfind argv without shell interpolation", () => {
    expect(spotlightArgv("/Users/gabriel", "kMDItemFSName == '*.pdf'")).toEqual([
      "/usr/bin/mdfind",
      "-onlyin",
      "/Users/gabriel",
      "kMDItemFSName == '*.pdf'",
    ]);
  });

  test("parses bounded unique paths", () => {
    expect(parseSpotlightPaths("/a/report.pdf\n\n/a/report.pdf\n/b/tax.pdf\n/c/notes.txt\n", 2)).toEqual([
      "/a/report.pdf",
      "/b/tax.pdf",
    ]);
  });

  test("returns bounded structured metadata from a runner", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wotann-spotlight-test-"));
    const report = join(dir, "Report.md");
    const missing = join(dir, "Missing.md");
    await writeFile(report, "quarterly notes");
    const runner: SpotlightRunner = async (argv, options) => {
      expect(argv).toEqual(["/usr/bin/mdfind", "-onlyin", dir, "quarterly"]);
      expect(options.timeoutMs).toBeGreaterThan(0);
      expect(options.maxBytes).toBeGreaterThan(0);
      return { ok: true, stdout: `${report}\n${missing}\n`, truncated: true };
    };
    try {
      const result = await spotlightSearchWithRunner({ query: "quarterly", scope: "workspace", limit: 5 }, { root: dir }, runner);
      expect(result.ok).toBe(true);
      expect(result.content).toContain("Spotlight found 2 results");
      expect(result.content).toContain("Results were truncated");
      const data = result.data as {
        query: string;
        scope: string;
        resultCount: number;
        truncated: boolean;
        results: readonly {
          path: string;
          name: string;
          parent: string;
          kind: string;
          bytes?: number;
          modifiedAt?: string;
          suggestedActions?: unknown;
        }[];
      };
      expect(data).toMatchObject({
        query: "quarterly",
        scope: "workspace",
        resultCount: 2,
        truncated: true,
      });
      expect(data.results[0]).toMatchObject({ path: report, name: "Report.md", parent: dir, kind: "file", bytes: 15 });
      expect(data.results[0]?.modifiedAt).toBeString();
      expect(data.results[0]?.suggestedActions).toEqual([
        { tool: "reveal_in_finder", arguments: { path: report } },
        { tool: "open_item", arguments: { target: report }, requiresConfirmation: true },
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

  test("reports runner failures without throwing", async () => {
    const runner: SpotlightRunner = async () => ({ ok: false, stdout: "", stderr: "Spotlight disabled" });
    const result = await spotlightSearchWithRunner({ query: "invoice" }, { root: "/tmp" }, runner);
    expect(result.ok).toBe(false);
    expect(result.content).toContain("Spotlight disabled");
  });

  test("is a Mac-observation tool that asks first", () => {
    expect(spotlightSearch.risk).toBe("caution");
    expect(humanLoopClass("spotlight_search")).toBe("desktop_observe");
  });
});
