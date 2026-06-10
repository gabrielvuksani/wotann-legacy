import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { appendEvent, readEvents } from "../../sessions/store";

describe("rpc session forks and message edits", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-fork-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-rpc-fork-ws-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([{ content: "edited answer", toolCalls: [] }]),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: ws,
      },
      turns: createTurnHub(),
    };
  }

  async function seed(): Promise<void> {
    await appendEvent(dir, "source", { kind: "user_message", data: { text: "first" } });
    await appendEvent(dir, "source", { kind: "assistant_message", data: { text: "first answer" } });
    await appendEvent(dir, "source", { kind: "user_message", data: { text: "second" } });
  }

  test("session.fork copies a conversation branch without rewriting the source", async () => {
    await seed();
    const c = ctx();
    const res = await dispatch(
      { id: 1, method: "session.fork", params: { sourceSessionId: "source", upToSeq: 2, newSessionId: "copy" } },
      c,
    );
    expect(res.ok).toBe(true);
    const copied = await readEvents(dir, "copy");
    expect(copied.map((e) => e.kind)).toEqual(["user_message", "assistant_message", "session_forked"]);
    expect(await readEvents(dir, "source")).toHaveLength(3);
  });

  test("chat.edit creates a new branch and runs the edited user text", async () => {
    await seed();
    const c = ctx();
    const done = new Promise<void>((resolve, reject) => {
      c.turns.subscribe("edited", {
        send: (event, data) => {
          if (event === "done") resolve();
          if (event === "error") reject(new Error((data as { message?: string }).message ?? "turn error"));
        },
        close: () => {},
      });
    });

    const res = await dispatch(
      { id: 1, method: "chat.edit", params: { sourceSessionId: "source", userSeq: 3, text: "second, edited", newSessionId: "edited" } },
      c,
    );
    expect(res.ok).toBe(true);
    await done;

    const source = await readEvents(dir, "source");
    expect(source.map((e) => e.kind)).toEqual(["user_message", "assistant_message", "user_message"]);

    const edited = await readEvents(dir, "edited");
    const userTexts = edited.filter((e) => e.kind === "user_message").map((e) => (e.data as { text: string }).text);
    expect(userTexts).toEqual(["first", "second, edited"]);
    expect(edited.map((e) => e.kind)).toContain("assistant_message");
  });

  test("chat.edit refuses a newSessionId that is mid-turn instead of interleaving histories", async () => {
    await seed();
    const c = ctx();
    c.turns.begin("busy"); // an active turn now owns that session id
    const res = await dispatch(
      { id: 9, method: "chat.edit", params: { sourceSessionId: "source", userSeq: 3, text: "x", newSessionId: "busy" } },
      c,
    );
    expect(res.ok).toBe(false);
  });
});
