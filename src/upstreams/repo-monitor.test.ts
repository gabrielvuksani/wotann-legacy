import { describe, expect, test } from "bun:test";
import {
  TRACKED_UPSTREAM_REPOS,
  fetchTrackedRepoRows,
  githubRepoApiUrl,
  isMonitorFailure,
  isMonitoredRepo,
  monitorRepoFromGithub,
  renderRepoMonitorMarkdown,
} from "./repo-monitor";

describe("upstream repo monitor", () => {
  test("tracks the named #120 computer-use and browser-use upstreams", () => {
    expect(TRACKED_UPSTREAM_REPOS.map((r) => r.repo)).toEqual([
      "trycua/cua",
      "bytedance/UI-TARS-desktop",
      "xlang-ai/OpenCUA",
      "microsoft/UFO",
      "BasedHardware/omi",
      "browser-use/browser-use",
    ]);
    expect(TRACKED_UPSTREAM_REPOS.flatMap((r) => r.tasks)).toContain("#120");
  });

  test("builds GitHub API URLs without guessing alternate hosts", () => {
    expect(githubRepoApiUrl("trycua/cua")).toBe("https://api.github.com/repos/trycua/cua");
  });

  test("normalizes GitHub repo metadata into a monitor row", () => {
    const row = monitorRepoFromGithub(
      TRACKED_UPSTREAM_REPOS[0]!,
      {
        full_name: "trycua/cua",
        html_url: "https://github.com/trycua/cua",
        description: "Open-source infrastructure for Computer-Use Agents.",
        stargazers_count: 1234,
        pushed_at: "2026-06-01T00:00:00Z",
        updated_at: "2026-06-02T00:00:00Z",
        default_branch: "main",
        archived: false,
        license: { spdx_id: "MIT", name: "MIT License" },
      },
      new Date("2026-06-08T00:00:00Z"),
    );
    expect(row).toMatchObject({
      repo: "trycua/cua",
      stars: 1234,
      freshness: "hot",
      daysSincePush: 7,
      license: "MIT",
    });
  });

  test("treats invalid pushed_at values as unknown instead of fresh", () => {
    const row = monitorRepoFromGithub(
      TRACKED_UPSTREAM_REPOS[0]!,
      { full_name: "trycua/cua", pushed_at: "not-a-date" },
      new Date("2026-06-08T00:00:00Z"),
    );
    expect(row.freshness).toBe("unknown");
    expect(row.daysSincePush).toBeNull();
  });

  test("renders a reviewable markdown digest grouped by area", () => {
    const row = monitorRepoFromGithub(
      TRACKED_UPSTREAM_REPOS.find((r) => r.repo === "browser-use/browser-use")!,
      {
        full_name: "browser-use/browser-use",
        html_url: "https://github.com/browser-use/browser-use",
        stargazers_count: 98765,
        pushed_at: "2026-06-06T00:00:00Z",
        default_branch: "main",
        license: { spdx_id: "MIT" },
      },
      new Date("2026-06-08T00:00:00Z"),
    );
    const md = renderRepoMonitorMarkdown([row], new Date("2026-06-08T00:00:00Z"));
    expect(md).toContain("# Upstream Repo Monitor");
    expect(md).toContain("browser-use / browser-use/browser-use");
    expect(md).toContain("Wotann tasks: #70, #72, #112, #120");
    expect(md).toContain("Watch for:");
  });

  test("fetchTrackedRepoRows records fetch failures without throwing away other rows", async () => {
    const rows = await fetchTrackedRepoRows(TRACKED_UPSTREAM_REPOS.slice(0, 2), {
      now: new Date("2026-06-08T00:00:00Z"),
      fetchImpl: async (url) => {
        if (String(url).includes("trycua")) {
          return new Response(
            JSON.stringify({ full_name: "trycua/cua", html_url: "https://github.com/trycua/cua", pushed_at: "2026-06-08T00:00:00Z" }),
            { status: 200 },
          );
        }
        return new Response("not found", { status: 404 });
      },
    });
    expect(rows.some(isMonitoredRepo)).toBe(true);
    expect(rows.some(isMonitorFailure)).toBe(true);
  });
});
