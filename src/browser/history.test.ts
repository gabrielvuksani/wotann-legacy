import { describe, expect, test } from "bun:test";

import { browserHistoryForSession, filterBrowserHistory } from "./history";
import type { SessionEvent } from "../sessions/types";

const ev = (seq: number, kind: string, data: SessionEvent["data"], at = `2026-06-08T00:00:0${seq}.000Z`): SessionEvent => ({
  seq,
  at,
  kind,
  data,
});

describe("browser/history", () => {
  test("pairs browser calls with results and exposes a bounded plan receipt", () => {
    const entries = browserHistoryForSession("s1", [
      ev(1, "user_message", { text: "Book the flight and tell me what happened" }),
      ev(2, "tool_call", {
        id: "p",
        name: "browse_execute",
        arguments: { intent: "Search flights", pageState: "page-start" },
      }),
      ev(3, "tool_result", {
        id: "p",
        ok: true,
        content: "Verification passed",
        data: {
          verified: true,
          url: "https://example.com/flights",
          pageState: "page-final",
          startPageState: "page-start",
          checks: ['ok text "Flights"'],
          steps: [
            {
              index: 0,
              action: "click",
              intent: "Clicking \"Search\"",
              beforeUrl: "https://example.com",
              beforePageState: "page-start",
              afterUrl: "https://example.com/flights",
              afterPageState: "page-final",
              ok: true,
              error: null,
            },
          ],
          rollback: { attempted: false, actionCount: 1, undoneCount: 0, ok: true, url: null, pageState: null, error: null },
        },
      }),
    ]);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: "s1:2",
      sessionId: "s1",
      title: "Book the flight and tell me what happened",
      toolName: "browse_execute",
      kind: "action",
      ok: true,
      url: "https://example.com/flights",
      pageState: "page-final",
      verified: true,
      stepCount: 1,
      okStepCount: 1,
      rollbackAttempted: false,
    });
    expect(entries[0]?.receipt).toMatchObject({ verified: true, steps: [{ action: "click", ok: true }] });
  });

  test("exposes screenshot review metadata with only the bounded preview image", () => {
    const entries = browserHistoryForSession("s2", [
      ev(1, "user_message", { text: "Look at this page" }),
      ev(2, "tool_call", {
        id: "shot",
        name: "browse_screenshot",
        arguments: { clip: { x: 10, y: 20, width: 300, height: 200 }, scale: 2 },
      }),
      ev(3, "tool_result", {
        id: "shot",
        ok: true,
        content: "Captured page",
        data: {
          url: "https://example.com",
          title: "Example",
          pageState: "page-shot",
          imageUrl: "data:image/png;base64,PRIVATE",
          previewImageUrl: "data:image/jpeg;base64,SAFE_PREVIEW",
          previewWidth: 320,
          previewHeight: 213,
          previewBytes: 9,
          width: 1200,
          height: 800,
        },
      }),
    ]);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      toolName: "browse_screenshot",
      kind: "read",
      url: "https://example.com",
      pageState: "page-shot",
      receipt: {
        kind: "browser_screenshot",
        url: "https://example.com",
        title: "Example",
        pageState: "page-shot",
        width: 1200,
        height: 800,
        previewImageUrl: "data:image/jpeg;base64,SAFE_PREVIEW",
        previewWidth: 320,
        previewHeight: 213,
        previewBytes: 9,
        cropped: true,
        scale: 2,
        imageStored: true,
        clip: { x: 10, y: 20, width: 300, height: 200 },
      },
    });
    expect(JSON.stringify(entries[0])).not.toContain("PRIVATE");
    expect(JSON.stringify(entries[0])).toContain("SAFE_PREVIEW");
  });

  test("includes browser file uploads and downloads as reviewable actions", () => {
    const entries = browserHistoryForSession("files", [
      ev(1, "user_message", { text: "Exchange reports" }),
      ev(2, "tool_call", { id: "up", name: "browse_upload_file", arguments: { role: "button", name: "Upload", paths: ["a.pdf"] } }),
      ev(3, "tool_result", { id: "up", ok: true, content: "Attached 1 file", data: { url: "https://files.example.com", pageState: "page-up" } }),
      ev(4, "tool_call", { id: "down", name: "browse_download_file", arguments: { role: "link", name: "Export", path: "downloads/export.csv" } }),
      ev(5, "tool_result", { id: "down", ok: true, content: "Downloaded export.csv", data: { url: "https://files.example.com", pageState: "page-down" } }),
    ]);

    expect(entries.map((entry) => [entry.toolName, entry.kind, entry.summary])).toEqual([
      ["browse_upload_file", "action", "Uploaded 1 browser file"],
      ["browse_download_file", "action", "Downloaded browser file to downloads/export.csv"],
    ]);
  });

  test("filters by kind, host, query, status, verification, and rollback", () => {
    const entries = browserHistoryForSession("s3", [
      ev(1, "user_message", { text: "Check the docs and fix checkout" }),
      ev(2, "tool_call", { id: "read", name: "browse_read", arguments: { url: "https://docs.example.com/guide" } }),
      ev(3, "tool_result", {
        id: "read",
        ok: true,
        content: "Docs",
        data: { url: "https://docs.example.com/guide", pageState: "docs-page" },
      }),
      ev(4, "tool_call", { id: "failed", name: "browse_execute", arguments: { intent: "Refund order" } }),
      ev(5, "tool_result", {
        id: "failed",
        ok: false,
        content: "Could not verify refund",
        data: {
          verified: false,
          url: "https://shop.example.com/orders",
          pageState: "shop-order",
          steps: [{ action: "click", intent: "Click refund order", ok: false }],
          rollback: { attempted: true, actionCount: 1, undoneCount: 0, ok: false, error: "Button stayed active" },
        },
      }),
      ev(6, "tool_call", { id: "verified", name: "browse_execute", arguments: { intent: "Check billing status" } }),
      ev(7, "tool_result", {
        id: "verified",
        ok: true,
        content: "Verified billing status",
        data: {
          verified: true,
          url: "https://billing.example.com/status",
          pageState: "billing-status",
          steps: [{ action: "read", intent: "Read billing status", ok: true }],
          rollback: { attempted: false, actionCount: 0, undoneCount: 0, ok: true },
        },
      }),
    ]);

    expect(filterBrowserHistory(entries, { kind: "read" }).map((entry) => entry.toolName)).toEqual(["browse_read"]);
    expect(filterBrowserHistory(entries, { kind: "action" }).map((entry) => entry.url)).toEqual([
      "https://shop.example.com/orders",
      "https://billing.example.com/status",
    ]);
    expect(filterBrowserHistory(entries, { host: "shop.example.com" }).map((entry) => entry.id)).toEqual(["s3:4"]);
    expect(filterBrowserHistory(entries, { query: "refund order" }).map((entry) => entry.id)).toEqual(["s3:4"]);
    expect(filterBrowserHistory(entries, { ok: false }).map((entry) => entry.id)).toEqual(["s3:4"]);
    expect(filterBrowserHistory(entries, { verified: true }).map((entry) => entry.id)).toEqual(["s3:6"]);
    expect(filterBrowserHistory(entries, { rollback: "failed" }).map((entry) => entry.id)).toEqual(["s3:4"]);
    expect(filterBrowserHistory(entries, { rollback: "none" }).map((entry) => entry.id)).toEqual(["s3:2", "s3:6"]);
  });
});
