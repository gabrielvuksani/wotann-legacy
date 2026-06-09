import { test, expect, describe, beforeEach } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { browseBlockedRequests, browseExtract, browseFindText, browseGetText, browseScreenshot, browseSwitchTab, browseTabs, browseWaitFor } from "./perception-tools";
import { browseRead, browseHover, browseClick, browseType, browseSelect, browseUploadFile, browseDownloadFile, browseFillForm, browseExecute, browsePress, browseScroll, browseBack, browseUndo, browserTools } from "./tools";
import type { BrowserSession } from "./session";
import type { BrowserScreenshotOptions } from "./screenshot";
import type { BrowserTypeOptions } from "./typing";
import { isAllowed } from "./allowlist";

const currentState = "page-current";
const readState = "page-read";
let lastType: { target: { role: string; name: string }; text: string; options?: BrowserTypeOptions } | undefined;
let typeCalls: { target: { role: string; name: string }; text: string; options?: BrowserTypeOptions }[] = [];
let lastSelect: { target: { role: string; name: string }; option: string } | undefined;
let selectCalls: { target: { role: string; name: string }; option: string }[] = [];
let uploadCalls: { target: { role: string; name: string }; files: readonly string[] }[] = [];
let hoverCalls: { role: string; name: string }[] = [];
let clickCalls: { role: string; name: string }[] = [];
let undoCalls = 0;
let typeFailureName: string | undefined;
let lastScreenshotOptions: BrowserScreenshotOptions | undefined;

