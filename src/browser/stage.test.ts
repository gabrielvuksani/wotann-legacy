import { expect, test } from "bun:test";

import { parseOutline, toStageFrame, type StageFrame } from "./stage";
import { browseRead } from "./tools";
import type { BrowserSession } from "./session";
import type { ToolContext } from "../tools/types";

const OUTLINE = [
  '- RootWebArea "Google Flights"',
  '  - textbox "Search"',
  '  - button "Search"',
  '  - link "United nonstop"',
  "  - separator",
  "- [iframe 1]",
  '  - button "Accept cookies"',
  "  ...(outline truncated)",
].join("\n");

test("parseOutline turns an accessibility outline into structured elements with depth", () => {
  const els = parseOutline(OUTLINE);
  // iframe marker and the truncation note are skipped; everything else kept, in order.
  expect(els).toEqual([
    { role: "RootWebArea", name: "Google Flights", depth: 0 },
    { role: "textbox", name: "Search", depth: 1 },
    { role: "button", name: "Search", depth: 1 },
    { role: "link", name: "United nonstop", depth: 1 },
    { role: "separator", name: "", depth: 1 },
    { role: "button", name: "Accept cookies", depth: 1 },
  ]);
});

test("parseOutline tolerates empty / malformed input", () => {
  expect(parseOutline("")).toEqual([]);
  expect(parseOutline("not an outline line\n   \n")).toEqual([]);
});

test("toStageFrame carries the page + action and flags the targeted element", () => {
  const frame = toStageFrame(
    { url: "https://google.com/flights", title: "Google Flights", snapshot: OUTLINE },
    { verb: "click", intent: 'Clicking "United nonstop"', target: { role: "link", name: "United nonstop" } },
  );
  expect(frame.url).toBe("https://google.com/flights");
  expect(frame.title).toBe("Google Flights");
  expect(frame.verb).toBe("click");
  expect(frame.intent).toBe('Clicking "United nonstop"');
  expect(frame.target).toEqual({ role: "link", name: "United nonstop" });
  const flagged = frame.elements.filter((e) => e.target === true);
  expect(flagged).toEqual([{ role: "link", name: "United nonstop", depth: 1, target: true }]);
});

test("toStageFrame matches the target case-insensitively, like findTarget", () => {
  const frame = toStageFrame(
    { url: "u", title: "t", snapshot: '- button "Sign In"' },
    { verb: "click", intent: "x", target: { role: "BUTTON", name: "sign in" } },
  );
  expect(frame.elements[0]?.target).toBe(true);
});

test("toStageFrame omits target for a read (no element acted on)", () => {
  const frame = toStageFrame(
    { url: "u", title: "t", snapshot: '- heading "Hello"' },
    { verb: "read", intent: "Reading example.com" },
  );
  expect(frame.target).toBeUndefined();
  expect(frame.elements.every((e) => e.target === undefined)).toBe(true);
  expect(frame.blockedHosts).toBeUndefined();
});

test("toStageFrame carries a bounded blocked-host safety summary", () => {
  const frame = toStageFrame(
    {
      url: "https://example.com/",
      title: "Example",
      snapshot: '- heading "Hello"',
      blockedRequests: [
        { host: "tracker.test", count: 2, reason: "off_allowlist" },
        { host: "tracker.test", count: 1, reason: "off_allowlist" },
        { host: "private.test", count: 1, reason: "internal_dns" },
        { host: "ads.test", count: 1 },
        { host: "cdn.test", count: 1 },
      ],
    },
    { verb: "read", intent: "Reading example.com" },
  );
  expect(frame.blockedHosts).toEqual([
    { host: "tracker.test", count: 3, reason: "off_allowlist" },
    { host: "private.test", count: 1, reason: "internal_dns" },
    { host: "ads.test", count: 1 },
  ]);
});

test("a real browse action emits a stage frame to a watching client", async () => {
  // A stub browser that returns one page, and a captured onStage to stand in for a watching iOS client.
  const page = { url: "https://example.com/", title: "Example", snapshot: '- heading "Hi"', text: "Hi" };
  const browser = { allows: () => true, read: async () => page } as unknown as BrowserSession;
  let captured: StageFrame | undefined;
  const ctx = {
    root: "/tmp",
    browser,
    onStage: (f: StageFrame) => {
      captured = f;
    },
  } as unknown as ToolContext;

  const result = await browseRead.invoke({ url: "example.com" }, ctx);
  expect(result.ok).toBe(true);
  // The frame the client would re-render: the page it perceived + the action it took.
  expect(captured?.url).toBe("https://example.com/");
  expect(captured?.verb).toBe("read");
  expect(captured?.intent).toBe("Reading example.com");
  expect(captured?.elements).toEqual([{ role: "heading", name: "Hi", depth: 0 }]);
});
