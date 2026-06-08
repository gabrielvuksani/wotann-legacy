import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeAutonomyState } from "../../autonomy/store";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc improvements", () => {
  let dir: string;
  let workspace: string;
  let autonomyPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-improvements-"));
    workspace = await mkdtemp(join(tmpdir(), "agentic-rpc-improvements-ws-"));
    autonomyPath = join(dir, "autonomy.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });

  function ctx(withStore: boolean): RpcContext {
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

  test("returns null when autonomy is not configured", async () => {
    const res = await dispatch({ id: 1, method: "improvements.latest", params: {} }, ctx(false));

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toEqual({ improvement: null });
  });

  test("returns the latest self-improvement record", async () => {
    const improvement = {
      id: "imp1",
      sessionId: "autonomy-improve-2026-06-07-demo",
      title: "Self Improvement - Jun 7, 2026",
      summary: "Applied 1 memories, 1 persona patch, and 0 recipe drafts.",
      appliedMemoryIds: ["m1"],
      personaPatchBefore: {},
      personaPatchAfter: { soul: { values: ["Be concrete."] } },
      personaPatchRevertedAt: null,
      draftRecipeIds: [],
      artifactId: null,
      ranAt: "2026-06-07T11:00:00.000Z",
    };
    await writeAutonomyState(autonomyPath, {
      lastJournalRunAt: null,
      latestJournal: null,
      lastSelfImprovementRunAt: "2026-06-07T11:00:00.000Z",
      latestSelfImprovement: improvement,
      settings: {
        mode: "on",
        hourLocal: 6,
        nightBudget: 20,
        autopilotDailyLimit: 6,
      },
      goals: [],
      goalRuns: [],
    });

    const res = await dispatch({ id: 2, method: "improvements.latest", params: {} }, ctx(true));

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toEqual({ improvement });
  });
});
