import { expect, test, describe } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  desktopClick,
  desktopClickPoint,
  desktopDoubleClickPoint,
  desktopRightClickPoint,
  desktopDragPoint,
  desktopElementMatches,
  desktopShortcut,
  desktopScroll,
  desktopSetValue,
  desktopScreenshot,
  desktopType,
  desktopWaitFor,
  requestDesktopPermission,
  requestScreenPermission,
  scaleScreenshotPoint,
} from "./computer-use";
import { requestAutomationPermission } from "./automation-permission";
import type { StageFrame } from "../../stage/frame";

describe("requestDesktopPermission", () => {
  test("reports unavailable (never trusted) when the sidecar is not installed", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    try {
      const result = await requestDesktopPermission(false);
      expect(result.available).toBe(false);
      expect(result.trusted).toBe(false);
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });
});

describe("requestScreenPermission", () => {
  test("reports unavailable (never trusted) when the sidecar is not installed", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    try {
      const result = await requestScreenPermission(false);
      expect(result.available).toBe(false);
      expect(result.trusted).toBe(false);
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });
});

describe("requestAutomationPermission", () => {
  test("does not launch or prompt target apps during status checks", async () => {
    const result = await requestAutomationPermission(false);
    expect(result.prompted).toBe(false);
    if (process.platform === "darwin") {
      expect(result.available).toBe(true);
      expect(result.trusted).toBe(false);
      expect(result.items.map((item) => item.status)).toEqual([
        "not_checked",
        "not_checked",
        "not_checked",
        "not_checked",
        "not_checked",
        "not_checked",
      ]);
    } else {
      expect(result.available).toBe(false);
      expect(result.items).toEqual([]);
    }
  });
});

describe("desktopElementMatches", () => {
  test("matches AX roles without requiring the caller to include AX", () => {
    expect(desktopElementMatches({ role: "AXButton", name: "Save" }, { role: "button" })).toBe(true);
    expect(desktopElementMatches({ role: "AXTextField", name: "Search" }, { role: "button" })).toBe(false);
  });

  test("matches title and text case-insensitively against the element name", () => {
    const element = { role: "AXStaticText", name: "Export complete" };
    expect(desktopElementMatches(element, { text: "export" })).toBe(true);
    expect(desktopElementMatches(element, { title: "complete" })).toBe(true);
    expect(desktopElementMatches(element, { text: "saved" })).toBe(false);
  });
});

describe("scaleScreenshotPoint", () => {
  test("maps screenshot pixels into screen coordinates with independent x/y scale", () => {
    expect(scaleScreenshotPoint({
      x: 600,
      y: 300,
      imageWidth: 1200,
      imageHeight: 600,
      screenWidth: 600,
      screenHeight: 300,
    })).toEqual({ x: 300, y: 150 });
  });

  test("adds the captured window origin when screenshot geometry is cropped", () => {
    expect(scaleScreenshotPoint({
      x: 50,
      y: 50,
      imageWidth: 100,
      imageHeight: 100,
      screenX: 200,
      screenY: 300,
      screenWidth: 400,
      screenHeight: 200,
    })).toEqual({ x: 400, y: 400 });
  });
});

