import { test, expect, describe } from "bun:test";

import { createBrowserPool } from "./pool";
import type { BrowserSession, PageView } from "./session";

function fakeSession(): { session: BrowserSession; isClosed: () => boolean; allowlist: () => readonly string[] } {
  const view: PageView = { url: "", title: "", state: "page-empty", snapshot: "", text: "" };
  let closed = false;
  let allowlist: readonly string[] = [];
  const session: BrowserSession = {
    read: async () => view,
    currentPage: async () => view,
    findText: async () => ({ view, matches: [] }),
    waitFor: async () => view,
    extract: async (kind) => ({ kind, items: [] }),
    screenshot: async () => ({ url: "", title: "", pageState: "page-empty", imageUrl: "data:image/png;base64,abc", width: 1, height: 1 }),
    tabs: async () => [],
    switchToTab: async () => view,
    blockedRequests: () => [],
    click: async () => view,
    hover: async () => view,
    type: async () => view,
    select: async () => view,
    upload: async () => view,
    download: async () => ({ url: "", title: "", pageState: "page-empty", snapshot: "", text: "", fileName: "download.txt", path: "/tmp/download.txt", bytes: 1 }),
    press: async () => view,
    scroll: async () => view,
    back: async () => view,
    undo: async () => view,
    allows: () => true,
    allow: () => {},
    setAllowlist: (hosts) => {
      allowlist = hosts;
    },
    close: async () => {
      closed = true;
    },
  };
  return { session, isClosed: () => closed, allowlist: () => allowlist };
}

describe("browser/pool", () => {
  test("creates one browser per session, lazily and cached, with a separate profile each", () => {
    const dirs: string[] = [];
    const pool = createBrowserPool({ baseDir: "/tmp/browsers", allowlist: ["x"] }, (o) => {
      dirs.push(o.userDataDir);
      return fakeSession().session;
    });

    const a1 = pool.get("s1");
    const a2 = pool.get("s1");
    const b = pool.get("s2");

    expect(a1).toBe(a2); // the same session reuses its browser
    expect(a1).not.toBe(b); // different sessions get different browsers
    expect(dirs).toHaveLength(2); // created exactly twice
    expect(dirs[0]).not.toBe(dirs[1]); // and in separate profiles
  });

  test("close() closes one session's browser; closeAll() closes the rest", async () => {
    const made: Array<{ session: BrowserSession; isClosed: () => boolean }> = [];
    const pool = createBrowserPool({ baseDir: "/tmp/browsers" }, () => {
      const f = fakeSession();
      made.push(f);
      return f.session;
    });
    pool.get("s1");
    pool.get("s2");

    await pool.close("s1");
    expect(made[0]!.isClosed()).toBe(true);
    expect(made[1]!.isClosed()).toBe(false);

    await pool.closeAll();
    expect(made[1]!.isClosed()).toBe(true);
  });

  test("setAllowlist updates open sessions and future sessions", () => {
    const made: Array<{ session: BrowserSession; isClosed: () => boolean; allowlist: () => readonly string[] }> = [];
    const seenInitial: Array<readonly string[] | undefined> = [];
    const pool = createBrowserPool({ baseDir: "/tmp/browsers", allowlist: ["example.com"] }, (o) => {
      const f = fakeSession();
      made.push(f);
      seenInitial.push(o.allowlist);
      return f.session;
    });

    pool.get("s1");
    pool.setAllowlist(["docs.example.com"]);
    pool.get("s2");

    expect(made[0]!.allowlist()).toEqual(["docs.example.com"]);
    expect(seenInitial).toEqual([["example.com"], ["docs.example.com"]]);
  });
});
