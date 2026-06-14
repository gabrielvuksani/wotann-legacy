import { describe, expect, test } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { highStakesHumanLoopReason, humanLoopClass } from "../../access/human-loop";
import type { StageFrame } from "../../stage/frame";
import { desktopExecute } from "./desktop-execute";

async function withFakeSidecar(script: string, run: () => Promise<void>): Promise<void> {
  const previous = process.env["AGENT_CU_BIN"];
  const dir = await mkdtemp(join(tmpdir(), "agentic-desktop-execute-"));
  const bin = join(dir, "wotann-cu");
  await writeFile(bin, script);
  await chmod(bin, 0o755);
  process.env["AGENT_CU_BIN"] = bin;
  try {
    await run();
  } finally {
    if (previous === undefined) delete process.env["AGENT_CU_BIN"];
    else process.env["AGENT_CU_BIN"] = previous;
    await rm(dir, { recursive: true, force: true });
  }
}

describe("desktop_execute", () => {
  test("runs a short audited native-app plan and returns per-step receipts", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"focus_window"'*'"app":"TextEdit"'*'"title":"Untitled"'*)
    printf '%s\\n' '{"ok":true,"app":"TextEdit","focused":true,"activated":true,"raised":true,"window":{"title":"Untitled","focused":true}}'
    ;;
  *'"cmd":"ax_tree"'*'"app":"TextEdit"'*)
    printf '%s\\n' '{"ok":true,"app":"TextEdit","elements":[{"role":"AXTextArea","name":"Body","depth":0},{"role":"AXStaticText","name":"Saved","depth":0}]}'
    ;;
  *'"cmd":"ax_click"'*'"title":"Body"'*)
    printf '%s\\n' '{"ok":true,"app":"TextEdit","acted":"Clicked","target":{"role":"AXTextArea","name":"Body"}}'
    ;;
  *'"cmd":"type"'*'"text":"Hello"'*)
    printf '%s\\n' '{"ok":true,"app":"TextEdit"}'
    ;;
  *'"cmd":"ax_set_value"'*'"title":"Subject"'*'"value":"Tomorrow"'*)
    printf '%s\\n' '{"ok":true,"app":"TextEdit","target":{"role":"AXTextField","name":"Subject"}}'
    ;;
  *'"cmd":"key"'*'"key":"return"'*)
    printf '%s\\n' '{"ok":true,"app":"TextEdit"}'
    ;;
  *'"cmd":"close_window"'*'"app":"TextEdit"'*'"title":"Untitled"'*)
    printf '%s\\n' '{"ok":true,"app":"TextEdit","window":{"title":"Untitled","focused":true},"closedRequested":true}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const frames: StageFrame[] = [];
      const result = await desktopExecute.invoke({
        intent: "Write a short TextEdit note",
        steps: [
          { action: "focus", app: "TextEdit", title: "Untitled" },
          { action: "read", app: "TextEdit" },
          { action: "click", app: "TextEdit", title: "Body" },
          { action: "type", text: "Hello" },
          { action: "assert", app: "TextEdit", text: "Saved" },
          { action: "set_value", app: "TextEdit", title: "Subject", value: "Tomorrow" },
          { action: "key", key: "return" },
          { action: "wait", app: "TextEdit", text: "Saved" },
          { action: "close_window", app: "TextEdit", title: "Untitled" },
        ],
      }, {
        root: "/tmp",
        onStage: (frame) => frames.push(frame),
      });

      expect(result.ok).toBe(true);
      expect(result.content).toBe("Completed desktop plan: Write a short TextEdit note.");
      const data = result.data as { completedSteps: readonly { action: string; ok: boolean }[] };
      expect(data.completedSteps.map((step) => [step.action, step.ok])).toEqual([
        ["focus", true],
        ["read", true],
        ["click", true],
        ["type", true],
        ["assert", true],
        ["set_value", true],
        ["key", true],
        ["wait", true],
        ["close_window", true],
      ]);
      expect(frames.map((frame) => frame.verb)).toContain("focus");
      expect(frames.map((frame) => frame.verb)).toContain("read");
      expect(frames.map((frame) => frame.verb)).toContain("click");
      expect(frames.map((frame) => frame.verb)).toContain("wait");
      expect(frames.map((frame) => frame.verb)).toContain("close");
    });
  });

  test("uses desktop assert steps as immediate evidence checks before continuing", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"ax_click"'*'"title":"Send"'*)
    printf '%s\\n' '{"ok":true,"app":"Mail","acted":"Clicked","target":{"role":"AXButton","name":"Send"}}'
    ;;
  *'"cmd":"ax_tree"'*'"app":"Mail"'*)
    printf '%s\\n' '{"ok":true,"app":"Mail","elements":[{"role":"AXStaticText","name":"Draft saved","depth":0},{"role":"AXButton","name":"Send","depth":0}]}'
    ;;
  *'"cmd":"type"'*)
    printf '%s\\n' '{"ok":true,"app":"Mail"}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const result = await desktopExecute.invoke({
        intent: "Verify draft state before sending",
        steps: [
          { action: "read", app: "Mail" },
          { action: "assert", app: "Mail", text: "Draft saved" },
          { action: "click", app: "Mail", title: "Send" },
        ],
      }, { root: "/tmp" });

      expect(result.ok).toBe(true);
      const data = result.data as { completedSteps: readonly { action: string; ok: boolean; detail?: string }[] };
      expect(data.completedSteps.map((step) => [step.action, step.ok])).toEqual([
        ["read", true],
        ["assert", true],
        ["click", true],
      ]);
      expect(data.completedSteps[1]?.detail).toContain('Evidence: AXStaticText "Draft saved"');
    });
  });

  test("treats app exit as success for absent wait steps inside desktop plans", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"ax_tree"'*'"app":"osascript"'*)
    printf '%s\\n' '{"ok":false,"error":"That app is not running: osascript"}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const result = await desktopExecute.invoke({
        intent: "Wait for submitted dialog to close",
        steps: [
          { action: "wait", app: "osascript", role: "AXButton", title: "Submit", absent: true, timeoutMs: 300 },
        ],
      }, { root: "/tmp" });

      expect(result.ok).toBe(true);
      const data = result.data as { completedSteps: readonly { action: string; ok: boolean; detail?: string }[] };
      expect(data.completedSteps).toEqual([
        expect.objectContaining({ action: "wait", ok: true, app: "osascript" }),
      ]);
      expect(data.completedSteps[0]?.detail).toContain("osascript is not running");
    });
  });

  test("stops when a desktop assert fails after an action", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"ax_click"'*'"title":"Send"'*)
    printf '%s\\n' '{"ok":true,"app":"Mail","acted":"Clicked","target":{"role":"AXButton","name":"Send"}}'
    ;;
  *'"cmd":"ax_tree"'*'"app":"Mail"'*)
    printf '%s\\n' '{"ok":true,"app":"Mail","elements":[{"role":"AXStaticText","name":"Still editing","depth":0},{"role":"AXButton","name":"Send","depth":0}]}'
    ;;
  *'"cmd":"type"'*)
    printf '%s\\n' '{"ok":true,"app":"Mail"}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const result = await desktopExecute.invoke({
        intent: "Send and verify confirmation",
        steps: [
          { action: "click", app: "Mail", title: "Send" },
          { action: "assert", app: "Mail", text: "Sent" },
          { action: "type", text: "Should not type" },
        ],
      }, { root: "/tmp" });

      expect(result.ok).toBe(false);
      expect(result.content).toContain("Desktop plan failed at step 2");
      const data = result.data as { failedStep: number; completedSteps: readonly { action: string; ok: boolean; detail?: string }[] };
      expect(data.failedStep).toBe(2);
      expect(data.completedSteps.map((step) => [step.action, step.ok])).toEqual([
        ["click", true],
        ["assert", false],
      ]);
      expect(data.completedSteps[1]?.detail).toContain("Last screen:");
    });
  });

  test("stops on the first failed desktop step and reports the failed receipt", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"ax_click"'*)
    printf '%s\\n' '{"ok":false,"error":"button missing"}'
    ;;
  *'"cmd":"type"'*)
    printf '%s\\n' '{"ok":true,"app":"TextEdit"}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const result = await desktopExecute.invoke({
        intent: "Click a missing button",
        steps: [
          { action: "click", title: "Missing" },
          { action: "type", text: "Should not type" },
        ],
      }, { root: "/tmp" });

      expect(result.ok).toBe(false);
      expect(result.content).toContain("Desktop plan failed at step 1");
      const data = result.data as { failedStep: number; completedSteps: readonly { action: string; ok: boolean }[] };
      expect(data.failedStep).toBe(1);
      expect(data.completedSteps).toEqual([
        expect.objectContaining({ action: "click", ok: false }),
      ]);
    });
  });

  test("suggests direct screen actions after a failed desktop plan step", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"ax_click"'*'"title":"Archive"'*)
    printf '%s\\n' '{"ok":false,"app":"Mail","error":"button missing"}'
    ;;
  *'"cmd":"ax_tree"'*'"app":"Mail"'*)
    printf '%s\\n' '{"ok":true,"app":"Mail","elements":[{"role":"AXStaticText","name":"Inbox","depth":0},{"role":"AXButton","name":"Move to Archive","depth":1},{"role":"AXTextField","name":"Search","depth":1}]}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const result = await desktopExecute.invoke({
        intent: "Archive this message",
        steps: [
          { action: "click", app: "Mail", title: "Archive" },
        ],
      }, { root: "/tmp" });

      expect(result.ok).toBe(false);
      expect(result.content).toContain("Suggested next actions from the current screen");
      expect(result.content).toContain('desktop_click {"role":"AXButton","title":"Move to Archive","app":"Mail"}');
      const data = result.data as {
        suggestedActions: readonly {
          tool: string;
          arguments: Record<string, string>;
          missing?: readonly string[];
          source: { role: string; name: string };
        }[];
      };
      expect(data.suggestedActions).toEqual([
        {
          tool: "desktop_click",
          arguments: { role: "AXButton", title: "Move to Archive", app: "Mail" },
          source: { role: "AXButton", name: "Move to Archive" },
        },
        {
          tool: "desktop_set_value",
          arguments: { role: "AXTextField", title: "Search", app: "Mail" },
          missing: ["value"],
          source: { role: "AXTextField", name: "Search" },
        },
      ]);
    });
  });

  test("suggests draft native form plans after a failed desktop plan step", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"ax_click"'*'"title":"Submit"'*)
    printf '%s\\n' '{"ok":false,"app":"Contacts","error":"button missing"}'
    ;;
  *'"cmd":"ax_tree"'*'"app":"Contacts"'*)
    printf '%s\\n' '{"ok":true,"app":"Contacts","elements":[{"role":"AXTextField","name":"Name","depth":1,"x":80,"y":100},{"role":"AXButton","name":"Save","depth":1,"x":180,"y":180}]}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const result = await desktopExecute.invoke({
        intent: "Save the contact",
        steps: [
          { action: "click", app: "Contacts", title: "Submit" },
        ],
      }, { root: "/tmp" });

      expect(result.ok).toBe(false);
      expect(result.content).toContain("Suggested native plans from the current screen");
      expect(result.content).toContain('Fill Name -> Save: desktop_execute {"intent":"Fill Name and Save in Contacts"');
      const data = result.data as {
        suggestedPlans: readonly {
          tool: string;
          title: string;
          intent: string;
          arguments: { intent: string; steps: readonly Record<string, string>[] };
          missing: readonly string[];
          reason: string;
          sourceControls: readonly { role: string; name: string }[];
        }[];
      };
      expect(data.suggestedPlans).toEqual([
        {
          tool: "desktop_execute",
          title: "Fill Name -> Save",
          intent: "Fill Name and Save in Contacts",
          arguments: {
            intent: "Fill Name and Save in Contacts",
            steps: [
              { action: "set_value", role: "AXTextField", title: "Name", app: "Contacts", value: "<value>" },
              { action: "click", role: "AXButton", title: "Save", app: "Contacts" },
            ],
          },
          missing: ["steps[0].value"],
          reason: "Visible editable field plus primary action control.",
          sourceControls: [
            { role: "AXTextField", name: "Name" },
            { role: "AXButton", name: "Save" },
          ],
        },
      ]);
    });
  });

  test("is a desktop control tool and marks sensitive native typing as high stakes", () => {
    expect(humanLoopClass("desktop_execute")).toBe("desktop_control");
    expect(humanLoopClass("desktop_set_value")).toBe("desktop_control");
    expect(highStakesHumanLoopReason({
      id: "c1",
      name: "desktop_execute",
      arguments: {
        intent: "Enter the code",
        steps: [{ action: "type", text: "123456", sensitive: true }],
      },
    })).toBe("private desktop value");
    expect(highStakesHumanLoopReason({
      id: "c2",
      name: "desktop_execute",
      arguments: {
        intent: "Enter the code",
        steps: [{ action: "set_value", title: "Code", value: "123456", sensitive: true }],
      },
    })).toBe("private desktop value");
  });
});
