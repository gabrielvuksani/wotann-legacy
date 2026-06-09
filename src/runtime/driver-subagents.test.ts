import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import { readEvents } from "../sessions/store";
import type { ModelResponse } from "../core/types";
import type { Json } from "../shared/json";
import type { ModelProvider } from "../providers/types";
import { scriptedProvider } from "../providers/scripted";
import { defaultRegistry } from "../tools";

function call(id: string, name: string, args: Json = {}): ModelResponse {
  return { content: "", toolCalls: [{ id, name, arguments: args }] };
}

describe("runtime/driver ask_subagents", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-subagent-sess-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-subagent-ws-"));
    await writeFile(join(ws, "notes.md"), "ship it", "utf8");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ModelProvider, extra: Partial<RuntimeServices> = {}): RuntimeServices {
    return {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: ws,
      ...extra,
    };
  }

  test("fans out to no-tool read-only model calls and feeds findings back for synthesis", async () => {
    const provider = scriptedProvider([
      call("s1", "ask_subagents", {
        task: "Choose the next product slice.",
        context: "Candidates: onboarding permissions, subagents, visual polish.",
        agents: [
          { name: "Product", focus: "Highest user-visible leverage." },
          { name: "Safety", focus: "Trust boundary and hidden action risks." },
        ],
      }),
      { content: "Findings: onboarding permissions removes first-run friction.\nRecommendation: ship it soon.", toolCalls: [] },
      { content: "Risks: keep subagents no-tool and bounded.\nRecommendation: log their limits.", toolCalls: [] },
      { content: "I would ship onboarding permissions next, with no-tool subagents as planning support.", toolCalls: [] },
    ]);

    const result = await runTurn(services(provider), "turnSubagents", "Which slice should we do next?");

    expect(result.ok).toBe(true);
    expect(result.reply).toContain("onboarding permissions");
    expect(provider.calls).toHaveLength(4);
    expect(provider.calls[1]?.tools).toEqual([]);
    expect(provider.calls[2]?.tools).toEqual([]);
    expect(provider.calls[1]?.messages[0]).toMatchObject({ role: "system" });
    expect(provider.calls[1]?.messages[0]?.content).toContain("read-only Wotann specialist subagent");
    expect(provider.calls[2]?.messages[1]?.content).toContain("Trust boundary");
    const synthesisToolResult = provider.calls[3]?.messages.find((message) => message.role === "tool");
    expect(JSON.stringify(synthesisToolResult)).toContain("Product (ok)");
    expect(JSON.stringify(synthesisToolResult)).toContain("Safety (ok)");

    const events = await readEvents(dir, "turnSubagents");
    expect(events.map((event) => event.kind)).toContain("subagents_started");
    expect(events.map((event) => event.kind)).toContain("subagents_finished");
  });

  test("respects the model-call cap and reserves a synthesis call", async () => {
    const provider = scriptedProvider([
      call("s1", "ask_subagents", {
        task: "Review this plan.",
        agents: [
          { name: "Product", focus: "User value." },
          { name: "Safety", focus: "Trust boundary." },
        ],
      }),
      { content: "I could not run subagents within this turn's model-call cap.", toolCalls: [] },
    ]);

    const result = await runTurn(
      services(provider, { maxModelCalls: 2 }),
      "turnSubagentsCap",
      "Review the plan with specialists.",
    );

    expect(result.ok).toBe(true);
    expect(provider.calls).toHaveLength(2);
    const toolMsg = provider.calls[1]?.messages.find((message) => message.role === "tool");
    expect(JSON.stringify(toolMsg)).toContain("would exceed the model-call cap");
    const events = await readEvents(dir, "turnSubagentsCap");
    expect(events.map((event) => event.kind)).not.toContain("subagents_started");
  });
});
