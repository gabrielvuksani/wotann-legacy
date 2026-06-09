import { expect, test } from "bun:test";

import { browseWaitFor } from "./perception-tools";
import type { BrowserSession } from "./session";

const fakeBrowser: BrowserSession = {
  async read(url) {
    return { url, title: "Read", state: "page-read", snapshot: "", text: "" };
  },
  async currentPage() {
    return { url: "https://example.com/current", title: "Current", state: "page-current", snapshot: "", text: "" };
  },
  async findText() {
    return { view: await this.currentPage(), matches: [] };
  },
  async waitFor(target) {
    return {
      url: target.urlIncludes !== undefined ? `https://example.com${target.urlIncludes}` : "https://example.com/waited",
      title: "Waited",
      state: "page-waited",
      snapshot: `waited for ${target.text ?? target.urlIncludes ?? target.name}`,
      text: `found ${target.text ?? target.urlIncludes ?? target.name}`,
    };
  },
  async extract(kind) {
    return { kind, items: [] };
  },
  async screenshot() {
    return { url: "https://example.com/current", title: "Current", pageState: "page-current", imageUrl: "", width: 1, height: 1 };
  },
  async tabs() {
    return [];
  },
  async switchToTab() {
    return this.currentPage();
  },
  blockedRequests() {
    return [];
  },
  async click() {
    return this.currentPage();
  },
  async hover() {
    return this.currentPage();
  },
  async type() {
    return this.currentPage();
  },
  async select() {
    return this.currentPage();
  },
  async upload() {
    return this.currentPage();
  },
  async download() {
    return { url: "", title: "", pageState: "", snapshot: "", text: "", fileName: "", path: "", bytes: 0 };
  },
  async press() {
    return this.currentPage();
  },
  async scroll() {
    return this.currentPage();
  },
  async back() {
    return this.currentPage();
  },
  async undo() {
    return this.currentPage();
  },
  allows() {
    return true;
  },
  allow() {},
  setAllowlist() {},
  async close() {},
};

test("browse_wait_for can wait for a URL transition", async () => {
  const res = await browseWaitFor.invoke({ urlIncludes: "/done", timeoutMs: 500 }, { root: "/", browser: fakeBrowser });
  expect(res.ok).toBe(true);
  expect(res.content).toContain("Found what I was waiting for");
  expect(res.data).toMatchObject({ url: "https://example.com/done", pageState: "page-waited", waitedFor: "/done" });
});
