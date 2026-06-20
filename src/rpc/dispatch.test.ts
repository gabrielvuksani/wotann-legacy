import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch, methodNames } from "./dispatch";
import type { RpcContext } from "./method";
import { createTurnHub } from "./turns";
import { scriptedProvider } from "../providers/scripted";
import type { ModelProvider } from "../providers/types";
import { defaultRegistry } from "../tools/index";

describe("rpc/dispatch (generated router)", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-rpcws-"));
    await writeFile(join(ws, "notes.md"), "buy milk", "utf8");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function ctx(provider: ModelProvider): RpcContext {
    return {
      services: { provider, registry: defaultRegistry(), rpcMethodNames: methodNames(), sessionsDir: dir, workspaceRoot: ws },
      turns: createTurnHub(),
    };
  }

  // chat.send now streams: it returns {turnId, accepted} immediately, and the turn runs in the
  // background, publishing its progress and a final `done` event (the TurnResult) to the hub.
  async function sendAndAwaitDone(
    c: RpcContext,
    sessionId: string,
    text: string,
  ): Promise<{ ok?: boolean; reply?: string }> {
    const done = new Promise<{ ok?: boolean; reply?: string }>((resolve, reject) => {
      c.turns.subscribe(sessionId, {
        send: (event, data) => {
          if (event === "done") resolve(data as { ok?: boolean; reply?: string });
          if (event === "error") reject(new Error((data as { message?: string }).message ?? "turn error"));
        },
        close: () => {},
      });
    });
    const res = await dispatch({ id: "x", method: "chat.send", params: { sessionId, text } }, c);
    expect(res.ok).toBe(true);
    return done;
  }

  test("the generated router exposes every method", () => {
    expect(methodNames()).toEqual([
      "activity.recent",
      "approvals.pending",
      "artifacts.delete",
      "artifacts.get",
      "artifacts.list",
      "artifacts.upsert",
      "auth.installCli",
      "auth.login",
      "auth.providers",
      "auth.removeProvider",
      "auth.setActive",
      "auth.status",
      "auth.useApiKey",
      "auth.usePlan",
      "autonomy.briefing",
      "autonomy.settings",
      "autonomy.updateSettings",
      "bridge.restart",
      "bridge.status",
      "browser.allowlist",
      "browser.history",
      "browser.updateAllowlist",
      "chat.answer",
      "chat.approve",
      "chat.cancel",
      "chat.edit",
      "chat.send",
      "credentials.add",
      "credentials.list",
      "credentials.remove",
      "cu.automationPermission",
      "cu.permission",
      "cu.screenPermission",
      "desktop.peek",
      "goals.create",
      "goals.delete",
      "goals.list",
      "goals.reviewRun",
      "goals.run",
      "goals.runs",
      "goals.triggerEvent",
      "goals.update",
      "health",
      "imports.preview",
      "imports.previewDirectory",
      "imports.run",
      "imports.runDirectory",
      "imports.runText",
      "improvements.latest",
      "journal.latest",
      "mcp.server",
      "mcp.server.install",
      "mcp.server.probe",
      "mcp.servers",
      "memory.activity",
      "memory.approveSuggestion",
      "memory.create",
      "memory.dismissSuggestion",
      "memory.forget",
      "memory.forgetSource",
      "memory.list",
      "memory.overview",
      "memory.privacy",
      "memory.recallSummary",
      "memory.recentRecall",
      "memory.scanRecent",
      "memory.scanSession",
      "memory.search",
      "memory.suggestions",
      "memory.update",
      "memory.updatePrivacy",
      "models.list",
      "persona.revertLatest",
      "power.status",
      "power.update",
      "projects.create",
      "projects.list",
      "projects.reorder",
      "projects.update",
      "providers.awayCredentials",
      "questions.pending",
      "recipes.activate",
      "recipes.create",
      "recipes.delete",
      "recipes.export",
      "recipes.get",
      "recipes.import",
      "recipes.list",
      "recipes.preapprove",
      "recipes.run",
      "recipes.schedule",
      "session.access",
      "session.assign",
      "session.fork",
      "session.history",
      "session.model",
      "sessions.list",
      "tools.list",
    ]);
  });

  test("health returns ok with the host name", async () => {
    const res = await dispatch({ id: 1, method: "health", params: {} }, ctx(scriptedProvider([])));
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toMatchObject({ status: "ok" });
    // The name is the machine's host name, so assert its type rather than a fixed value.
    expect(typeof (res.result as { name: string }).name).toBe("string");
    expect((res.result as { engineProtocol: number }).engineProtocol).toBeGreaterThanOrEqual(2);
    expect((res.result as { rpcMethods: readonly string[] }).rpcMethods).toContain("health");
    expect((res.result as { toolNames: readonly string[] }).toolNames).toContain("files_read");
  });

  test("chat.send returns a turnId immediately (fire-and-forget)", async () => {
    const res = await dispatch(
      { id: "a", method: "chat.send", params: { sessionId: "s1", text: "hi" } },
      ctx(scriptedProvider([{ content: "Hello!", toolCalls: [] }])),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(typeof (res.result as { turnId: string }).turnId).toBe("string");
    expect((res.result as { accepted: boolean }).accepted).toBe(true);
  });

  test("chat.send streams a turn whose reply arrives on the channel as a done event", async () => {
    const c = ctx(scriptedProvider([{ content: "Hello!", toolCalls: [] }]));
    const result = await sendAndAwaitDone(c, "s1b", "hi");
    expect(result.ok).toBe(true);
    expect(result.reply).toBe("Hello!");
  });

  test("chat.send accepts image attachments and feeds them to the provider", async () => {
    const provider = scriptedProvider([{ content: "seen", toolCalls: [] }]);
    const c = ctx(provider);
    const done = new Promise<void>((resolve, reject) => {
      c.turns.subscribe("s-image", {
        send: (event, data) => {
          if (event === "done") resolve();
          if (event === "error") reject(new Error((data as { message?: string }).message ?? "turn error"));
        },
        close: () => {},
      });
    });
    const res = await dispatch(
      {
        id: "img",
        method: "chat.send",
        params: {
          sessionId: "s-image",
          text: "describe",
          images: [{ imageUrl: "data:image/jpeg;base64,abc", detail: "high" }],
        },
      },
      c,
    );
    expect(res.ok).toBe(true);
    await done;
    expect(provider.calls[0]?.messages.at(-1)).toEqual({
      role: "user",
      content: "describe",
      images: [{ imageUrl: "data:image/jpeg;base64,abc", detail: "high" }],
    });
  });

  test("chat.send accepts text file attachments and feeds bounded text to the provider", async () => {
    const provider = scriptedProvider([{ content: "read", toolCalls: [] }]);
    const c = ctx(provider);
    const done = new Promise<void>((resolve, reject) => {
      c.turns.subscribe("s-file", {
        send: (event, data) => {
          if (event === "done") resolve();
          if (event === "error") reject(new Error((data as { message?: string }).message ?? "turn error"));
        },
        close: () => {},
      });
    });
    const res = await dispatch(
      {
        id: "file",
        method: "chat.send",
        params: {
          sessionId: "s-file",
          text: "summarize",
          attachments: [{ name: "notes.txt", mimeType: "text/plain", text: "buy milk" }],
        },
      },
      c,
    );
    expect(res.ok).toBe(true);
    await done;
    expect(provider.calls[0]?.messages.at(-1)).toEqual({
      role: "user",
      content: "summarize",
      attachments: [{ name: "notes.txt", mimeType: "text/plain", text: "buy milk" }],
    });
  });

  test("questions.pending lists parked questions and chat.answer resumes them", async () => {
    const c = ctx(scriptedProvider([]));
    const turn = c.turns.begin("s-question", "t-question");
    const waiting = turn.ask("Which window works?", ["Morning", "Afternoon"]);

    const pending = await dispatch({ id: 1, method: "questions.pending", params: {} }, c);
    expect(pending.ok).toBe(true);
    if (!pending.ok) throw new Error("unreachable");
    expect(pending.result).toEqual({
      questions: [
        {
          sessionId: "s-question",
          turnId: "t-question",
          callId: expect.any(String),
          question: "Which window works?",
          options: ["Morning", "Afternoon"],
        },
      ],
    });

    const callId = (pending.result as { questions: Array<{ callId: string }> }).questions[0]!.callId;
    const answered = await dispatch({ id: 2, method: "chat.answer", params: { callId, answer: "Afternoon" } }, c);
    expect(answered.ok).toBe(true);
    if (!answered.ok) throw new Error("unreachable");
    expect(answered.result).toEqual({ ok: true });
    expect(await waiting).toBe("Afternoon");

    const after = await dispatch({ id: 3, method: "questions.pending", params: {} }, c);
    expect(after.ok).toBe(true);
    if (!after.ok) throw new Error("unreachable");
    expect(after.result).toEqual({ questions: [] });
  });

  test("session.history returns the logged events (after the streamed turn settles)", async () => {
    const c = ctx(scriptedProvider([{ content: "Hello!", toolCalls: [] }]));
    await sendAndAwaitDone(c, "s2", "hi");
    const res = await dispatch({ id: 2, method: "session.history", params: { sessionId: "s2" } }, c);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const events = (res.result as { events: { kind: string }[] }).events;
    expect(events.map((e) => e.kind)).toContain("assistant_message");
  });

  test("a second chat.send for a busy session is QUEUED and runs after the first, in order", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const gated: ModelProvider = {
      id: "scripted",
      async complete() {
        calls += 1;
        if (calls === 1) await gate; // park ONLY the first turn, so the second has to queue
        return { content: `done-${calls}`, toolCalls: [] };
      },
    };
    const c = ctx(gated);
    const doneIds: string[] = [];
    const bothDone = new Promise<void>((resolve) => {
      c.turns.subscribe("busy", {
        send: (event, data) => {
          if (event === "done") {
            doneIds.push((data as { turnId?: string }).turnId ?? "");
            if (doneIds.length === 2) resolve();
          }
        },
        close: () => {},
      });
    });

    const first = await dispatch({ id: 1, method: "chat.send", params: { sessionId: "busy", text: "one" } }, c);
    const second = await dispatch({ id: 2, method: "chat.send", params: { sessionId: "busy", text: "two" } }, c);
    if (!first.ok || !second.ok) throw new Error("unreachable");
    expect((first.result as { queued?: boolean }).queued).toBe(false);
    expect((second.result as { queued?: boolean }).queued).toBe(true);
    const firstId = (first.result as { turnId: string }).turnId;
    const secondId = (second.result as { turnId: string }).turnId;

    release(); // first turn finishes -> the queued one runs next
    await bothDone;
    expect(doneIds).toEqual([firstId, secondId]); // both ran, first then second
  });

  test("an unknown method becomes a method_not_found failure", async () => {
    const res = await dispatch({ id: 1, method: "nope", params: {} }, ctx(scriptedProvider([])));
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("method_not_found");
  });

  test("invalid params become an invalid_params failure", async () => {
    const res = await dispatch(
      { id: 1, method: "chat.send", params: { sessionId: "s" } },
      ctx(scriptedProvider([])),
    );
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });

  test("chat.send rejects non-https image URLs", async () => {
    const res = await dispatch(
      {
        id: 1,
        method: "chat.send",
        params: { sessionId: "s", text: "x", images: [{ imageUrl: "http://example.test/image.png" }] },
      },
      ctx(scriptedProvider([])),
    );
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });

  test("chat.send rejects oversized text file attachments", async () => {
    const res = await dispatch(
      {
        id: 1,
        method: "chat.send",
        params: { sessionId: "s", text: "x", attachments: [{ name: "huge.txt", text: "x".repeat(40_001) }] },
      },
      ctx(scriptedProvider([])),
    );
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });
});
