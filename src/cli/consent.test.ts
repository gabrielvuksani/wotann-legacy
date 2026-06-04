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
});
