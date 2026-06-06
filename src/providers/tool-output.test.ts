import { test, expect, describe } from "bun:test";
import { formatToolOutput } from "./tool-output";

describe("providers/tool-output", () => {
  test("a successful result is marked succeeded so the model knows the action happened", () => {
    expect(
      formatToolOutput({
        role: "tool",
        toolCallId: "c1",
        toolName: "add_reminder",
        content: "Added a reminder: buy milk.",
        ok: true,
      }),
    ).toBe("Succeeded: Added a reminder: buy milk.");
  });

  test("a failed result is marked failed so the model cannot read it as success", () => {
    expect(
      formatToolOutput({
        role: "tool",
        toolCallId: "c1",
        toolName: "add_reminder",
        content: "Could not add the reminder: timed out.",
        ok: false,
      }),
    ).toBe("Failed: Could not add the reminder: timed out.");
  });
});
