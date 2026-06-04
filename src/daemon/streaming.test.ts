import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startDaemon } from "./server";
import type { RunningDaemon } from "./server";
import { defaultRegistry } from "../tools/index";
import type { ModelProvider } from "../providers/types";

// The whole Step-4 wire, end to end through the real HTTP daemon: a persistent SSE channel,
// fire-and-forget chat.send, consent answered over a SECOND RPC mid-stream, and chat.cancel
// aborting an in-flight turn. The consent round-trip COMPLETING is itself proof the channel is
// live (a buffered response would deadlock: the turn would wait on an approval the client can't see).

const TOKEN = "a".repeat(64);

/** A provider that asks to write a file (a caution action -> consent), then streams an answer. */
function consentProvider(): ModelProvider {
  let i = 0;
  return {
    id: "test",
    async complete(_req, opts) {
      i += 1;
      if (i === 1) {
        return {
          content: "",
          toolCalls: [{ id: "w1", name: "files_write", arguments: { path: "out.md", content: "hello from the agent" } }],
        };
      }
      for (const chunk of ["Done", " writing", " the", " file."]) opts?.onDelta?.(chunk);
      return { content: "Done writing the file.", toolCalls: [] };
    },
  };
}

/** A provider whose model call is slow AND honors the abort signal - so a cancel can interrupt it. */
function slowProvider(): ModelProvider {
  return {
    id: "test",
    async complete(_req, opts) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 500);
        opts?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        });
      });
      return { content: "should not be reached", toolCalls: [] };
    },
  };
}

interface Frame {
  readonly event: string;
  readonly data: Record<string, unknown>;
}

describe("daemon streaming - chat.send over SSE + consent/cancel over RPC", () => {
  let dir: string;
  let ws: string;
  let daemon: RunningDaemon | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-stream-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-streamws-"));
  });

  afterEach(async () => {
    daemon?.stop();
    daemon = undefined;
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  const start = (provider: ModelProvider): RunningDaemon => {
    daemon = startDaemon({
      services: { provider, registry: defaultRegistry(), sessionsDir: dir, workspaceRoot: ws },
      token: TOKEN,
      port: 0,
    });
    return daemon;
  };

  const eventsUrl = (d: RunningDaemon, session: string): string =>
    `${d.url.replace(/\/rpc$/, "")}/events?session=${session}`;

  const rpc = (d: RunningDaemon, method: string, params: Record<string, unknown>): Promise<unknown> =>
    fetch(d.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ method, params }),
    }).then((r) => r.json());

  /** Open the SSE channel and stream frames into `onFrame` until `signal` aborts. */
  async function readChannel(
    url: string,
    onFrame: (f: Frame) => void | Promise<void>,
    signal: AbortSignal,
  ): Promise<void> {
    const res = await fetch(url, { headers: { authorization: `Bearer ${TOKEN}` }, signal });
    const reader = res.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let buf = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let sep: number;
        while ((sep = buf.indexOf("\n\n")) !== -1) {
          const raw = buf.slice(0, sep);
          buf = buf.slice(sep + 2);
          let event = "message";
          let data = "";
          for (const line of raw.split("\n")) {
            if (line.startsWith("event: ")) event = line.slice("event: ".length);
            else if (line.startsWith("data: ")) data = line.slice("data: ".length);
          }
          await onFrame({ event, data: data ? (JSON.parse(data) as Record<string, unknown>) : {} });
        }
      }
    } catch {
      /* the fetch was aborted to stop reading - expected */
    }
  }

  test("streams a turn, gates the caution action on consent over RPC, and writes the file once approved", async () => {
    const d = start(consentProvider());
    const session = "stream-ok";
    const frames: Frame[] = [];
    const stop = new AbortController();
    let approvedCallId = "";
    let ready: () => void = () => {};
    const isReady = new Promise<void>((r) => {
      ready = r;
    });

    const reading = readChannel(
      eventsUrl(d, session),
      async (f) => {
        frames.push(f);
        if (f.event === "ready") ready();
        if (f.event === "approval_request") {
          approvedCallId = String(f.data["callId"]);
          await rpc(d, "chat.approve", { callId: approvedCallId, decision: "approve" });
        }
        if (f.event === "done") stop.abort();
      },
      stop.signal,
    );

    await isReady; // channel is live + subscribed - now safe to send
    const sent = (await rpc(d, "chat.send", { sessionId: session, text: "write the file" })) as {
      result: { turnId: string; accepted: boolean };
    };
    expect(sent.result.accepted).toBe(true);
    expect(typeof sent.result.turnId).toBe("string");

    await reading; // resolves when the done frame aborts the reader

    expect(frames.some((f) => f.event === "event" && f.data["kind"] === "tool_call")).toBe(true);
    expect(approvedCallId).toBe("w1");
    expect(frames.some((f) => f.event === "event" && f.data["kind"] === "tool_result")).toBe(true);
    expect(frames.filter((f) => f.event === "delta").length).toBeGreaterThan(0);
    const done = frames.find((f) => f.event === "done")?.data as { ok?: boolean; reply?: string } | undefined;
    expect(done?.ok).toBe(true);
    expect(done?.reply).toBe("Done writing the file.");

    // the consented action really happened
    expect(await readFile(join(ws, "out.md"), "utf8")).toContain("hello from the agent");
  });

  test("chat.cancel aborts an in-flight turn over RPC (the kill switch, remoted)", async () => {
    const d = start(slowProvider());
    const session = "stream-cancel";
    const frames: Frame[] = [];
    const stop = new AbortController();
    let ready: () => void = () => {};
    const isReady = new Promise<void>((r) => {
      ready = r;
    });

    const reading = readChannel(
      eventsUrl(d, session),
      async (f) => {
        frames.push(f);
        if (f.event === "ready") ready();
        if (f.event === "done") stop.abort();
      },
      stop.signal,
    );

    await isReady;
    await rpc(d, "chat.send", { sessionId: session, text: "do something slow" });
    await rpc(d, "chat.cancel", { sessionId: session }); // cancel during the 500ms model call
    await reading;

    const done = frames.find((f) => f.event === "done")?.data as { ok?: boolean; stopped?: boolean } | undefined;
    expect(done?.ok).toBe(false);
    expect(done?.stopped).toBe(true);
  });

  test("the event channel requires a token (401) and a session (400)", async () => {
    const d = start(consentProvider());
    const base = d.url.replace(/\/rpc$/, "");
    const noToken = await fetch(`${base}/events?session=x`);
    expect(noToken.status).toBe(401);
    const noSession = await fetch(`${base}/events`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(noSession.status).toBe(400);
  });
});