describe("vision fallback tools", () => {
  test("report unavailable cleanly when the sidecar is not installed", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    try {
      const shot = await desktopScreenshot.invoke({}, { root: "/tmp" });
      const click = await desktopClickPoint.invoke({
        x: 10,
        y: 20,
        imageWidth: 100,
        imageHeight: 200,
      }, { root: "/tmp" });
      const rightClick = await desktopRightClickPoint.invoke({
        x: 10,
        y: 20,
        imageWidth: 100,
        imageHeight: 200,
      }, { root: "/tmp" });
      const shortcut = await desktopShortcut.invoke({
        modifiers: ["command"],
        key: "f",
      }, { root: "/tmp" });
      const doubleClick = await desktopDoubleClickPoint.invoke({
        x: 10,
        y: 20,
        imageWidth: 100,
        imageHeight: 200,
      }, { root: "/tmp" });
      expect(shot.ok).toBe(false);
      expect(click.ok).toBe(false);
      expect(doubleClick.ok).toBe(false);
      expect(rightClick.ok).toBe(false);
      expect(shortcut.ok).toBe(false);
      expect(shot.content).toContain("helper is not installed");
      expect(click.content).toContain("helper is not installed");
      expect(doubleClick.content).toContain("helper is not installed");
      expect(rightClick.content).toContain("helper is not installed");
      expect(shortcut.content).toContain("helper is not installed");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("desktop_click_point emits a Stage cursor before attempting the visual click", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    let captured: StageFrame | undefined;
    try {
      const click = await desktopClickPoint.invoke({
        x: 10,
        y: 20,
        imageWidth: 100,
        imageHeight: 200,
      }, {
        root: "/tmp",
        onStage: (frame) => {
          captured = frame;
        },
      });

      expect(click.ok).toBe(false);
      expect(captured?.verb).toBe("click");
      expect(captured?.intent).toBe("Clicking visual point (10, 20)");
      expect(captured?.cursor).toEqual({
        x: 10,
        y: 20,
        width: 100,
        height: 200,
        space: "screenshot",
        label: "visual point",
      });
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("desktop_screenshot can request a named app window and returns click geometry", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-screenshot-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
case "$1" in
  *'"cmd":"screenshot"'*'"app":"Preview"'*)
    printf '%s\\n' '{"ok":true,"app":"Preview","imageUrl":"data:image/png;base64,abc","width":500,"height":400,"screenX":100,"screenY":200,"screenWidth":250,"screenHeight":200}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"wrong command"}'
    ;;
esac
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const shot = await desktopScreenshot.invoke({ app: "Preview" }, { root: "/tmp" });
      expect(shot.ok).toBe(true);
      expect(shot.content).toContain("Captured a Preview window image");
      expect(shot.content).toContain("screenX=100");
      expect(shot.images).toEqual([{ imageUrl: "data:image/png;base64,abc", detail: "high" }]);
      expect(shot.data).toEqual({
        app: "Preview",
        width: 500,
        height: 400,
        screenX: 100,
        screenY: 200,
        screenWidth: 250,
        screenHeight: 200,
      });
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_click_point forwards cropped screenshot geometry to the sidecar", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-click-point-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
case "$1" in
  *'"cmd":"click_point"'*'"screenX":100'*'"screenY":200'*'"screenWidth":250'*'"screenHeight":200'*)
    printf '%s\\n' '{"ok":true,"acted":"clicked","x":125,"y":225}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"missing geometry"}'
    ;;
esac
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const click = await desktopClickPoint.invoke({
        x: 50,
        y: 50,
        imageWidth: 500,
        imageHeight: 400,
        screenX: 100,
        screenY: 200,
        screenWidth: 250,
        screenHeight: 200,
      }, { root: "/tmp" });
      expect(click.ok).toBe(true);
      expect(click.content).toBe("Clicked the visual point.");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_double_click_point emits a Stage cursor before attempting the visual double-click", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    let captured: StageFrame | undefined;
    try {
      const doubleClick = await desktopDoubleClickPoint.invoke({
        x: 10,
        y: 20,
        imageWidth: 100,
        imageHeight: 200,
      }, {
        root: "/tmp",
        onStage: (frame) => {
          captured = frame;
        },
      });

      expect(doubleClick.ok).toBe(false);
      expect(captured?.verb).toBe("double_click");
      expect(captured?.intent).toBe("Double-clicking visual point (10, 20)");
      expect(captured?.cursor).toEqual({
        x: 10,
        y: 20,
        width: 100,
        height: 200,
        space: "screenshot",
        label: "double-click point",
      });
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("desktop_double_click_point forwards cropped screenshot geometry to the sidecar", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-double-click-point-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
case "$1" in
  *'"cmd":"double_click_point"'*'"x":50'*'"y":50'*'"screenX":100'*'"screenY":200'*'"screenWidth":250'*'"screenHeight":200'*)
    printf '%s\\n' '{"ok":true,"acted":"double-clicked","x":125,"y":225}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"missing double-click geometry"}'
    ;;
esac
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const doubleClick = await desktopDoubleClickPoint.invoke({
        x: 50,
        y: 50,
        imageWidth: 500,
        imageHeight: 400,
        screenX: 100,
        screenY: 200,
        screenWidth: 250,
        screenHeight: 200,
      }, { root: "/tmp" });
      expect(doubleClick.ok).toBe(true);
      expect(doubleClick.content).toBe("Double-clicked the visual point.");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_right_click_point emits a Stage cursor before attempting the visual right-click", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    let captured: StageFrame | undefined;
    try {
      const rightClick = await desktopRightClickPoint.invoke({
        x: 10,
        y: 20,
        imageWidth: 100,
        imageHeight: 200,
      }, {
        root: "/tmp",
        onStage: (frame) => {
          captured = frame;
        },
      });

      expect(rightClick.ok).toBe(false);
      expect(captured?.verb).toBe("right_click");
      expect(captured?.intent).toBe("Right-clicking visual point (10, 20)");
      expect(captured?.cursor).toEqual({
        x: 10,
        y: 20,
        width: 100,
        height: 200,
        space: "screenshot",
        label: "context menu point",
      });
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("desktop_right_click_point forwards cropped screenshot geometry to the sidecar", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-right-click-point-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
case "$1" in
  *'"cmd":"right_click_point"'*'"x":50'*'"y":50'*'"screenX":100'*'"screenY":200'*'"screenWidth":250'*'"screenHeight":200'*)
    printf '%s\\n' '{"ok":true,"acted":"right-clicked","x":125,"y":225}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"missing right-click geometry"}'
    ;;
esac
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const rightClick = await desktopRightClickPoint.invoke({
        x: 50,
        y: 50,
        imageWidth: 500,
        imageHeight: 400,
        screenX: 100,
        screenY: 200,
        screenWidth: 250,
        screenHeight: 200,
      }, { root: "/tmp" });
      expect(rightClick.ok).toBe(true);
      expect(rightClick.content).toBe("Right-clicked the visual point.");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_drag_point emits a Stage cursor before attempting the visual drag", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    let captured: StageFrame | undefined;
    try {
      const drag = await desktopDragPoint.invoke({
        fromX: 10,
        fromY: 20,
        toX: 80,
        toY: 25,
        imageWidth: 100,
        imageHeight: 200,
      }, {
        root: "/tmp",
        onStage: (frame) => {
          captured = frame;
        },
      });

      expect(drag.ok).toBe(false);
      expect(captured?.verb).toBe("drag");
      expect(captured?.intent).toBe("Dragging visual point (10, 20) to (80, 25)");
      expect(captured?.cursor).toEqual({
        x: 10,
        y: 20,
        width: 100,
        height: 200,
        space: "screenshot",
        label: "drag start",
      });
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("desktop_drag_point forwards cropped screenshot geometry to the sidecar", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-drag-point-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
case "$1" in
  *'"cmd":"drag_point"'*'"fromX":50'*'"fromY":50'*'"toX":150'*'"toY":70'*'"screenX":100'*'"screenY":200'*'"screenWidth":250'*'"screenHeight":200'*)
    printf '%s\\n' '{"ok":true,"acted":"dragged","fromX":125,"fromY":225,"toX":175,"toY":235}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"missing drag geometry"}'
    ;;
esac
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const drag = await desktopDragPoint.invoke({
        fromX: 50,
        fromY: 50,
        toX: 150,
        toY: 70,
        imageWidth: 500,
        imageHeight: 400,
        screenX: 100,
        screenY: 200,
        screenWidth: 250,
        screenHeight: 200,
      }, { root: "/tmp" });
      expect(drag.ok).toBe(true);
      expect(drag.content).toBe("Dragged from (50, 50) to (150, 70) on the screen.");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_click accepts a named app target for focus-preserving AXPress attempts", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    try {
      const click = await desktopClick.invoke({
        app: "TextEdit",
        role: "AXButton",
        title: "OK",
      }, { root: "/tmp" });
      expect(click.ok).toBe(false);
      expect(click.content).toContain("helper is not installed");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("desktop_scroll reports unavailable cleanly when the sidecar is not installed", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    try {
      const scroll = await desktopScroll.invoke({ direction: "down" }, { root: "/tmp" });
      expect(scroll.ok).toBe(false);
      expect(scroll.content).toContain("helper is not installed");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("desktop_type forwards text while redacting sensitive result copy", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-type-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
case "$1" in
  *'"cmd":"type"'*'"text":"123456"'*)
    printf '%s\\n' '{"ok":true}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"wrong type command"}'
    ;;
esac
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const typed = await desktopType.invoke({ text: "123456", sensitive: true }, { root: "/tmp" });
      expect(typed.ok).toBe(true);
      expect(typed.content).toBe("Typed sensitive text.");
      expect(typed.data).toEqual({ sensitive: true });
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_set_value targets a named field and redacts sensitive result copy", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-set-value-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
case "$1" in
  *'"cmd":"ax_set_value"'*'"role":"AXTextField"'*'"title":"Code"'*'"value":"123456"'*'"app":"TextEdit"'*)
    printf '%s\\n' '{"ok":true,"app":"TextEdit","acted":"set value","target":{"role":"AXTextField","name":"Code"}}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"wrong set-value command"}'
    ;;
esac
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const frames: StageFrame[] = [];
      const set = await desktopSetValue.invoke({
        app: "TextEdit",
        role: "AXTextField",
        title: "Code",
        value: "123456",
        sensitive: true,
      }, {
        root: "/tmp",
        onStage: (frame) => frames.push(frame),
      });
      expect(set.ok).toBe(true);
      expect(set.content).toBe("Set sensitive text in Code in TextEdit.");
      expect(set.data).toEqual({ app: "TextEdit", sensitive: true });
      expect(frames[0]?.verb).toBe("type");
      expect(frames[0]?.target).toEqual({ role: "AXTextField", name: "Code" });
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_shortcut forwards modifiers and key to the sidecar", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-shortcut-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
case "$1" in
  *'"cmd":"shortcut"'*'"modifiers":["command","shift"]'*'"key":"n"'*)
    printf '%s\\n' '{"ok":true,"acted":"pressed shortcut","key":"n","modifiers":["command","shift"]}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"missing shortcut args"}'
    ;;
esac
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const shortcut = await desktopShortcut.invoke({
        modifiers: ["command", "shift"],
        key: "n",
      }, { root: "/tmp" });
      expect(shortcut.ok).toBe(true);
      expect(shortcut.content).toBe("Pressed Command-Shift-N.");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_scroll forwards the target app, direction, and amount to the sidecar", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-scroll-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
case "$1" in
  *'"cmd":"scroll"'*'"app":"Notes"'*'"direction":"down"'*'"amount":7'*)
    printf '%s\\n' '{"ok":true,"app":"Notes","direction":"down","amount":7}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"wrong scroll command"}'
    ;;
esac
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    let captured: StageFrame | undefined;
    try {
      const scroll = await desktopScroll.invoke({
        app: "Notes",
        direction: "down",
        amount: 7,
      }, {
        root: "/tmp",
        onStage: (frame) => {
          captured = frame;
        },
      });

      expect(scroll.ok).toBe(true);
      expect(scroll.content).toBe("Scrolled down in Notes.");
      expect(scroll.data).toEqual({ app: "Notes", direction: "down", amount: 7 });
      expect(captured?.verb).toBe("scroll");
      expect(captured?.intent).toBe("Scrolling down in Notes");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_wait_for can wait for a transient element to disappear", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-wait-absent-"));
    const bin = join(dir, "wotann-cu");
    const state = join(dir, "state");
    await writeFile(bin, `#!/bin/sh
if [ ! -f "${state}" ]; then
  touch "${state}"
  printf '%s\\n' '{"ok":true,"app":"Preview","elements":[{"role":"AXStaticText","name":"Loading","depth":1}]}'
else
  printf '%s\\n' '{"ok":true,"app":"Preview","elements":[{"role":"AXButton","name":"Done","depth":1}]}'
fi
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const wait = await desktopWaitFor.invoke({ app: "Preview", text: "Loading", absent: true, timeoutMs: 1_500 }, { root: "/tmp" });
      expect(wait.ok).toBe(true);
      expect(wait.content).toContain('No longer found text "Loading" in Preview');
      expect(wait.data).toEqual({ app: "Preview", absent: true });
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_wait_for treats the target app closing as a successful disappearance", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-wait-app-gone-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
printf '%s\\n' '{"ok":false,"error":"That app is not running: osascript"}'
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const wait = await desktopWaitFor.invoke({ app: "osascript", title: "Submit", absent: true, timeoutMs: 300 }, { root: "/tmp" });
      expect(wait.ok).toBe(true);
      expect(wait.content).toContain('No longer found "Submit" because osascript is not running.');
      expect(wait.data).toEqual({ app: "osascript", absent: true });
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("desktop_wait_for reports timeout when an element never disappears", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    const dir = await mkdtemp(join(tmpdir(), "agentic-cu-wait-timeout-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, `#!/bin/sh
printf '%s\\n' '{"ok":true,"app":"Preview","elements":[{"role":"AXStaticText","name":"Loading","depth":1}]}'
`);
    await chmod(bin, 0o755);
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const wait = await desktopWaitFor.invoke({ app: "Preview", text: "Loading", absent: true, timeoutMs: 300 }, { root: "/tmp" });
      expect(wait.ok).toBe(false);
      expect(wait.content).toContain('Timed out waiting for text "Loading" to disappear in Preview');
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
