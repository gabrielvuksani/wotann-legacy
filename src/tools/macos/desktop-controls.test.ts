import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { humanLoopClass } from "../../access/human-loop";
import type { StageFrame } from "../../stage/frame";
import {
  controlTargets,
  desktopListControls,
  formatControlInventory,
  isActionableControl,
  suggestedControlPlans,
} from "./desktop-controls";

async function withFakeSidecar(script: string, run: () => Promise<void>): Promise<void> {
  const previous = process.env["AGENT_CU_BIN"];
  const dir = await mkdtemp(join(tmpdir(), "agentic-desktop-controls-"));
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

describe("desktop_list_controls", () => {
  test("filters the accessibility tree to actionable controls", () => {
    expect(isActionableControl({ role: "AXButton" })).toBe(true);
    expect(isActionableControl({ role: "AXTextField" })).toBe(true);
    expect(isActionableControl({ role: "AXStaticText" })).toBe(false);
    const controls = controlTargets([
      { role: "AXWindow", name: "Main", depth: 1 },
      { role: "AXButton", name: "Send", depth: 2, x: 40, y: 50 },
      { role: "AXTextField", name: "Search", depth: 2, x: 80, y: 90 },
    ], 10, "Mail");
    expect(controls).toEqual([
      {
        role: "AXButton",
        name: "Send",
        depth: 2,
        x: 40,
        y: 50,
        canClick: true,
        canSetValue: false,
        suggestedAction: {
          tool: "desktop_click",
          arguments: { role: "AXButton", title: "Send", app: "Mail" },
        },
      },
      {
        role: "AXTextField",
        name: "Search",
        depth: 2,
        x: 80,
        y: 90,
        canClick: true,
        canSetValue: true,
        suggestedAction: {
          tool: "desktop_set_value",
          arguments: { role: "AXTextField", title: "Search", app: "Mail" },
          missing: ["value"],
        },
      },
    ]);
  });

  test("formats controls as direct desktop targets", () => {
    const text = formatControlInventory({
      ok: true,
      app: "Mail",
      elements: [
        { role: "AXButton", name: "Send", depth: 2, x: 40, y: 50 },
        { role: "AXTextField", name: "Subject", depth: 2, x: 80, y: 90 },
      ],
    }, 10);
    expect(text).toContain("Actionable controls in Mail:");
    expect(text).toContain('- AXButton "Send" at 40,50 (click) -> desktop_click {"role":"AXButton","title":"Send","app":"Mail"}');
    expect(text).toContain('- AXTextField "Subject" at 80,90 (click/set) -> desktop_set_value {"role":"AXTextField","title":"Subject","app":"Mail","value":"<value>"}');
    expect(text).toContain("Suggested desktop_execute plans:");
    expect(text).toContain('Fill Subject -> Send -> desktop_execute {"intent":"Fill Subject and Send in Mail"');
    expect(text).toContain("Use the suggested action arguments");
  });

  test("suggests native form plans when a field and primary action are visible", () => {
    const controls = controlTargets([
      { role: "AXSearchField", name: "Search", depth: 2, x: 80, y: 90 },
      { role: "AXButton", name: "Search", depth: 2, x: 190, y: 90 },
      { role: "AXTextField", name: "Subject", depth: 2, x: 80, y: 150 },
      { role: "AXButton", name: "Send", depth: 2, x: 200, y: 220 },
    ], 10, "Mail");

    expect(suggestedControlPlans(controls, 2, "Mail")).toEqual([
      {
        tool: "desktop_execute",
        title: "Fill Search -> Search",
        intent: "Fill Search and Search in Mail",
        arguments: {
          intent: "Fill Search and Search in Mail",
          steps: [
            { action: "set_value", role: "AXSearchField", title: "Search", app: "Mail", value: "<value>" },
            { action: "click", role: "AXButton", title: "Search", app: "Mail" },
          ],
        },
        missing: ["steps[0].value"],
        reason: "Visible editable field plus primary action control.",
        sourceControls: [
          { role: "AXSearchField", name: "Search" },
          { role: "AXButton", name: "Search" },
        ],
      },
      {
        tool: "desktop_execute",
        title: "Fill Subject -> Send",
        intent: "Fill Subject and Send in Mail",
        arguments: {
          intent: "Fill Subject and Send in Mail",
          steps: [
            { action: "set_value", role: "AXTextField", title: "Subject", app: "Mail", value: "<value>" },
            { action: "click", role: "AXButton", title: "Send", app: "Mail" },
            { action: "wait", role: "AXButton", title: "Send", app: "Mail", absent: true, timeoutMs: 5_000 },
          ],
        },
        missing: ["steps[0].value"],
        reason: "Visible editable field plus primary action control.",
        sourceControls: [
          { role: "AXTextField", name: "Subject" },
          { role: "AXButton", name: "Send" },
        ],
      },
    ]);
  });

  test("suggests return-key plans for search fields without a readable submit button", () => {
    const controls = controlTargets([
      { role: "AXSearchField", name: "Find", depth: 2, x: 80, y: 90 },
    ], 10, "Notes");

    expect(suggestedControlPlans(controls, 2, "Notes")).toEqual([
      {
        tool: "desktop_execute",
        title: "Fill Find -> Return",
        intent: "Fill Find and press Return in Notes",
        arguments: {
          intent: "Fill Find and press Return in Notes",
          steps: [
            { action: "set_value", role: "AXSearchField", title: "Find", app: "Notes", value: "<value>" },
            { action: "key", key: "return" },
          ],
        },
        missing: ["steps[0].value"],
        reason: "Visible search/find field with no readable submit button.",
        sourceControls: [
          { role: "AXSearchField", name: "Find" },
        ],
      },
    ]);
  });

  test("suggests a bounded plan for one unnamed editable field plus a primary action", () => {
    const controls = controlTargets([
      { role: "AXTextField", name: "", depth: 2, x: 80, y: 90 },
      { role: "AXButton", name: "Submit", depth: 2, x: 190, y: 90 },
    ], 10, "osascript");

    expect(suggestedControlPlans(controls, 2, "osascript")).toEqual([
      {
        tool: "desktop_execute",
        title: "Fill editable field -> Submit",
        intent: "Fill editable field and Submit in osascript",
        arguments: {
          intent: "Fill editable field and Submit in osascript",
          steps: [
            { action: "set_value", role: "AXTextField", app: "osascript", value: "<value>" },
            { action: "click", role: "AXButton", title: "Submit", app: "osascript" },
            { action: "wait", role: "AXButton", title: "Submit", app: "osascript", absent: true, timeoutMs: 5_000 },
          ],
        },
        missing: ["steps[0].value"],
        reason: "Only visible editable field plus primary action control.",
        sourceControls: [
          { role: "AXTextField", name: "" },
          { role: "AXButton", name: "Submit" },
        ],
      },
    ]);
  });

  test("does not plan against ambiguous unnamed editable fields", () => {
    const controls = controlTargets([
      { role: "AXTextField", name: "", depth: 2, x: 80, y: 90 },
      { role: "AXTextField", name: "", depth: 2, x: 80, y: 130 },
      { role: "AXButton", name: "Submit", depth: 2, x: 190, y: 160 },
    ], 10, "Dialog");

    expect(suggestedControlPlans(controls, 2, "Dialog")).toEqual([]);
  });

  test("points unnamed controls at visual fallback instead of guessing", () => {
    const controls = controlTargets([
      { role: "AXButton", name: "", depth: 2, x: 40, y: 50 },
    ], 10, "Calendar");

    expect(controls).toEqual([
      {
        role: "AXButton",
        name: "",
        depth: 2,
        x: 40,
        y: 50,
        canClick: true,
        canSetValue: false,
        suggestedAction: {
          tool: "desktop_screenshot",
          arguments: { app: "Calendar" },
          note: "Unnamed control: inspect the app image before using point-based click tools.",
        },
      },
    ]);
  });

  test("returns structured controls from the sidecar and emits stage telemetry", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"ax_tree"'*'"app":"Mail"'*)
    printf '%s\\n' '{"ok":true,"app":"Mail","elements":[{"role":"AXWindow","name":"Inbox","depth":1},{"role":"AXButton","name":"Reply","depth":2,"x":120,"y":80},{"role":"AXTextArea","name":"Body","depth":2,"x":150,"y":220},{"role":"AXStaticText","name":"Hello","depth":3}]}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const frames: StageFrame[] = [];
      const result = await desktopListControls.invoke({ app: "Mail", limit: 1 }, { root: "/tmp", onStage: (frame) => frames.push(frame) });

      expect(result.ok).toBe(true);
      expect(result.content).toContain('AXButton "Reply"');
      expect(result.content).not.toContain("AXTextArea");
      expect(result.data).toEqual({
        app: "Mail",
        controlCount: 2,
        controls: [{
          role: "AXButton",
          name: "Reply",
          depth: 2,
          x: 120,
          y: 80,
          canClick: true,
          canSetValue: false,
          suggestedAction: {
            tool: "desktop_click",
            arguments: { role: "AXButton", title: "Reply", app: "Mail" },
          },
        }],
      });
      expect(frames).toHaveLength(1);
      expect(frames[0]).toMatchObject({ title: "Mail", verb: "read", intent: "Listing controls in Mail" });
    });
  });

  test("reports unavailable cleanly when the sidecar is not installed", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    try {
      const result = await desktopListControls.invoke({}, { root: "/tmp" });
      expect(result.ok).toBe(false);
      expect(result.content).toContain("helper is not installed");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("is desktop observation, not a control action", () => {
    expect(humanLoopClass("desktop_list_controls")).toBe("desktop_observe");
  });
});
