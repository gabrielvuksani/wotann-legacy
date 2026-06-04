import { test, expect, describe } from "bun:test";

import { CdpClient } from "./cdp";

function fake() {
  const sent: string[] = [];
  const socket = { send: (s: string) => sent.push(s), close: () => {} };
  return { socket, sent, lastId: (): number => JSON.parse(sent[sent.length - 1] ?? "{}").id as number };
}

describe("browser/cdp CdpClient", () => {
  test("send resolves with the result on a matching id", async () => {
    const f = fake();
    const c = new CdpClient(f.socket);
    const p = c.send<{ product: string }>("Browser.getVersion");
    c.receive(JSON.stringify({ id: f.lastId(), result: { product: "Chrome/145" } }));
    expect((await p).product).toBe("Chrome/145");
  });

  test("send rejects on an error reply", async () => {
    const f = fake();
    const c = new CdpClient(f.socket);
    const p = c.send("Bad.method");
    c.receive(JSON.stringify({ id: f.lastId(), error: { message: "no such method" } }));
    await expect(p).rejects.toThrow(/no such method/);
  });

  test("ignores events, unmatched ids, and non-JSON without throwing", () => {
    const f = fake();
    const c = new CdpClient(f.socket);
    expect(() => c.receive(JSON.stringify({ method: "Page.loadEventFired", params: {} }))).not.toThrow();
    expect(() => c.receive(JSON.stringify({ id: 999, result: {} }))).not.toThrow();
    expect(() => c.receive("not json")).not.toThrow();
  });

  test("includes sessionId when targeting a page", () => {
    const f = fake();
    const c = new CdpClient(f.socket);
    void c.send("Page.enable", {}, "sess-1");
    expect(JSON.parse(f.sent[0] ?? "{}").sessionId).toBe("sess-1");
  });

  test("close rejects everything in flight", async () => {
    const f = fake();
    const c = new CdpClient(f.socket);
    const p = c.send("Slow.op");
    c.close();
    await expect(p).rejects.toThrow(/closed/);
  });

  test("waitForEvent resolves true when the event arrives", async () => {
    const f = fake();
    const c = new CdpClient(f.socket);
    const p = c.waitForEvent("Page.loadEventFired", 1000);
    c.receive(JSON.stringify({ method: "Page.loadEventFired", params: {} }));
    expect(await p).toBe(true);
  });

  test("waitForEvent resolves false on timeout (settle, never rejects)", async () => {
    const f = fake();
    const c = new CdpClient(f.socket);
    expect(await c.waitForEvent("Never.fires", 20)).toBe(false);
  });

  test("on() delivers event params to a persistent handler (for Fetch interception)", () => {
    const f = fake();
    const c = new CdpClient(f.socket);
    const seen: Array<{ requestId?: string }> = [];
    c.on("Fetch.requestPaused", (p) => seen.push(p as { requestId?: string }));
    c.receive(JSON.stringify({ method: "Fetch.requestPaused", params: { requestId: "r1", request: { url: "http://x/" } } }));
    c.receive(JSON.stringify({ method: "Other.event", params: {} })); // not subscribed -> ignored
    expect(seen.length).toBe(1);
    expect(seen[0]?.requestId).toBe("r1");
  });

  test("on() passes the event's sessionId (flatten mode) so a handler can reply per-target", () => {
    const f = fake();
    const c = new CdpClient(f.socket);
    let gotSession: string | undefined = "unset";
    c.on("Fetch.requestPaused", (_p, sessionId) => {
      gotSession = sessionId;
    });
    c.receive(JSON.stringify({ method: "Fetch.requestPaused", sessionId: "frame-7", params: {} }));
    expect(gotSession).toBe("frame-7");
  });
});
