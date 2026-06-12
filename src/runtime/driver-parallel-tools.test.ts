import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import { createModelCallBudget } from "./services";
import { scriptedProvider } from "../providers/scripted";
import { createRegistry, defineTool } from "../tools/index";

// Consecutive parallelizable safe reads overlap in wall-clock time (an I/O-scheduling concern
// of the driver shell), while the pure core still reduces one ordered tool_result at a time -
// so the model's context order and the durable log are exactly what a serial run produces.

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("runtime/driver parallel safe tools", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-par-sess-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-par-ws-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ReturnType<typeof scriptedProvider>, registry: RuntimeServices["registry"]): RuntimeServices {
    return { provider, registry, sessionsDir: dir, workspaceRoot: ws };
  }

  test("consecutive parallelizable reads overlap, yet results enter the context in call order", async () => {
    const marks: string[] = [];
    const slowRead = defineTool({
      name: "slow_read",
      description: "a slow order-independent read",
      risk: "safe",
      parallelizable: true,
      schema: z.object({}),
      async run() {
        marks.push("slow:start");
        await sleep(60);
        marks.push("slow:end");
        return { ok: true, content: "slow content" };
      },
    });
    const fastRead = defineTool({
      name: "fast_read",
      description: "a fast order-independent read",
      risk: "safe",
      parallelizable: true,
      schema: z.object({}),
      async run() {
        marks.push("fast:start");
        await sleep(5);
        marks.push("fast:end");
        return { ok: true, content: "fast content" };
      },
    });
    const provider = scriptedProvider([
      { content: "", toolCalls: [
        { id: "c1", name: "slow_read", arguments: {} },
        { id: "c2", name: "fast_read", arguments: {} },
      ] },
      { content: "done", toolCalls: [] },
    ]);

    const result = await runTurn(services(provider, createRegistry([slowRead, fastRead])), "turnOverlap", "read both");

    expect(result.ok).toBe(true);
    // Overlap proof: the fast read finished while the slow one was still running.
    expect(marks).toEqual(["slow:start", "fast:start", "fast:end", "slow:end"]);
    // Context-order proof: the model still sees slow_read's result first, then fast_read's.
    const toolMsgs = provider.calls[1]?.messages.filter((m) => m.role === "tool") ?? [];
    expect(toolMsgs.map((m) => (m.role === "tool" ? m.toolName : ""))).toEqual(["slow_read", "fast_read"]);
    expect(toolMsgs[0]?.content).toBe("slow content");
    expect(toolMsgs[1]?.content).toBe("fast content");
  });

  test("a safe tool that did NOT opt in stays serial after a parallelizable one", async () => {
    const marks: string[] = [];
    const parallelRead = defineTool({
      name: "parallel_read",
      description: "an order-independent read",
      risk: "safe",
      parallelizable: true,
      schema: z.object({}),
      async run() {
        marks.push("parallel:start");
        await sleep(40);
        marks.push("parallel:end");
        return { ok: true, content: "parallel" };
      },
    });
    const statefulRead = defineTool({
      name: "stateful_read",
      description: "a safe read of a shared live surface - order matters",
      risk: "safe",
      schema: z.object({}),
      async run() {
        marks.push("stateful:start");
        marks.push("stateful:end");
        return { ok: true, content: "stateful" };
      },
    });
    const provider = scriptedProvider([
      { content: "", toolCalls: [
        { id: "c1", name: "parallel_read", arguments: {} },
        { id: "c2", name: "stateful_read", arguments: {} },
      ] },
      { content: "done", toolCalls: [] },
    ]);

    const result = await runTurn(services(provider, createRegistry([parallelRead, statefulRead])), "turnSerial", "read both");

    expect(result.ok).toBe(true);
    // The non-opted-in tool must not start until the first read fully completed.
    expect(marks).toEqual(["parallel:start", "parallel:end", "stateful:start", "stateful:end"]);
  });

  test("the durable log keeps the serial call/result interleaving even when execution overlapped", async () => {
    const mk = (name: string, delay: number) =>
      defineTool({
        name,
        description: "an order-independent read",
        risk: "safe",
        parallelizable: true,
        schema: z.object({}),
        async run() {
          await sleep(delay);
          return { ok: true, content: `${name} content` };
        },
      });
    const provider = scriptedProvider([
      { content: "", toolCalls: [
        { id: "c1", name: "read_a", arguments: {} },
        { id: "c2", name: "read_b", arguments: {} },
      ] },
      { content: "done", toolCalls: [] },
    ]);

    await runTurn(services(provider, createRegistry([mk("read_a", 50), mk("read_b", 5)])), "turnLog", "read both");

    const { readEvents } = await import("../sessions/store");
    const kinds = (await readEvents(dir, "turnLog"))
      .filter((e) => e.kind === "tool_call" || e.kind === "tool_result")
      .map((e) => `${e.kind}:${(e.data as { id?: string; name?: string }).id ?? ""}`);
    expect(kinds).toEqual(["tool_call:c1", "tool_result:c1", "tool_call:c2", "tool_result:c2"]);
  });
});

describe("runtime/driver cross-turn model call budget", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-budget-sess-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-budget-ws-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  test("the factory floors remaining at zero and accumulates spend", () => {
    const budget = createModelCallBudget(3);
    expect(budget.remaining()).toBe(3);
    budget.spend(2);
    expect(budget.remaining()).toBe(1);
    budget.spend(5);
    expect(budget.remaining()).toBe(0);
  });

  test("a shared budget drains across turns and stops the next turn honestly", async () => {
    const budget = createModelCallBudget(1);
    const services = (provider: ReturnType<typeof scriptedProvider>): RuntimeServices => ({
      provider,
      registry: createRegistry([]),
      sessionsDir: dir,
      workspaceRoot: ws,
      modelCallBudget: budget,
    });

    // Turn one spends the single pooled call and answers normally.
    const first = await runTurn(services(scriptedProvider([{ content: "done", toolCalls: [] }])), "budget-1", "first");
    expect(first.ok).toBe(true);
    expect(budget.remaining()).toBe(0);

    // Turn two shares the pool and must stop BEFORE calling the model.
    const second = scriptedProvider([{ content: "never reached", toolCalls: [] }]);
    const result = await runTurn(services(second), "budget-2", "second");
    expect(result.ok).toBe(false);
    expect(result.reply).toContain("shared model-call budget");
    expect(second.calls).toHaveLength(0);

    const { readEvents } = await import("../sessions/store");
    const events = await readEvents(dir, "budget-2");
    expect(events.find((e) => e.kind === "error")?.data).toMatchObject({
      message: "cross-turn model call budget exhausted",
    });
  });
});
