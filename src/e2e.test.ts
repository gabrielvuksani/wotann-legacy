import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildServices, loadConfig } from "./index";
import { dispatch } from "./rpc/dispatch";
import { createTurnHub } from "./rpc/turns";
import { scriptedProvider } from "./providers/scripted";
import { readEvents } from "./sessions/store";

describe("end-to-end composition", () => {
  let ws: string;

  beforeEach(async () => {
    ws = await mkdtemp(join(tmpdir(), "agentic-e2e-"));
    await writeFile(join(ws, "notes.md"), "buy milk and eggs", "utf8");
  });

  afterEach(async () => {
    await rm(ws, { recursive: true, force: true });
  });

  test("buildServices wires a working agent that finds & summarizes via the RPC layer", async () => {
    const config = loadConfig(
      { AGENT_WORKSPACE: ws, AGENT_HOME: join(ws, ".agent"), AGENT_CODEX_AUTH: "/nonexistent/codex.json" },
      ws,
    );
    const provider = scriptedProvider([
      { content: "", toolCalls: [{ id: "c1", name: "files_search", arguments: { query: "notes" } }] },
      { content: "", toolCalls: [{ id: "c2", name: "files_read", arguments: { path: "notes.md" } }] },
      { content: "Your notes: buy milk and eggs.", toolCalls: [] },
    ]);

    const services = buildServices({ config, providerOverride: provider });
    const turns = createTurnHub();
    const done = new Promise<{ reply?: string }>((resolve) => {
      turns.subscribe("e2e", {
        send: (event, data) => {
          if (event === "done") resolve(data as { reply?: string });
        },
        close: () => {},
      });
    });
    const res = await dispatch(
      { id: 1, method: "chat.send", params: { sessionId: "e2e", text: "summarize my notes" } },
      { services, turns },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect((res.result as { accepted: boolean }).accepted).toBe(true);

    // The reply now arrives on the channel (the turn ran in the background) - awaiting it also
    // guarantees the turn has settled before we read its event log below.
    expect((await done).reply).toBe("Your notes: buy milk and eggs.");

    const events = await readEvents(config.sessionsDir, "e2e");
    const readBack = events.some(
      (e) => e.kind === "tool_result" && (e.data as { content?: string }).content === "buy milk and eggs",
    );
    expect(readBack).toBe(true);
  });

  test("a chat filed under a project gets the project's instructions in its system prompt (real wiring)", async () => {
    const config = loadConfig(
      { AGENT_WORKSPACE: ws, AGENT_HOME: join(ws, ".agent"), AGENT_CODEX_AUTH: "/nonexistent/codex.json", AGENT_MEMORY: "off" },
      ws,
    );
    const provider = scriptedProvider([{ content: "On it.", toolCalls: [] }]);
    const services = buildServices({ config, providerOverride: provider });
    const turns = createTurnHub();
    const ctx = { services, turns };

    // Create a project with standing instructions, then file a session under it - both over the RPC layer.
    const created = await dispatch(
      { id: 1, method: "projects.create", params: { name: "Lisbon trip", instructions: "Prefer quiet neighborhoods near the river." } },
      ctx,
    );
    if (!created.ok) throw new Error("create failed");
    const projectId = (created.result as { project: { id: string } }).project.id;
    await dispatch({ id: 2, method: "session.assign", params: { sessionId: "trip", projectId } }, ctx);

    const done = new Promise<void>((resolve) => {
      turns.subscribe("trip", { send: (event) => { if (event === "done") resolve(); }, close: () => {} });
    });
    await dispatch({ id: 3, method: "chat.send", params: { sessionId: "trip", text: "find me a hotel" } }, ctx);
    await done;

    // The real index.ts resolver read the store, rendered the instructions, and the driver composed
    // them into the turn's system prompt - the whole production seam, not an injected stub.
    const system = provider.calls[0]?.messages.find((m) => m.role === "system")?.content ?? "";
    expect(system).toContain("Lisbon trip");
    expect(system).toContain("Prefer quiet neighborhoods near the river.");
  });

  test("loadConfig falls back to an API key, then null, when no Codex login is present", () => {
    const noCodex = "/nonexistent/codex-auth.json";
    expect(loadConfig({ OPENAI_API_KEY: "sk-x", AGENT_CODEX_AUTH: noCodex }, "/tmp").provider).toMatchObject(
      { kind: "openai-compatible" },
    );
    expect(loadConfig({ AGENT_CODEX_AUTH: noCodex }, "/tmp").provider).toBeNull();
  });
});
