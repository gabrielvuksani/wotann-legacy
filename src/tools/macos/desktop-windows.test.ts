import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { humanLoopClass } from "../../access/human-loop";
import { desktopListWindows, formatWindowInventory } from "./desktop-windows";

async function withFakeSidecar(script: string, run: () => Promise<void>): Promise<void> {
  const previous = process.env["AGENT_CU_BIN"];
  const dir = await mkdtemp(join(tmpdir(), "agentic-desktop-windows-"));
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

describe("desktop_list_windows", () => {
  test("formats app and window inventory for grounding", () => {
    expect(formatWindowInventory({
      ok: true,
      app: "Wotann",
      apps: [{
        name: "Wotann",
        pid: 101,
        frontmost: true,
        active: true,
        windowCount: 1,
        windows: [{
          title: "Settings",
          focused: true,
          minimized: false,
          x: 20,
          y: 30,
          width: 900,
          height: 700,
        }],
      }],
    }, 10)).toContain('- window "Settings" focused at 20,30 900x700');
  });

  test("returns structured apps and windows from the sidecar", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"windows"'*)
    printf '%s\\n' '{"ok":true,"app":"Wotann","apps":[{"name":"Wotann","bundleId":"dev.wotann.mac","pid":101,"frontmost":true,"active":true,"windowCount":1,"windows":[{"title":"Settings","focused":true,"minimized":false,"x":20,"y":30,"width":900,"height":700}]},{"name":"Notes","pid":202,"frontmost":false,"active":false,"windowCount":0,"windows":[]}]}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const result = await desktopListWindows.invoke({ limit: 1 }, { root: "/tmp" });

      expect(result.ok).toBe(true);
      expect(result.content).toContain("Open Mac apps and windows:");
      expect(result.content).toContain("Wotann (frontmost, active)");
      expect(result.content).not.toContain("Notes");
      const data = result.data as {
        frontmostApp: string;
        appCount: number;
        apps: readonly {
          name: string;
          bundleId?: string;
          pid?: number;
          frontmost?: boolean;
          active?: boolean;
          windowCount?: number;
          windows: readonly {
            title: string;
            focused?: boolean;
            minimized?: boolean;
            x?: number;
            y?: number;
            width?: number;
            height?: number;
          }[];
        }[];
      };
      expect(data.frontmostApp).toBe("Wotann");
      expect(data.appCount).toBe(2);
      expect(data.apps).toEqual([{
        name: "Wotann",
        bundleId: "dev.wotann.mac",
        pid: 101,
        frontmost: true,
        active: true,
        windowCount: 1,
        windows: [{
          title: "Settings",
          focused: true,
          minimized: false,
          x: 20,
          y: 30,
          width: 900,
          height: 700,
        }],
      }]);
    });
  });

  test("reports unavailable cleanly when the sidecar is not installed", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    try {
      const result = await desktopListWindows.invoke({}, { root: "/tmp" });
      expect(result.ok).toBe(false);
      expect(result.content).toContain("helper is not installed");
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("is desktop observation, not a control action", () => {
    expect(humanLoopClass("desktop_list_windows")).toBe("desktop_observe");
  });
});
