import { test, expect, describe } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { browseExecute } from "./tools";
import type { BrowserSession } from "./session";

describe("browse_execute upload steps", () => {
  test("attaches a workspace file as part of one verified browser plan", async () => {
    const root = mkdtempSync(join(tmpdir(), "agentic-browser-plan-upload-"));
    const uploadCalls: Array<{ target: { role: string; name: string }; files: readonly string[] }> = [];
    try {
      const file = join(root, "receipt.pdf");
      writeFileSync(file, "fake pdf", "utf8");
      const browser = {
        async currentPage() {
          return { url: "https://example.com/current", title: "Current", state: "page-current", snapshot: "current", text: "current" };
        },
        async upload(target: { role: string; name: string }, files: readonly string[]) {
          uploadCalls.push({ target, files });
          return { url: "https://example.com/uploaded", title: "Uploaded", state: "page-uploaded", snapshot: "uploaded receipt", text: "uploaded" };
        },
        async waitFor() {
          return { url: "https://example.com/waited", title: "Waited", state: "page-waited", snapshot: "found uploaded", text: "found uploaded" };
        },
        async undo() {
          return { url: "https://example.com/undo", title: "Undo", state: "page-undo", snapshot: "undone", text: "undone" };
        },
      } as unknown as BrowserSession;
      const res = await browseExecute.invoke(
        {
          intent: "Attach a receipt",
          pageState: "page-current",
          steps: [
            { action: "upload_file", role: "button", name: "Upload receipt", paths: ["receipt.pdf"] },
            { action: "wait_for", text: "uploaded", timeoutMs: 500 },
          ],
          expect: { text: "found uploaded", urlIncludes: "/waited" },
        },
        { root, browser },
      );
      expect(res.ok).toBe(true);
      expect(res.data).toMatchObject({
        verified: true,
        pageState: "page-waited",
        completedActions: 1,
        steps: [
          { index: 0, action: "upload_file", beforePageState: "page-current", afterPageState: "page-uploaded", ok: true },
          { index: 1, action: "wait_for", beforePageState: "page-uploaded", afterPageState: "page-waited", ok: true },
        ],
      });
      expect(uploadCalls).toEqual([{ target: { role: "button", name: "Upload receipt" }, files: [file] }]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
