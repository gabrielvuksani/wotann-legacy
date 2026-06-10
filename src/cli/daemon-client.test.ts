import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseSse, createDaemonClient } from "./daemon-client";
import type { SseFrame } from "./daemon-client";
import { sseFrame } from "../daemon/sse";
import { startDaemon } from "../daemon/server";
import type { RunningDaemon } from "../daemon/server";
import { scriptedProvider } from "../providers/scripted";
import { defaultRegistry } from "../tools/index";

describe("cli/daemon-client parseSse (inverse of sseFrame)", () => {
  test("decodes complete frames and keeps a partial as rest", () => {
    const buf = sseFrame("ready", { session: "s" }) + sseFrame("delta", { text: "hi" }) + "event: done\ndata: {";
    const { frames, rest } = parseSse(buf);
    expect(frames).toEqual([
      { event: "ready", data: { session: "s" } },
      { event: "delta", data: { text: "hi" } },
    ]);
    expect(rest).toBe("event: done\ndata: {");
  });

  test("round-trips a structured payload", () => {
    const { frames } = parseSse(sseFrame("event", { kind: "tool_result", data: { ok: true } }));
    expect(frames[0]).toEqual({ event: "event", data: { kind: "tool_result", data: { ok: true } } });
  });

  test("reassembles a frame split across two chunks", () => {
    const whole = sseFrame("delta", { text: "hello world" });
    const first = parseSse(whole.slice(0, 10));
    expect(first.frames).toHaveLength(0);
    const second = parseSse(first.rest + whole.slice(10));
    expect(second.frames).toEqual([{ event: "delta", data: { text: "hello world" } }]);
  });

  test("an empty buffer yields nothing", () => {
    expect(parseSse("")).toEqual({ frames: [], rest: "" });
  });

  test("a keep-alive comment yields no phantom frame", () => {
    expect(parseSse(": keep-alive\n\n")).toEqual({ frames: [], rest: "" });
    const mixed = parseSse(": keep-alive\n\n" + sseFrame("delta", { text: "hi" }) + ": keep-alive\n\n");
    expect(mixed.frames).toEqual([{ event: "delta", data: { text: "hi" } }]);
    expect(mixed.rest).toBe("");
  });
});

describe("cli/daemon-client against a real daemon", () => {
  let dir: string;
  let ws: string;
  let daemon: RunningDaemon;
  const token = "c".repeat(64);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-dc-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-dcws-"));
    daemon = startDaemon({
      services: {
        provider: scriptedProvider([
          { content: "", toolCalls: [{ id: "w1", name: "files_write", arguments: { path: "a.txt", content: "x" } }] },
          { content: "Done.", toolCalls: [] },
        ]),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: ws,
      },
      token,
      port: 0,
    });
  });

  afterEach(async () => {
    daemon.stop();
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  test("drives a full turn end to end: ready -> send -> approve -> done", async () => {
    const client = createDaemonClient(daemon.url.replace(/\/rpc$/, ""), token);
    const session = "rc";
    const seen: string[] = [];
    const stop = new AbortController();
    let reply = "";
    let approvedName = "";

    await client.watch(
      session,
      async (f: SseFrame) => {
        seen.push(f.event);
        if (f.event === "ready") await client.send(session, "go");
        if (f.event === "approval_request") {
          approvedName = String((f.data as { name?: string }).name);
          await client.approve(String((f.data as { callId?: string }).callId), true);
        }
        if (f.event === "done") {
          reply = String((f.data as { reply?: string }).reply);
          stop.abort();
        }
      },
      stop.signal,
    );

    expect(seen).toContain("approval_request");
    expect(approvedName).toBe("files_write");
    expect(reply).toBe("Done.");
  });

  test("answers a mid-turn question instead of wedging until the timeout", async () => {
    daemon.stop();
    daemon = startDaemon({
      services: {
        provider: scriptedProvider([
          { content: "", toolCalls: [{ id: "q1", name: "ask_question", arguments: { question: "Which city?", options: ["Porto", "Lisbon"] } }] },
          { content: "Booked.", toolCalls: [] },
        ]),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: ws,
      },
      token,
      port: 0,
    });

    const client = createDaemonClient(daemon.url.replace(/\/rpc$/, ""), token);
    const session = "rq";
    const stop = new AbortController();
    let asked = "";
    let reply = "";

    await client.watch(
      session,
      async (f: SseFrame) => {
        if (f.event === "ready") await client.send(session, "book it");
        if (f.event === "question_request") {
          const d = f.data as { callId?: string; question?: string; options?: string[] };
          asked = d.question ?? "";
          await client.answer(d.callId ?? "", d.options?.[0] ?? "Porto");
        }
        if (f.event === "done") {
          reply = String((f.data as { reply?: string }).reply);
          stop.abort();
        }
      },
      stop.signal,
    );

    expect(asked).toBe("Which city?");
    expect(reply).toBe("Booked.");
  });
});
