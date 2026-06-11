import { beforeEach, describe, expect, test } from "bun:test";

import { isAllowed } from "./allowlist";
import { browseExecute } from "./execute-tool";
import type { BrowserSession } from "./session";
import type { BrowserTypeOptions } from "./typing";

const currentState = "page-current";
let undoCalls = 0;
let clickCalls: { role: string; name: string }[] = [];
let typeCalls: { target: { role: string; name: string }; text: string; options?: BrowserTypeOptions }[] = [];
let selectCalls: { target: { role: string; name: string }; option: string }[] = [];
let hoverCalls: { role: string; name: string }[] = [];
let typeFailureName: string | undefined;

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
    if (target.absent === true) {
      return {
        url: target.urlIncludes !== undefined ? "https://example.com/current" : "https://example.com/waited",
        title: "Waited",
        state: "page-waited-absent",
        snapshot: `waited for ${target.text ?? target.urlIncludes ?? target.name} to disappear`,
        text: `${target.text ?? target.urlIncludes ?? target.name} gone`,
      };
    }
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
    hoverCalls.push(target);
    return { url: "https://example.com/hovered", title: "Hovered", state: "page-hovered", snapshot: `hovered ${target.role} ${target.name}`, text: "after hover" };
  },
  async type(target, text, options) {
    if (target.name === typeFailureName) throw new Error(`field ${target.name} was not editable`);
    typeCalls.push({ target, text, options });
    return { url: "https://example.com/typed", title: "Typed", state: "page-typed", snapshot: `typed into ${target.name}`, text: `wrote ${text}` };
  },
  async select(target, option) {
    selectCalls.push({ target, option });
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
    typeCalls = [];
    selectCalls = [];
    hoverCalls = [];
    typeFailureName = undefined;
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

  test("browse_execute runs a short browser plan and verifies the resulting page", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Search for ready content",
        pageState: currentState,
        steps: [
          { action: "type", role: "textbox", name: "Search", text: "ready", replace: true },
          { action: "press", key: "Enter" },
          { action: "wait_for", text: "ready", timeoutMs: 500 },
        ],
        expect: { text: "found ready", urlIncludes: "/waited" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Verification passed");
    expect(res.content).toContain("- ok text \"found ready\"");
    expect(res.content).toContain("- ok URL contains \"/waited\"");
    expect(res.data).toMatchObject({
      verified: true,
      pageState: "page-waited",
      completedActions: 2,
      rollback: { attempted: false },
      steps: [
        { index: 0, action: "type", beforePageState: currentState, afterPageState: "page-typed", ok: true },
        { index: 1, action: "press", beforePageState: "page-typed", afterPageState: "page-pressed", ok: true },
        { index: 2, action: "wait_for", beforePageState: "page-pressed", afterPageState: "page-waited", ok: true },
      ],
    });
    expect(typeCalls).toEqual([{ target: { role: "textbox", name: "Search" }, text: "ready", options: { replace: true } }]);
    expect(undoCalls).toBe(0);
  });

  test("browse_execute receipt summarizes blocked off-list hosts", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Check a page with contained third-party requests",
        pageState: currentState,
        steps: [{ action: "assert", expect: { text: "current text" } }],
        expect: { text: "current text" },
      },
      {
        root: "/",
        browser: {
          ...fakeBrowser,
          blockedRequests() {
            return [
              {
                host: "ads.example",
                url: "https://ads.example/pixel",
                count: 2,
                scheme: "https",
                reason: "off_allowlist",
                lastSeenAt: "2026-06-11T03:00:00.000Z",
              },
              {
                host: "cdn.example",
                url: "https://cdn.example/widget.js",
                count: 1,
                scheme: "https",
                reason: "off_allowlist",
                lastSeenAt: "2026-06-11T03:01:00.000Z",
              },
              {
                host: "ads.example",
                url: "https://ads.example/track",
                count: 3,
                scheme: "https",
                reason: "off_allowlist",
                lastSeenAt: "2026-06-11T03:02:00.000Z",
              },
            ];
          },
        },
      },
    );
    expect(res.ok).toBe(true);
    const data = res.data as {
      readonly blockedHosts: ReadonlyArray<{
        readonly host: string;
        readonly count: number;
        readonly urlCount: number;
        readonly latestUrl: string;
        readonly reasons: readonly string[];
      }>;
    };
    expect(data.blockedHosts).toEqual([
      {
        host: "ads.example",
        count: 5,
        urlCount: 2,
        latestUrl: "https://ads.example/track",
        reasons: ["off_allowlist"],
      },
      {
        host: "cdn.example",
        count: 1,
        urlCount: 1,
        latestUrl: "https://cdn.example/widget.js",
        reasons: ["off_allowlist"],
      },
    ]);
  });

  test("browse_execute can wait for transient text to disappear", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Wait for loading to finish",
        pageState: currentState,
        steps: [{ action: "wait_for", text: "loading", absent: true, timeoutMs: 500 }],
        expect: { text: "loading gone" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({
      verified: true,
      pageState: "page-waited-absent",
      completedActions: 0,
      steps: [
        {
          index: 0,
          action: "wait_for",
          intent: 'Waiting for "loading" to disappear',
          beforePageState: currentState,
          afterPageState: "page-waited-absent",
          ok: true,
        },
      ],
    });
  });

  test("browse_execute can select a native dropdown option and verify it", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Choose a plan",
        pageState: currentState,
        steps: [
          { action: "select", role: "combobox", name: "Plan", option: "Pro" },
          { action: "wait_for", text: "selected Pro", timeoutMs: 500 },
        ],
        expect: { text: "found selected Pro", urlIncludes: "/waited" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({
      verified: true,
      pageState: "page-waited",
      completedActions: 1,
      steps: [
        { index: 0, action: "select", beforePageState: currentState, afterPageState: "page-selected", ok: true },
        { index: 1, action: "wait_for", beforePageState: "page-selected", afterPageState: "page-waited", ok: true },
      ],
    });
    expect(selectCalls).toEqual([{ target: { role: "combobox", name: "Plan" }, option: "Pro" }]);
  });

  test("browse_execute can hover to reveal page state without adding an undo step", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Reveal account menu",
        pageState: currentState,
        steps: [{ action: "hover", role: "button", name: "Account" }],
        expect: { text: "after hover" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({
      verified: true,
      pageState: "page-hovered",
      completedActions: 0,
      steps: [{ index: 0, action: "hover", beforePageState: currentState, afterPageState: "page-hovered", ok: true }],
    });
    expect(hoverCalls).toEqual([{ role: "button", name: "Account" }]);
  });

  test("browse_execute refuses stale page state before any plan step runs", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Click sign in",
        pageState: "page-old",
        steps: [{ action: "click", role: "button", name: "Sign in" }],
        expect: { text: "signed in" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("page changed");
    expect(clickCalls).toEqual([]);
  });

  test("browse_execute refuses a sensitive plan before any browser action runs", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Sign in",
        pageState: currentState,
        steps: [
          { action: "click", role: "button", name: "Sign in" },
          { action: "type", role: "textbox", name: "Password", text: "correct horse battery staple" },
        ],
        expect: { text: "welcome" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("sensitive: true");
    expect(res.data).toMatchObject({ sensitiveRequired: true, name: "Password" });
    expect(clickCalls).toEqual([]);
    expect(typeCalls).toEqual([]);
  });

  test("browse_execute rolls back when final verification fails", async () => {
    const res = await browseExecute.invoke(
      {
        intent: "Click sign in",
        pageState: currentState,
        steps: [{ action: "click", role: "button", name: "Sign in" }],
        expect: { text: "welcome back" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("Verification failed");
    expect(res.content).toContain("- missing text \"welcome back\"");
    expect(res.content).toContain("Rollback: undid 1/1 browser actions");
    expect(res.content).toContain("undone content");
    expect(res.data).toMatchObject({
      verified: false,
      pageState: "page-undo",
      failedPageState: "page-clicked",
      rollback: { attempted: true, ok: true, actionCount: 1, undoneCount: 1, pageState: "page-undo" },
      steps: [{ index: 0, action: "click", beforePageState: currentState, afterPageState: "page-clicked", ok: true }],
    });
    expect(undoCalls).toBe(1);
  });

  test("browse_execute rolls back earlier mutations when a later step fails", async () => {
    typeFailureName = "Last name";
    const res = await browseExecute.invoke(
      {
        intent: "Fill profile fields",
        pageState: currentState,
        steps: [
          {
            action: "fill_form",
            fields: [
              { role: "textbox", name: "First name", text: "Ada" },
              { role: "textbox", name: "Last name", text: "Lovelace" },
            ],
          },
        ],
        expect: { text: "saved" },
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("Browser plan failed during fill_form");
    expect(res.content).toContain("field Last name was not editable");
    expect(res.content).toContain("Rollback: undid 1/1 browser actions");
    expect(res.data).toMatchObject({
      verified: false,
      pageState: "page-undo",
      rollback: { attempted: true, ok: true, actionCount: 1, undoneCount: 1 },
      steps: [{ index: 0, action: "fill_form", beforePageState: currentState, afterPageState: null, ok: false, error: "field Last name was not editable" }],
    });
    expect(typeCalls).toEqual([{ target: { role: "textbox", name: "First name" }, text: "Ada", options: { replace: true } }]);
    expect(undoCalls).toBe(1);
  });

});
