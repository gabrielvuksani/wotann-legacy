import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";

describe("rpc autonomy settings", () => {
  let dir: string;
  let workspace: string;
  let autonomyPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-autonomy-settings-"));
    workspace = await mkdtemp(join(tmpdir(), "agentic-rpc-autonomy-settings-ws-"));
    autonomyPath = join(dir, "autonomy.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });

  function ctx(withStore = true): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: workspace,
        ...(withStore ? { autonomyPath } : {}),
      },
      turns: createTurnHub(),
    };
  }

  test("returns default local autonomy settings", async () => {
    const res = await dispatch({ id: 1, method: "autonomy.settings", params: {} }, ctx());

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toEqual({ settings: { mode: "off", hourLocal: 6, nightBudget: 40, autopilotDailyLimit: 6 } });
  });

  test("updates only the provided settings fields", async () => {
    const c = ctx();
    const updated = await dispatch({
      id: 2,
      method: "autonomy.updateSettings",
      params: { mode: "on", hourLocal: 22 },
    }, c);

    expect(updated.ok).toBe(true);
    if (!updated.ok) throw new Error("unreachable");
    expect(updated.result).toEqual({ settings: { mode: "on", hourLocal: 22, nightBudget: 40, autopilotDailyLimit: 6 } });

    const budget = await dispatch({
      id: 3,
      method: "autonomy.updateSettings",
      params: { nightBudget: 17, autopilotDailyLimit: 9 },
    }, c);

    expect(budget.ok).toBe(true);
    if (!budget.ok) throw new Error("unreachable");
    expect(budget.result).toEqual({ settings: { mode: "on", hourLocal: 22, nightBudget: 17, autopilotDailyLimit: 9 } });
  });

  test("rejects settings when the autonomy store is unavailable", async () => {
    const res = await dispatch({ id: 4, method: "autonomy.settings", params: {} }, ctx(false));

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });
});
