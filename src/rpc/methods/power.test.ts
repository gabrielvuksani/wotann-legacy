import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { createPowerController } from "../../power/stay-available";
import type { PowerController } from "../../power/stay-available";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc power.status / power.update", () => {
  let dir: string;
  let controller: PowerController | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-power-"));
    controller = undefined;
  });

  afterEach(async () => {
    controller?.stop();
    await rm(dir, { recursive: true, force: true });
  });

  function ctx(power?: PowerController): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: join(dir, "sessions"),
        workspaceRoot: dir,
        ...(power !== undefined ? { power } : {}),
      },
      turns: createTurnHub(),
    };
  }

  async function fakeCaffeinate(): Promise<string> {
    const bin = join(dir, "caffeinate");
    await writeFile(bin, "#!/bin/sh\nsleep 600\n");
    await chmod(bin, 0o755);
    return bin;
  }

  test("status is honest when no power control is wired", async () => {
    const res = await dispatch({ id: 1, method: "power.status", params: {} }, ctx());
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toEqual({ available: false, enabled: false, active: false });
  });

  test("update flips the mode and status reflects it", async () => {
    controller = createPowerController({
      statePath: join(dir, "power.json"),
      caffeinateBin: await fakeCaffeinate(),
    });
    const c = ctx(controller);

    const on = await dispatch({ id: 2, method: "power.update", params: { stayAvailable: true } }, c);
    expect(on.ok).toBe(true);
    if (!on.ok) throw new Error("unreachable");
    expect(on.result).toEqual({ available: true, enabled: true, active: true });

    const status = await dispatch({ id: 3, method: "power.status", params: {} }, c);
    expect(status.ok).toBe(true);
    if (!status.ok) throw new Error("unreachable");
    expect(status.result).toMatchObject({ enabled: true, active: true });

    const off = await dispatch({ id: 4, method: "power.update", params: { stayAvailable: false } }, c);
    expect(off.ok).toBe(true);
    if (!off.ok) throw new Error("unreachable");
    expect(off.result).toEqual({ available: true, enabled: false, active: false });
  });

  test("update without a controller fails loudly instead of pretending", async () => {
    const res = await dispatch({ id: 5, method: "power.update", params: { stayAvailable: true } }, ctx());
    expect(res.ok).toBe(false);
  });
});
