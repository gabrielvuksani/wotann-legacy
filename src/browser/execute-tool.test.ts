import { beforeEach, describe, expect, test } from "bun:test";

import { isAllowed } from "./allowlist";
import { browseExecute } from "./execute-tool";
import type { BrowserSession } from "./session";

const currentState = "page-current";
let undoCalls = 0;
let clickCalls: { role: string; name: string }[] = [];

const fakeBrowser: BrowserSession = {
  async read(url) {
    return { url, title: "Fake Page", state: "page-read", snapshot: '- RootWebArea "Fake Page"', text: "hello world" };
  },
  async currentPage() {
    return { url: "https://example.com/current", title: "Current", state: currentState, snapshot: '- RootWebArea "Current"', text: "current text" };
  },
  async findText(query, options) {
    return {
      view: { url: "https://example.com/current", title: "Current", state: currentState, snapshot: '- RootWebArea "Current"', text: `current text ${query}` },
      matches: [{ index: 13, excerpt: `current text ${query}` }],
      ...(options?.scrollTo !== undefined ? { scrolledTo: options.scrollTo } : {}),
    };
  },
  async screenshot() {
    return {
      url: "https://example.com/current",
      title: "Current",
      pageState: currentState,
      imageUrl: "data:image/png;base64,abc",
      width: 1200,
      height: 800,
      scale: 1,
      cropped: false,
    };
  },
  async waitFor(target) {
    return {
      url: target.urlIncludes !== undefined ? `https://example.com${target.urlIncludes}` : "https://example.com/waited",
      title: "Waited",
      state: "page-waited",
      snapshot: `waited for ${target.text ?? target.name}`,
      text: `found ${target.text ?? target.urlIncludes ?? target.name}`,
    };
  },
  async extract(kind) {
    if (kind === "tables") return { kind, items: [{ caption: "Plans", headers: "Plan | Price", rows: "Free | $0 / Pro | $20", rowCount: "2" }] };
    return { kind, items: [{ text: "Home", href: "https://example.com/" }] };
  },
  async tabs() {
    return [{ index: 1, url: "https://example.com/current", title: "Current", active: true }];
  },
  async switchToTab(index) {
    return { url: `https://example.com/tab-${index}`, title: `Tab ${index}`, state: `page-tab-${index}`, snapshot: "tab", text: "tab text" };
  },
  blockedRequests() {
    return [];
  },
  async click(target) {
    clickCalls.push(target);
    return { url: "https://example.com/clicked", title: "Clicked", state: "page-clicked", snapshot: `did ${target.role} ${target.name}`, text: "after click" };
  },
  async hover(target) {
    return { url: "https://example.com/hovered", title: "Hovered", state: "page-hovered", snapshot: `hovered ${target.role} ${target.name}`, text: "after hover" };
  },
  async type(target, text) {
    return { url: "https://example.com/typed", title: "Typed", state: "page-typed", snapshot: `typed into ${target.name}`, text: `wrote ${text}` };
  },
  async select(target, option) {
    return { url: "https://example.com/selected", title: "Selected", state: "page-selected", snapshot: `selected ${option} in ${target.name}`, text: `selected ${option}` };
  },
  async upload(target, files) {
    return { url: "https://example.com/uploaded", title: "Uploaded", state: "page-uploaded", snapshot: `uploaded to ${target.name}`, text: `uploaded ${files.length} file` };
  },
  async download(target) {
    return {
      url: "https://example.com/downloaded",
      title: "Downloaded",
      pageState: "page-downloaded",
      snapshot: `downloaded from ${target.name}`,
      text: "download complete",
      fileName: "report.txt",
      path: "/tmp/report.txt",
      bytes: 12,
    };
  },
  async press(key) {
    return { url: "https://example.com/pressed", title: "Pressed", state: "page-pressed", snapshot: `pressed ${key}`, text: `after ${key}` };
  },
  async scroll(direction) {
    return { url: "https://example.com/scrolled", title: "Scrolled", state: "page-scrolled", snapshot: `scrolled ${direction}`, text: "more content" };
  },
  async back() {
    return { url: "https://example.com/prev", title: "Prev", state: "page-back", snapshot: "previous page", text: "back content" };
  },
  async undo() {
    undoCalls += 1;
    return { url: "https://example.com/before", title: "Before", state: "page-undo", snapshot: "before the action", text: "undone content" };
  },
  allows(url) {
    return isAllowed(url, ["example.com"]);
  },
  allow() {},
  setAllowlist() {},
  async close() {},
};

