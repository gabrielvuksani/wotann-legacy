import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { humanLoopClass } from "../../access/human-loop";
import type { StageFrame } from "../../stage/frame";
import { desktopFocusWindow } from "./desktop-focus";

async function withFakeSidecar(script: string, run: () => Promise<void>): Promise<void> {
  const previous = process.env["AGENT_CU_BIN"];
  const dir = await mkdtemp(join(tmpdir(), "agentic-desktop-focus-"));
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

describe("desktop_focus_window", () => {
  test("focuses a running app window and emits stage telemetry", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"focus_window"'*)
    printf '%s\\n' '{"ok":true,"app":"Wotann","activated":true,"raised":true,"focused":true,"window":{"title":"Settings","focused":true,"minimized":false,"x":20,"y":30,"width":900,"height":700}}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const frames: StageFrame[] = [];
      const result = await desktopFocusWindow.invoke({ app: "Wotann", title: "Settings" }, { root: "/tmp", onStage: (frame) => frames.push(frame) });

      expect(result.ok).toBe(true);
      expect(result.content).toBe('Focused Wotann window "Settings".');
      expect(result.data).toEqual({
        app: "Wotann",
        activated: true,
        raised: true,
        focused: true,
        window: {
          title: "Settings",
          focused: true,
          minimized: false,
          x: 20,
          y: 30,
          width: 900,
          height: 700,
        },
      });
      expect(frames).toHaveLength(1);
      expect(frames[0]).toMatchObject({ title: "Wotann", verb: "focus", intent: 'Focusing Wotann window "Settings"' });
    });
  });

  test("surfaces ambiguous window matches without guessing", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":false,"ambiguous":true,"error":"That matches 2 Safari windows. Give a more exact window title."}'
`, async () => {
      const result = await desktopFocusWindow.invoke({ app: "Safari", title: "Inbox" }, { root: "/tmp" });
      expect(result.ok).toBe(false);
      expect(result.content).toContain("Give a more exact window title");
    });
  });

  test("reports unavailable cleanly when the sidecar is not installed", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    try {
      const result = await desktopFocusWindow.invoke({ app: "Wotann" }, { root: "/tmp" });
      expect(result.ok).toBe(false);
      expect(result.content).toContain("helper is not installed");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("is desktop control because it changes the focused app/window", () => {
    expect(humanLoopClass("desktop_focus_window")).toBe("desktop_control");
  });
});
