import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import type { StageFrame } from "../../stage/frame";
import {
  desktopClick,
  desktopCloseWindow,
  desktopKey,
  desktopScreenshot,
  desktopScroll,
  desktopSetValue,
  desktopShortcut,
  desktopType,
  desktopWaitFor,
} from "./computer-use";

async function withFakeSidecar(script: string, run: () => Promise<void>): Promise<void> {
  const previous = process.env["AGENT_CU_BIN"];
  const dir = await mkdtemp(join(tmpdir(), "agentic-cu-verbs-"));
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

describe("desktop verbs (fake sidecar)", () => {
  test("desktop_click acts and shows the target on the Work Stage", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":true,"acted":"Pressed","app":"Notes","target":{"role":"AXButton","name":"New Note"}}'
`, async () => {
      const frames: StageFrame[] = [];
      const res = await desktopClick.invoke({ title: "New Note" }, { root: "/tmp", onStage: (f) => frames.push(f) });
      expect(res.ok).toBe(true);
      expect(res.content).toBe("Pressed New Note in Notes.");
      expect(frames[0]).toMatchObject({ verb: "click", intent: "Clicking New Note" });
    });
  });

  test("desktop_click refuses an ambiguous match verbatim instead of guessing", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":false,"ambiguous":true,"error":"That matches 2 elements in Notes: AXButton \\"Save\\", AXMenuItem \\"Save\\"."}'
`, async () => {
      const res = await desktopClick.invoke({ title: "Save" }, { root: "/tmp" });
      expect(res.ok).toBe(false);
      expect(res.content).toContain("matches 2 elements");
    });
  });

  test("desktop_close_window asks the native close button and shows save-sheet guidance", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"close_window"'*'"app":"TextEdit"'*'"title":"Untitled"'*)
    printf '%s\\n' '{"ok":true,"app":"TextEdit","window":{"title":"Untitled","focused":true},"closedRequested":true}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const frames: StageFrame[] = [];
      const res = await desktopCloseWindow.invoke({ app: "TextEdit", title: "Untitled" }, { root: "/tmp", onStage: (f) => frames.push(f) });
      expect(res.ok).toBe(true);
      expect(res.content).toContain('Asked TextEdit window "Untitled" to close');
      expect(res.content).toContain("inspect it before choosing Save, Delete, or Cancel");
      expect(res.data).toEqual({ app: "TextEdit", window: "Untitled" });
      expect(frames[0]).toMatchObject({ verb: "close", intent: 'Closing TextEdit window "Untitled"' });
    });
  });

  test("a missing Accessibility grant surfaces the System Settings path", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":false,"error":"not trusted","needsPermission":"accessibility"}'
`, async () => {
      const res = await desktopClick.invoke({ title: "Save" }, { root: "/tmp" });
      expect(res.ok).toBe(false);
      expect(res.content).toContain("Privacy & Security > Accessibility");
    });
  });

  test("desktop_type never echoes sensitive text back", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":true}'
`, async () => {
      const res = await desktopType.invoke({ text: "hunter2", sensitive: true }, { root: "/tmp" });
      expect(res.ok).toBe(true);
      expect(res.content).toBe("Typed sensitive text.");
      expect(res.content).not.toContain("hunter2");
      expect(res.data).toEqual({ sensitive: true });
    });
  });

  test("desktop_set_value refuses ambiguity and reports the field on success", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"title":"Name"'*) printf '%s\\n' '{"ok":true,"app":"Contacts","target":{"role":"AXTextField","name":"Name"}}' ;;
  *) printf '%s\\n' '{"ok":false,"ambiguous":true,"error":"That matches 2 fields."}' ;;
esac
`, async () => {
      const ambiguous = await desktopSetValue.invoke({ title: "Field", value: "x" }, { root: "/tmp" });
      expect(ambiguous.ok).toBe(false);
      expect(ambiguous.content).toContain("matches 2 fields");

      const ok = await desktopSetValue.invoke({ title: "Name", value: "Ada" }, { root: "/tmp" });
      expect(ok.ok).toBe(true);
      expect(ok.content).toBe("Set Name in Contacts.");
    });
  });

  test("desktop_key and desktop_shortcut report the press in plain words", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":true}'
`, async () => {
      const key = await desktopKey.invoke({ key: "return" }, { root: "/tmp" });
      expect(key).toMatchObject({ ok: true, content: "Pressed return." });

      const shortcut = await desktopShortcut.invoke({ modifiers: ["command", "shift"], key: "n" }, { root: "/tmp" });
      expect(shortcut).toMatchObject({ ok: true, content: "Pressed Command-Shift-N." });
    });
  });

  test("desktop_scroll reports direction and app", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":true,"app":"Safari"}'
`, async () => {
      const res = await desktopScroll.invoke({ direction: "down" }, { root: "/tmp" });
      expect(res.ok).toBe(true);
      expect(res.content).toBe("Scrolled down in Safari.");
      expect(res.data).toMatchObject({ app: "Safari", direction: "down", amount: 5 });
    });
  });

  test("desktop_wait_for finds appearing text and reports a disappeared one", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":true,"app":"Mail","elements":[{"role":"AXStaticText","name":"Saved","depth":1}]}'
`, async () => {
      const present = await desktopWaitFor.invoke({ text: "Saved", timeoutMs: 500 }, { root: "/tmp" });
      expect(present.ok).toBe(true);
      expect(present.content).toContain('Found text "Saved" in Mail');
      expect(present.data).toMatchObject({ matched: { role: "AXStaticText", name: "Saved" } });

      const absent = await desktopWaitFor.invoke({ text: "Sending", absent: true, timeoutMs: 500 }, { root: "/tmp" });
      expect(absent.ok).toBe(true);
      expect(absent.content).toContain('No longer found text "Sending" in Mail');
    });
  });

  test("desktop_wait_for times out honestly with the last screen attached", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":true,"app":"Mail","elements":[]}'
`, async () => {
      const res = await desktopWaitFor.invoke({ text: "Saved", timeoutMs: 300 }, { root: "/tmp" });
      expect(res.ok).toBe(false);
      expect(res.content).toContain("Timed out waiting for");
      expect(res.content).toContain("Last screen:");
    });
  });

  test("desktop_screenshot returns the image with click geometry", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":true,"app":"Calculator","imageUrl":"data:image/png;base64,abc","width":600,"height":400,"screenX":100,"screenY":50,"screenWidth":1200,"screenHeight":800}'
`, async () => {
      const res = await desktopScreenshot.invoke({ app: "Calculator" }, { root: "/tmp" });
      expect(res.ok).toBe(true);
      expect(res.content).toContain("Captured a Calculator window image (600x400)");
      expect(res.images?.[0]).toMatchObject({ imageUrl: "data:image/png;base64,abc" });
      expect(res.data).toMatchObject({ app: "Calculator", width: 600, height: 400, screenX: 100, screenY: 50 });
    });
  });

  test("desktop_screenshot without an image fails as a value", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":true}'
`, async () => {
      const res = await desktopScreenshot.invoke({}, { root: "/tmp" });
      expect(res.ok).toBe(false);
      expect(res.content).toContain("did not return an image");
    });
  });
});
