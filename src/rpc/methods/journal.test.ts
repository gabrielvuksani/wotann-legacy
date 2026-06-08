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

describe("rpc journal", () => {
  let dir: string;
  let workspace: string;
  let autonomyPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-journal-"));
    workspace = await mkdtemp(join(tmpdir(), "agentic-rpc-journal-ws-"));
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
    const res = await dispatch({ id: 1, method: "journal.latest", params: {} }, ctx(false));

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toEqual({ journal: null });
  });

  test("returns the latest journal from the autonomy store", async () => {
    const journal = {
      id: "j1",
      sessionId: "autonomy-2026-06-07-demo",
      title: "Morning Briefing - Jun 7, 2026",
      summary: "Review the budget draft.",
      memoryId: null,
      artifactId: "a1",
      ranAt: "2026-06-07T10:00:00.000Z",
    };
    await writeAutonomyState(autonomyPath, {
      lastJournalRunAt: "2026-06-07T10:00:00.000Z",
      latestJournal: journal,
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: {
        mode: "journal",
        hourLocal: 6,
        nightBudget: 20,
        autopilotDailyLimit: 6,
      },
      goals: [],
      goalRuns: [],
    });

    const res = await dispatch({ id: 2, method: "journal.latest", params: {} }, ctx(true));

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toEqual({ journal });
  });
});
