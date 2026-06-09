import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { browseDownloadFile } from "./download-tool";
import type { BrowserSession, PageView } from "./session";

const current: PageView = {
  url: "https://example.com/downloads",
  title: "Downloads",
  state: "page-current",
  snapshot: '- RootWebArea "Downloads"\n  - link "Export CSV"',
  text: "Export CSV",
};

function fakeBrowser(downloadPath: string, calls: Array<{ role: string; name: string }>): BrowserSession {
  return {
    read: async () => current,
    currentPage: async () => current,
    findText: async () => ({ view: current, matches: [] }),
    waitFor: async () => current,
    extract: async (kind) => ({ kind, items: [] }),
    screenshot: async () => ({ url: current.url, title: current.title, pageState: current.state, imageUrl: "data:image/png;base64,abc", width: 1, height: 1 }),
    tabs: async () => [],
    switchToTab: async () => current,
    blockedRequests: () => [],
    click: async () => current,
    hover: async () => current,
    type: async () => current,
    select: async () => current,
    upload: async () => current,
    async download(target) {
      calls.push(target);
      return {
        url: "https://example.com/downloads",
        title: "Downloads",
        pageState: "page-after-download",
        snapshot: '- RootWebArea "Downloads"\n  - text "Ready"',
        text: "Ready",
        fileName: "report.csv",
        path: downloadPath,
        bytes: 13,
      };
    },
    press: async () => current,
    scroll: async () => current,
    back: async () => current,
    undo: async () => current,
    allows: () => true,
    allow: () => {},
    setAllowlist: () => {},
    close: async () => {},
  };
}

describe("browser/download-tool", () => {
  test("downloads through the browser and saves to a requested workspace path", async () => {
    const root = await mkdtemp(join(tmpdir(), "agentic-browser-download-root-"));
    const source = join(root, "chrome-report.csv");
    const calls: Array<{ role: string; name: string }> = [];
    await writeFile(source, "a,b\n1,2\n", "utf8");
    try {
      const res = await browseDownloadFile.invoke(
        { role: "link", name: "Export CSV", path: "reports/export.csv", pageState: current.state },
        { root, browser: fakeBrowser(source, calls) },
      );
      expect(res.ok).toBe(true);
      expect(res.content).toContain("Downloaded report.csv to reports/export.csv");
      expect(await readFile(join(root, "reports", "export.csv"), "utf8")).toBe("a,b\n1,2\n");
      expect(calls).toEqual([{ role: "link", name: "Export CSV" }]);
      expect(res.data).toMatchObject({ path: "reports/export.csv", fileName: "report.csv", bytes: 8, pageState: "page-after-download" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("chooses a non-overwriting default downloads path", async () => {
    const root = await mkdtemp(join(tmpdir(), "agentic-browser-download-root-"));
    const source = join(root, "chrome-report.csv");
    const calls: Array<{ role: string; name: string }> = [];
    await writeFile(source, "new report", "utf8");
    await mkdir(join(root, "downloads"), { recursive: true });
    await writeFile(join(root, "downloads", "report.csv"), "old report", "utf8");
    try {
      const res = await browseDownloadFile.invoke(
        { role: "link", name: "Export CSV", pageState: current.state },
        { root, browser: fakeBrowser(source, calls) },
      );
      expect(res.ok).toBe(true);
      expect(res.data).toMatchObject({ path: "downloads/report-2.csv" });
      expect(await readFile(join(root, "downloads", "report.csv"), "utf8")).toBe("old report");
      expect(await readFile(join(root, "downloads", "report-2.csv"), "utf8")).toBe("new report");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("refuses stale page state before clicking the browser", async () => {
    const root = await mkdtemp(join(tmpdir(), "agentic-browser-download-root-"));
    const source = join(root, "chrome-report.csv");
    const calls: Array<{ role: string; name: string }> = [];
    await writeFile(source, "a,b\n", "utf8");
    try {
      const res = await browseDownloadFile.invoke(
        { role: "link", name: "Export CSV", path: "report.csv", pageState: "page-old" },
        { root, browser: fakeBrowser(source, calls) },
      );
      expect(res.ok).toBe(false);
      expect(res.content).toContain("page changed");
      expect(calls).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("refuses an existing explicit path before clicking the browser", async () => {
    const root = await mkdtemp(join(tmpdir(), "agentic-browser-download-root-"));
    const source = join(root, "chrome-report.csv");
    const calls: Array<{ role: string; name: string }> = [];
    await writeFile(source, "a,b\n", "utf8");
    await writeFile(join(root, "report.csv"), "already here", "utf8");
    try {
      const res = await browseDownloadFile.invoke(
        { role: "link", name: "Export CSV", path: "report.csv", pageState: current.state },
        { root, browser: fakeBrowser(source, calls) },
      );
      expect(res.ok).toBe(false);
      expect(res.content).toContain("already exists");
      expect(calls).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
