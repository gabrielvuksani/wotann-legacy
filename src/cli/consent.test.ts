import { test, expect, describe } from "bun:test";

import { confirmYesNo, cliApprove } from "./consent";
import type { ToolCall } from "../core/types";

describe("cli/consent - abortable prompts (Ctrl-C denies, never hangs)", () => {
  test("confirmYesNo on an already-aborted signal resolves to false without blocking on stdin", async () => {
    expect(await confirmYesNo("Allow it?", AbortSignal.abort())).toBe(false);
  });

  test("cliApprove on an already-aborted signal denies", async () => {
    const call: ToolCall = { id: "c1", name: "files_write", arguments: { path: "x", content: "y" } };
    expect(await cliApprove(call, "caution", AbortSignal.abort())).toBe(false);
  });

  test("cliApprove redacts sensitive desktop typing previews", async () => {
    const logged: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    };
    try {
      const call: ToolCall = { id: "c1", name: "desktop_type", arguments: { text: "123456", sensitive: true } };
      expect(await cliApprove(call, "caution", AbortSignal.abort())).toBe(false);
    } finally {
      console.log = original;
    }
    const output = logged.join("\n");
    expect(output).toContain("type sensitive text on the screen");
    expect(output).toContain("[sensitive text hidden]");
    expect(output).not.toContain("123456");
  });

  test("cliApprove redacts sensitive desktop field-setting previews", async () => {
    const logged: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    };
    try {
      const call: ToolCall = { id: "c1", name: "desktop_set_value", arguments: { title: "Code", value: "123456", sensitive: true } };
      expect(await cliApprove(call, "caution", AbortSignal.abort())).toBe(false);
    } finally {
      console.log = original;
    }
    const output = logged.join("\n");
    expect(output).toContain('set sensitive text in "Code" on the screen');
    expect(output).toContain("[sensitive text hidden]");
    expect(output).not.toContain("123456");
  });

  test("cliApprove redacts sensitive desktop_execute plan previews", async () => {
    const logged: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    };
    try {
      const call: ToolCall = {
        id: "c1",
        name: "desktop_execute",
        arguments: {
          intent: "Enter a login code",
          steps: [
            { action: "click", title: "Code" },
            { action: "set_value", title: "Code", value: "123456", sensitive: true },
            { action: "assert", app: "Messages", text: "Delivered" },
            { action: "key", key: "return" },
          ],
        },
      };
      expect(await cliApprove(call, "caution", AbortSignal.abort())).toBe(false);
    } finally {
      console.log = original;
    }
    const output = logged.join("\n");
    expect(output).toContain("run a Mac app plan: Enter a login code");
    expect(output).toContain("desktop plan");
    expect(output).toContain("assert Messages (text: Delivered)");
    expect(output).toContain("[sensitive text hidden]");
    expect(output).toContain("no generic rollback");
    expect(output).not.toContain("123456");
  });
});
