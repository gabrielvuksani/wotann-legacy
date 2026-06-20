import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ModelResponse } from "../core/types";
import type { Json } from "../shared/json";
import { ACCESS_SET } from "../access/level";
import { scriptedProvider } from "../providers/scripted";
import { appendEvent, readEvents } from "../sessions/store";
import { createRegistry } from "../tools/registry";
import { filesWrite } from "../tools/builtins/files-write";
import { browserTools, isAllowed } from "../browser";
import type { BrowserSession } from "../browser";
import type { RuntimeServices } from "./services";
import { runTurn } from "./driver";

function call(id: string, name: string, args: Json = {}): ModelResponse {
  return { content: "", toolCalls: [{ id, name, arguments: args }] };
}

function fakeBrowser(readUrls: string[], grantedHosts: string[]): BrowserSession {
  const allowlist: string[] = [];
  let freeEgress = false;
  return {
    async read(url: string) {
      readUrls.push(url);
      return { url, title: "Runtime Page", state: "page-read", snapshot: '- RootWebArea "Runtime Page"', text: "runtime page" };
    },
    allows(url: string) {
      // Mirrors the real session: under free egress any non-internal host is reachable.
      return isAllowed(url, allowlist, freeEgress);
    },
    allow(host: string) {
      grantedHosts.push(host);
      allowlist.push(host);
    },
    setEgressMode(free: boolean) {
      freeEgress = free;
    },
  } as unknown as BrowserSession;
}

describe("runtime/driver high-stakes human loop", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-sess-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-ws-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  test("full access still asks before credential file writes", async () => {
    await appendEvent(dir, "turnFullCredential", { kind: ACCESS_SET, data: { level: "full" } });
    let consulted = false;
    const provider = scriptedProvider([
      call("c1", "files_write", { path: ".env", content: "TOKEN=secret" }),
      { content: "I stopped before saving that secret.", toolCalls: [] },
    ]);
    const services: RuntimeServices = {
      provider,
      registry: createRegistry([filesWrite]),
      sessionsDir: dir,
      workspaceRoot: ws,
      approve: () => {
        consulted = true;
        return false;
      },
    };

    await runTurn(services, "turnFullCredential", "write the env file");

    expect(consulted).toBe(true);
    let wrote = true;
    try {
      await readFile(join(ws, ".env"), "utf8");
    } catch {
      wrote = false;
    }
    expect(wrote).toBe(false);
    const approval = (await readEvents(dir, "turnFullCredential")).find((e) => e.kind === "approval");
    expect((approval?.data as { decision?: string; humanLoopReason?: string })?.decision).toBe("deny");
    expect((approval?.data as { humanLoopReason?: string })?.humanLoopReason).toBe("credential file operation");
  });

  test("full access frees web navigation: a new public site opens with no consent prompt", async () => {
    await appendEvent(dir, "turnFullSite", { kind: ACCESS_SET, data: { level: "full" } });
    const approvals: string[] = [];
    const readUrls: string[] = [];
    const grantedHosts: string[] = [];
    const provider = scriptedProvider([
      call("c1", "browse_read", { url: "https://example.com/" }),
      { content: "Read the page.", toolCalls: [] },
    ]);
    const services: RuntimeServices = {
      provider,
      registry: createRegistry(browserTools()),
      sessionsDir: dir,
      workspaceRoot: ws,
      browser: fakeBrowser(readUrls, grantedHosts),
      approve: (c) => {
        approvals.push(c.name);
        return false;
      },
    };

    const result = await runTurn(services, "turnFullSite", "read example.com");

    expect(result.ok).toBe(true);
    // The consent gate was never consulted, and no open_website approval was recorded - free egress.
    expect(approvals).toEqual([]);
    expect(readUrls).toEqual(["https://example.com/"]);
    const events = await readEvents(dir, "turnFullSite");
    expect(events.find((e) => e.kind === "approval" && (e.data as { name?: string }).name === "open_website")).toBeUndefined();
    const toolResult = events.find((e) => e.kind === "tool_result" && (e.data as { id?: string }).id === "c1");
    expect((toolResult?.data as { ok?: boolean }).ok).toBe(true);
  });

  test("ask access still prompts before opening a new site, and declining stops the read", async () => {
    await appendEvent(dir, "turnAskSite", { kind: ACCESS_SET, data: { level: "ask" } });
    const approvals: string[] = [];
    const readUrls: string[] = [];
    const grantedHosts: string[] = [];
    const provider = scriptedProvider([
      call("c1", "browse_read", { url: "https://example.com/" }),
      { content: "I stopped before opening that site.", toolCalls: [] },
    ]);
    const services: RuntimeServices = {
      provider,
      registry: createRegistry(browserTools()),
      sessionsDir: dir,
      workspaceRoot: ws,
      browser: fakeBrowser(readUrls, grantedHosts),
      approve: (c) => {
        approvals.push(c.name);
        return false;
      },
    };

    const result = await runTurn(services, "turnAskSite", "read example.com");

    expect(result.ok).toBe(true);
    expect(approvals).toEqual(["open_website"]);
    expect(readUrls).toEqual([]);
    expect(grantedHosts).toEqual([]);
    const events = await readEvents(dir, "turnAskSite");
    const approval = events.find((e) => e.kind === "approval" && (e.data as { name?: string }).name === "open_website");
    expect(approval?.data).toMatchObject({
      name: "open_website",
      arguments: { host: "example.com" },
      risk: "caution",
      decision: "deny",
    });
    const toolResult = events.find((e) => e.kind === "tool_result" && (e.data as { id?: string }).id === "c1");
    expect((toolResult?.data as { ok?: boolean }).ok).toBe(false);
  });
});