const fakeBrowser: BrowserSession = {
  async read(url) {
    return {
      url,
      title: "Fake Page",
      state: readState,
      snapshot: '- RootWebArea "Fake Page"\n  - link "Home"',
      text: "hello world",
      blockedRequests: [{ host: "tracker.test", url: "https://tracker.test/pixel", count: 2 }],
    };
  },
  async currentPage() {
    return { url: "https://example.com/current", title: "Current", state: currentState, snapshot: '- RootWebArea "Current"', text: "current text" };
  },
  async findText(query, options) {
    return {
      view: { url: "https://example.com/current", title: "Current", state: currentState, snapshot: '- RootWebArea "Current"', text: "current text target current" },
      matches: [
        { index: 13, excerpt: `current text ${query}` },
        { index: 28, excerpt: `${query} current` },
      ],
      ...(options?.scrollTo !== undefined ? { scrolledTo: options.scrollTo } : {}),
    };
  },
  async screenshot(options) {
    lastScreenshotOptions = options;
    return {
      url: "https://example.com/current",
      title: "Current",
      pageState: currentState,
      imageUrl: "data:image/png;base64,abc",
      previewImageUrl: "data:image/jpeg;base64,preview",
      previewWidth: 320,
      previewHeight: 213,
      previewBytes: 12,
      width: options?.clip ? 600 : 1200,
      height: options?.clip ? 400 : 800,
      scale: options?.scale ?? 1,
      cropped: options?.clip !== undefined,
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
      snapshot: `waited for ${target.text ?? target.urlIncludes ?? target.name}`,
      text: `found ${target.text ?? target.urlIncludes ?? target.name}`,
    };
  },
  async extract(kind) {
    if (kind === "tables") return { kind, items: [{ caption: "Plans", headers: "Plan | Price", rows: "Free | $0 / Pro | $20", rowCount: "2" }] };
    if (kind === "lists") return { kind, items: [{ ordered: "false", itemCount: "2", items: "Inbox / Sent" }] };
    return { kind, items: [{ text: "Home", href: "https://example.com/" }] };
  },
  async tabs() {
    return [
      { index: 1, url: "https://example.com/one", title: "One", active: false },
      { index: 2, url: "https://example.com/two", title: "Two", active: true },
    ];
  },
  async switchToTab(index) {
    return { url: `https://example.com/tab-${index}`, title: `Tab ${index}`, state: `page-tab-${index}`, snapshot: "tab", text: "tab text" };
  },
  blockedRequests() {
    return [{ host: "tracker.test", url: "https://tracker.test/pixel", count: 2 }];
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
    lastType = { target, text, options };
    typeCalls.push(lastType);
    return { url: "https://example.com/typed", title: "Typed", state: "page-typed", snapshot: `typed into ${target.name}`, text: `wrote ${text}` };
  },
  async select(target, option) {
    lastSelect = { target, option };
    selectCalls.push(lastSelect);
    return {
      url: "https://example.com/selected",
      title: "Selected",
      state: "page-selected",
      snapshot: `selected ${option} in ${target.name}`,
      text: `selected ${option}`,
    };
  },
  async upload(target, files) {
    uploadCalls.push({ target, files });
    return {
      url: "https://example.com/uploaded",
      title: "Uploaded",
      state: "page-uploaded",
      snapshot: `uploaded to ${target.name}`,
      text: `uploaded ${files.length} file`,
    };
  },
  async download(target) {
    return {
      url: "https://example.com/downloaded",
      title: "Downloaded",
      pageState: "page-downloaded",
      snapshot: `downloaded from ${target.name}`,
      text: "download complete",
      fileName: "report.txt",
      path: join(tmpdir(), "wotann-fake-download.txt"),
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

describe("browser/tools", () => {
  beforeEach(() => {
    lastType = undefined;
    typeCalls = [];
    lastSelect = undefined;
    selectCalls = [];
    uploadCalls = [];
    hoverCalls = [];
    clickCalls = [];
    undoCalls = 0;
    typeFailureName = undefined;
  });

  test("registered: read/scroll/back (safe) + click/type/form/press (caution behind the consent gate)", () => {
    expect(browseRead.risk).toBe("safe");
    expect(browseScroll.risk).toBe("safe");
    expect(browseBack.risk).toBe("safe");
    expect(browseUndo.risk).toBe("safe");
    expect(browseGetText.risk).toBe("safe");
    expect(browseFindText.risk).toBe("safe");
    expect(browseWaitFor.risk).toBe("safe");
    expect(browseExtract.risk).toBe("safe");
    expect(browseTabs.risk).toBe("safe");
    expect(browseSwitchTab.risk).toBe("safe");
    expect(browseBlockedRequests.risk).toBe("safe");
    expect(browseScreenshot.risk).toBe("safe");
    expect(browseHover.risk).toBe("caution");
    expect(browseClick.risk).toBe("caution");
    expect(browseType.risk).toBe("caution");
    expect(browseSelect.risk).toBe("caution");
    expect(browseUploadFile.risk).toBe("caution");
    expect(browseDownloadFile.risk).toBe("caution");
    expect(browseFillForm.risk).toBe("caution");
    expect(browseExecute.risk).toBe("caution");
    expect(browsePress.risk).toBe("caution");
    expect(browserTools().map((t) => t.name)).toEqual([
      "browse_read",
      "browse_get_text",
      "browse_find_text",
      "browse_wait_for",
      "browse_extract",
      "browse_tabs",
      "browse_switch_tab",
      "browse_blocked_requests",
      "browse_screenshot",
      "browse_hover",
      "browse_click",
      "browse_type",
      "browse_select",
      "browse_upload_file",
      "browse_download_file",
      "browse_fill_form",
      "browse_execute",
      "browse_press",
      "browse_scroll",
      "browse_back",
      "browse_undo",
    ]);
  });

  test("browse_hover moves over an element and returns the resulting page", async () => {
    const res = await browseHover.invoke({ role: "button", name: "Account", pageState: currentState }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain('Hovered over button "Account"');
    expect(res.content).toContain("after hover");
    expect(res.data).toMatchObject({ pageState: "page-hovered", role: "button", name: "Account" });
    expect(hoverCalls).toEqual([{ role: "button", name: "Account" }]);
  });

  test("browse_hover refuses to act on a stale page state", async () => {
    const res = await browseHover.invoke({ role: "button", name: "Account", pageState: "page-old" }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(false);
    expect(res.content).toContain("page changed");
    expect(hoverCalls).toEqual([]);
  });

  test("browse_click calls the session and returns the resulting page", async () => {
    const res = await browseClick.invoke({ role: "button", name: "Sign in", pageState: currentState }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain('Clicked button "Sign in"');
    expect(res.content).toContain("after click");
  });

  test("browse_click refuses to act on a stale page state", async () => {
    const res = await browseClick.invoke({ role: "button", name: "Sign in", pageState: "page-old" }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(false);
    expect(res.content).toContain("page changed");
    expect(res.content).toContain(currentState);
  });

  test("browse_get_text reads the current page without navigating", async () => {
    const res = await browseGetText.invoke({}, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Current");
    expect(res.content).toContain(currentState);
    expect(res.content).toContain("current text");
  });

  test("browse_find_text returns snippets and can scroll to a match", async () => {
    const res = await browseFindText.invoke({ query: "target", scrollTo: 2 }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain('Found 2 visible matches for "target"');
    expect(res.content).toContain("Scrolled to match 2");
    expect(res.content).toContain("1. current text target");
    expect(res.data).toMatchObject({ pageState: currentState, query: "target", matchCount: 2, scrolledTo: 2 });
  });

  test("browse_wait_for waits for text or an element and returns the resulting page", async () => {
    const res = await browseWaitFor.invoke({ text: "ready", timeoutMs: 500 }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Found what I was waiting for");
    expect(res.content).toContain("found ready");
  });

  test("browse_wait_for can wait for text to disappear", async () => {
    const res = await browseWaitFor.invoke({ text: "loading", absent: true, timeoutMs: 500 }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("No longer found what I was waiting for");
    expect(res.content).toContain("loading gone");
    expect(res.data).toMatchObject({ pageState: "page-waited-absent" });
  });

  test("browse_extract returns deterministic page data", async () => {
    const res = await browseExtract.invoke({ kind: "links", limit: 5 }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("links on the current page");
    expect(res.content).toContain("href: https://example.com/");
  });

  test("browse_extract can read tables and lists as structured page data", async () => {
    const tables = await browseExtract.invoke({ kind: "tables", limit: 5 }, { root: "/", browser: fakeBrowser });
    expect(tables.ok).toBe(true);
    expect(tables.content).toContain("tables on the current page");
    expect(tables.content).toContain("headers: Plan | Price");
    expect(tables.content).toContain("rows: Free | $0 / Pro | $20");

    const lists = await browseExtract.invoke({ kind: "lists", limit: 5 }, { root: "/", browser: fakeBrowser });
    expect(lists.ok).toBe(true);
    expect(lists.content).toContain("lists on the current page");
    expect(lists.content).toContain("items: Inbox / Sent");
  });

  test("browse_tabs and browse_switch_tab expose multi-tab control", async () => {
    const tabs = await browseTabs.invoke({}, { root: "/", browser: fakeBrowser });
    expect(tabs.ok).toBe(true);
    expect(tabs.content).toContain("[active] Two");

    const switched = await browseSwitchTab.invoke({ index: 1 }, { root: "/", browser: fakeBrowser });
    expect(switched.ok).toBe(true);
    expect(switched.content).toContain("Switched to tab 1");
    expect(switched.content).toContain("tab text");
  });

  test("browse_blocked_requests reports the egress guard's recent blocks", async () => {
    const res = await browseBlockedRequests.invoke({}, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("tracker.test");
  });

  test("browse_screenshot feeds the current page image into the next model call", async () => {
    const res = await browseScreenshot.invoke({}, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Captured the current browser viewport");
    expect(res.content).toContain("1200x800");
    expect(res.images).toEqual([{ imageUrl: "data:image/png;base64,abc", detail: "high" }]);
    expect(res.data).toMatchObject({ url: "https://example.com/current", title: "Current", pageState: currentState, width: 1200, height: 800, cropped: false, scale: 1 });
    expect(res.data).toMatchObject({ previewImageUrl: "data:image/jpeg;base64,preview", previewWidth: 320, previewHeight: 213, previewBytes: 12 });
    expect(JSON.stringify(res.data)).not.toContain("data:image/png;base64,abc");
  });

  test("browse_screenshot can crop and zoom a page region", async () => {
    const clip = { x: 100, y: 50, width: 300, height: 200 };
    const res = await browseScreenshot.invoke({ clip, scale: 2 }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("browser page region");
    expect(res.content).toContain("600x400");
    expect(lastScreenshotOptions).toEqual({ clip, scale: 2 });
    expect(res.data).toMatchObject({ cropped: true, scale: 2, width: 600, height: 400 });
  });

  test("browse_type passes the text through to the session", async () => {
    const res = await browseType.invoke({ role: "textbox", name: "Search", text: "bun", pageState: currentState }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain('Typed into textbox "Search"');
    expect(res.content).toContain("wrote bun");
    expect(lastType).toEqual({ target: { role: "textbox", name: "Search" }, text: "bun", options: { replace: false } });
  });

  test("browse_type can replace existing field text", async () => {
    const res = await browseType.invoke(
      { role: "textbox", name: "Search", text: "gpt-5.5", pageState: currentState, replace: true },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(true);
    expect(res.content).toContain('Replaced text in textbox "Search"');
    expect(res.data).toMatchObject({ replace: true });
    expect(lastType).toEqual({ target: { role: "textbox", name: "Search" }, text: "gpt-5.5", options: { replace: true } });
  });

  test("browse_type refuses sensitive fields unless they are explicitly acknowledged", async () => {
    const res = await browseType.invoke(
      { role: "textbox", name: "Password", text: "correct horse battery staple", pageState: currentState, replace: true },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("sensitive: true");
    expect(res.data).toMatchObject({ sensitiveRequired: true, name: "Password" });
    expect(typeCalls).toEqual([]);
  });

  test("browse_type allows sensitive fields after explicit acknowledgement", async () => {
    const res = await browseType.invoke(
      { role: "textbox", name: "Password", text: "correct horse battery staple", pageState: currentState, replace: true, sensitive: true },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ sensitive: true });
    expect(typeCalls).toEqual([{ target: { role: "textbox", name: "Password" }, text: "correct horse battery staple", options: { replace: true } }]);
  });

  test("browse_select chooses a native dropdown option", async () => {
    const res = await browseSelect.invoke(
      { role: "combobox", name: "Plan", option: "Pro", pageState: currentState },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(true);
    expect(res.content).toContain('Selected "Pro" in combobox "Plan"');
    expect(res.content).toContain("selected Pro");
    expect(res.data).toMatchObject({ pageState: "page-selected", role: "combobox", name: "Plan", option: "Pro" });
    expect(lastSelect).toEqual({ target: { role: "combobox", name: "Plan" }, option: "Pro" });
  });

  test("browse_upload_file confines files to the workspace and attaches them to a file input", async () => {
    const root = mkdtempSync(join(tmpdir(), "agentic-browser-upload-"));
    const path = join(root, "resume.txt");
    writeFileSync(path, "hello", "utf8");
    try {
      const res = await browseUploadFile.invoke(
        { role: "button", name: "Upload resume", paths: ["resume.txt"], pageState: currentState },
        { root, browser: fakeBrowser },
      );
      expect(res.ok).toBe(true);
      expect(res.content).toContain('Attached 1 file to button "Upload resume"');
      expect(res.data).toMatchObject({ pageState: "page-uploaded", paths: ["resume.txt"] });
      expect(uploadCalls).toEqual([{ target: { role: "button", name: "Upload resume" }, files: [path] }]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("browse_upload_file refuses stale page state before resolving files", async () => {
    const res = await browseUploadFile.invoke(
      { role: "button", name: "Upload", paths: ["missing.txt"], pageState: "page-old" },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("page changed");
    expect(uploadCalls).toEqual([]);
  });

  test("browse_upload_file refuses paths outside the workspace", async () => {
    const root = mkdtempSync(join(tmpdir(), "agentic-browser-upload-"));
    try {
      const res = await browseUploadFile.invoke(
        { role: "button", name: "Upload", paths: ["../secret.txt"], pageState: currentState },
        { root, browser: fakeBrowser },
      );
      expect(res.ok).toBe(false);
      expect(res.content.toLowerCase()).toContain("escape");
      expect(uploadCalls).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("browse_fill_form fills multiple fields as one fresh-state action", async () => {
    const res = await browseFillForm.invoke(
      {
        pageState: currentState,
        fields: [
          { role: "textbox", name: "First name", text: "Ada" },
          { role: "textbox", name: "Bio", text: "Computing", replace: false },
        ],
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Filled 2 form fields");
    expect(res.data).toMatchObject({
      pageState: "page-typed",
      fields: [
        { role: "textbox", name: "First name", replace: true },
        { role: "textbox", name: "Bio", replace: false },
      ],
    });
    expect(typeCalls).toEqual([
      { target: { role: "textbox", name: "First name" }, text: "Ada", options: { replace: true } },
      { target: { role: "textbox", name: "Bio" }, text: "Computing", options: { replace: false } },
    ]);
  });

  test("browse_fill_form refuses stale page state before typing anything", async () => {
    const res = await browseFillForm.invoke(
      { pageState: "page-old", fields: [{ role: "textbox", name: "First name", text: "Ada" }] },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("page changed");
    expect(typeCalls).toEqual([]);
  });

  test("browse_fill_form refuses an unacknowledged sensitive field before typing any field", async () => {
    const res = await browseFillForm.invoke(
      {
        pageState: currentState,
        fields: [
          { role: "textbox", name: "First name", text: "Ada" },
          { role: "textbox", name: "Credit card number", text: "4111111111111111" },
        ],
      },
      { root: "/", browser: fakeBrowser },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("sensitive: true");
    expect(res.data).toMatchObject({ sensitiveRequired: true, name: "Credit card number" });
    expect(typeCalls).toEqual([]);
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

  test("browse_press sends the key through to the session (e.g. Enter to submit)", async () => {
    const res = await browsePress.invoke({ key: "Enter", pageState: currentState }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Pressed Enter");
    expect(res.content).toContain("after Enter");
  });

  test("browse_scroll (safe) scrolls the page; direction defaults to down", async () => {
    const down = await browseScroll.invoke({ direction: "down" }, { root: "/", browser: fakeBrowser });
    expect(down.ok).toBe(true);
    expect(down.content).toContain("Scrolled down");
    expect(down.content).toContain("more content");
    const dflt = await browseScroll.invoke({}, { root: "/", browser: fakeBrowser }); // no direction -> down
    expect(dflt.content).toContain("Scrolled down");
  });

  test("browse_back (safe) goes back to the previous page", async () => {
    const res = await browseBack.invoke({}, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Went back");
    expect(res.content).toContain("back content");
  });
  test("browse_undo (safe) returns page state without claiming server-side undo", async () => {
    const res = await browseUndo.invoke({}, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("does not delete or reverse server-side changes");
    expect(res.content).toContain("undone content");
    expect(res.data).toMatchObject({ undoScope: "browser_page_state", serverSideEffectsReversed: false });
  });

  test("the action tools fail as a value when no browser is wired", async () => {
    expect((await browseClick.invoke({ role: "button", name: "x", pageState: "page-x" }, { root: "/" })).ok).toBe(false);
    expect((await browseHover.invoke({ role: "button", name: "x", pageState: "page-x" }, { root: "/" })).ok).toBe(false);
    expect((await browseType.invoke({ role: "textbox", name: "x", text: "y", pageState: "page-x" }, { root: "/" })).ok).toBe(false);
    expect((await browseSelect.invoke({ role: "combobox", name: "x", option: "y", pageState: "page-x" }, { root: "/" })).ok).toBe(false);
    expect((await browseUploadFile.invoke({ role: "button", name: "x", paths: ["y.txt"], pageState: "page-x" }, { root: "/" })).ok).toBe(false);
    expect((await browseFillForm.invoke({ fields: [{ role: "textbox", name: "x", text: "y" }], pageState: "page-x" }, { root: "/" })).ok).toBe(false);
    expect((await browseExecute.invoke({ intent: "x", steps: [{ action: "press", key: "Enter" }], pageState: "page-x", expect: { text: "y" } }, { root: "/" })).ok).toBe(false);
    expect((await browsePress.invoke({ key: "Enter", pageState: "page-x" }, { root: "/" })).ok).toBe(false);
    expect((await browseScroll.invoke({}, { root: "/" })).ok).toBe(false);
    expect((await browseBack.invoke({}, { root: "/" })).ok).toBe(false);
    expect((await browseUndo.invoke({}, { root: "/" })).ok).toBe(false);
    expect((await browseGetText.invoke({}, { root: "/" })).ok).toBe(false);
    expect((await browseWaitFor.invoke({ text: "x" }, { root: "/" })).ok).toBe(false);
    expect((await browseExtract.invoke({ kind: "links" }, { root: "/" })).ok).toBe(false);
    expect((await browseTabs.invoke({}, { root: "/" })).ok).toBe(false);
    expect((await browseSwitchTab.invoke({ index: 1 }, { root: "/" })).ok).toBe(false);
    expect((await browseBlockedRequests.invoke({}, { root: "/" })).ok).toBe(false);
    expect((await browseScreenshot.invoke({}, { root: "/" })).ok).toBe(false);
  });

  test("an off-allowlist site stops by default when no consent is wired", async () => {
    const res = await browseRead.invoke({ url: "https://evil.test/" }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(false);
    expect(res.content).toContain("evil.test");
  });

  test("an off-allowlist site the user approves is opened and read", async () => {
    const asked: string[] = [];
    const res = await browseRead.invoke(
      { url: "https://wikipedia.com/" },
      {
        root: "/",
        browser: fakeBrowser,
        confirmSiteAccess: async (host) => {
          asked.push(host);
          return true;
        },
      },
    );
    expect(asked).toEqual(["wikipedia.com"]);
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Fake Page");
  });

  test("an off-allowlist site the user declines is not opened", async () => {
    const res = await browseRead.invoke(
      { url: "https://wikipedia.com/" },
      { root: "/", browser: fakeBrowser, confirmSiteAccess: async () => false },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("wikipedia.com");
  });

  test("reads an allowlisted page via the browser session", async () => {
    const res = await browseRead.invoke(
      { url: "https://example.com/" },
      { root: "/", browser: fakeBrowser, allowlist: ["example.com"] },
    );
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Fake Page");
    expect(res.content).toContain("hello world");
    expect(res.content).toContain('link "Home"');
    expect(res.content).toContain("tracker.test");
  });

  test("without a browser wired, fails as a value (never throws)", async () => {
    const res = await browseRead.invoke({ url: "https://example.com/" }, { root: "/", allowlist: ["example.com"] });
    expect(res.ok).toBe(false);
    expect(res.content.toLowerCase()).toContain("isn't available");
  });
});
