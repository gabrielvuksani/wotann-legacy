import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

async function withFakeSidecar(script: string, run: () => Promise<void>): Promise<void> {
  const previous = process.env["AGENT_CU_BIN"];
  const dir = await mkdtemp(join(tmpdir(), "agentic-desktop-peek-"));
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

describe("rpc desktop.peek", () => {
  let dir: string;
  let workspace: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-peek-"));
    workspace = await mkdtemp(join(tmpdir(), "agentic-rpc-peek-ws-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: workspace,
      },
      turns: createTurnHub(),
    };
  }

  test("reports honestly when the screen helper is not installed", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = join(tmpdir(), "definitely-missing-wotann-cu");
    try {
      const res = await dispatch({ id: 1, method: "desktop.peek", params: {} }, ctx());
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("unreachable");
      expect(res.result).toMatchObject({ available: false, reason: "no_helper" });
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("returns a transient screen image, asking the helper for a bounded JPEG by default", async () => {
    // The fake answers ONLY when the command carries the data-saver fields: a peek is a phone
    // preview, so the default capture is bounded (1600px longest edge) and JPEG-encoded.
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *'"cmd":"screenshot"'*'"maxDim":1600'*'"format":"jpeg"'*)
    printf '%s\\n' '{"ok":true,"app":"Notes","imageUrl":"data:image/jpeg;base64,aGk=","width":1280,"height":800}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const res = await dispatch({ id: 2, method: "desktop.peek", params: { app: "Notes" } }, ctx());
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("unreachable");
      const result = res.result as { available: boolean; image?: { imageUrl: string; width: number; height: number; app?: string; capturedAt: string } };
      expect(result.available).toBe(true);
      expect(result.image).toMatchObject({
        imageUrl: "data:image/jpeg;base64,aGk=",
        width: 1280,
        height: 800,
        app: "Notes",
      });
      expect(typeof result.image?.capturedAt).toBe("string");
    });
  });

  test("full:true asks for the untouched full-resolution capture instead", async () => {
    await withFakeSidecar(`#!/bin/sh
case "$1" in
  *maxDim*|*format*)
    printf '%s\\n' '{"ok":false,"error":"a full peek must not bound the capture"}'
    ;;
  *'"cmd":"screenshot"'*)
    printf '%s\\n' '{"ok":true,"imageUrl":"data:image/png;base64,aGk=","width":3600,"height":2338}'
    ;;
  *)
    printf '%s\\n' '{"ok":false,"error":"unexpected command"}'
    ;;
esac
`, async () => {
      const res = await dispatch({ id: 4, method: "desktop.peek", params: { full: true } }, ctx());
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("unreachable");
      const result = res.result as { available: boolean; image?: { imageUrl: string; width: number } };
      expect(result.available).toBe(true);
      expect(result.image).toMatchObject({ imageUrl: "data:image/png;base64,aGk=", width: 3600 });
    });
  });

  test("a sidecar failure surfaces its reason instead of a fake image", async () => {
    await withFakeSidecar(`#!/bin/sh
printf '%s\\n' '{"ok":false,"error":"Screen Recording permission is off"}'
`, async () => {
      const res = await dispatch({ id: 3, method: "desktop.peek", params: {} }, ctx());
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("unreachable");
      expect(res.result).toMatchObject({
        available: false,
        reason: "capture_failed",
        message: "Screen Recording permission is off",
      });
    });
  });
});