describe("browser/execute-tool", () => {
  beforeEach(() => {
    undoCalls = 0;
    clickCalls = [];
  });

  test("browse_execute can extract and assert page evidence without adding rollback actions", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Inspect pricing evidence",
        pageState: currentState,
        steps: [
          { action: "extract", kind: "tables", limit: 5 },
          { action: "assert", expect: { text: "current text" } },
        ],
        expect: { text: "current text" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(true);
    const data = res.data as {
      readonly completedActions: number;
      readonly rollback: { readonly attempted: boolean; readonly actionCount: number };
      readonly steps: ReadonlyArray<{ readonly action: string; readonly afterPageState: string | null; readonly ok: boolean; readonly detail: string | null }>;
    };
    expect(data.completedActions).toBe(0);
    expect(data.rollback).toMatchObject({ attempted: false, actionCount: 0 });
    expect(data.steps).toMatchObject([
      { action: "extract", afterPageState: currentState, ok: true },
      { action: "assert", afterPageState: currentState, ok: true },
    ]);
    expect(data.steps[0]?.detail).toContain("Extracted 1 tables");
    expect(data.steps[0]?.detail).toContain("Free | $0");
    expect(data.steps[1]?.detail).toContain('ok text "current text"');
    expect(undoCalls).toBe(0);
  });

  test("browse_execute rolls back prior mutations when an intermediate assert fails", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Check sign-in result before continuing",
        pageState: currentState,
        steps: [
          { action: "click", role: "button", name: "Sign in" },
          { action: "assert", expect: { text: "welcome back" } },
        ],
        expect: { text: "welcome back" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("Browser plan failed during assert");
    expect(res.content).toContain('missing text "welcome back"');
    expect(res.content).toContain("Rollback: undid 1/1 browser actions");
    const data = res.data as {
      readonly completedActions: number;
      readonly pageState: string;
      readonly failedPageState: string;
      readonly rollback: { readonly attempted: boolean; readonly actionCount: number; readonly undoneCount: number; readonly ok: boolean };
      readonly steps: ReadonlyArray<{ readonly action: string; readonly afterPageState: string | null; readonly ok: boolean; readonly detail: string | null; readonly error: string | null }>;
    };
    expect(data.completedActions).toBe(1);
    expect(data.pageState).toBe("page-undo");
    expect(data.failedPageState).toBe(currentState);
    expect(data.rollback).toMatchObject({ attempted: true, actionCount: 1, undoneCount: 1, ok: true });
    expect(data.steps).toMatchObject([
      { action: "click", afterPageState: "page-clicked", ok: true },
      { action: "assert", afterPageState: currentState, ok: false },
    ]);
    expect(data.steps[1]?.detail).toContain('missing text "welcome back"');
    expect(data.steps[1]?.error).toContain('assert failed: missing text "welcome back"');
    expect(clickCalls).toEqual([{ role: "button", name: "Sign in" }]);
    expect(undoCalls).toBe(1);
  });

  test("browse_execute can wait for a URL transition and records why it waited", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Wait for checkout redirect",
        pageState: currentState,
        steps: [{ action: "wait_for", urlIncludes: "/checkout/complete", timeoutMs: 500 }],
        expect: { urlIncludes: "/checkout/complete" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(true);
    const data = res.data as {
      readonly url: string;
      readonly completedActions: number;
      readonly steps: ReadonlyArray<{ readonly action: string; readonly afterPageState: string | null; readonly detail: string | null }>;
    };
    expect(data.url).toBe("https://example.com/checkout/complete");
    expect(data.completedActions).toBe(0);
    expect(data.steps).toMatchObject([
      {
        action: "wait_for",
        afterPageState: "page-waited",
        detail: 'Waited until URL containing "/checkout/complete" appeared',
      },
    ]);
    expect(undoCalls).toBe(0);
  });
});
