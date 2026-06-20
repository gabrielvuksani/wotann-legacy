import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { createCredentialStore } from "../../secrets/credential-store";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

const SECRET = "RPC-SECRET-NEVER-ECHOED";

describe("rpc credentials.add / list / remove", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-cred-rpc-"));
    path = join(dir, "credentials.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function ctx(withStore = true): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: join(dir, "sessions"),
        workspaceRoot: dir,
        ...(withStore ? { credentialStore: createCredentialStore(path) } : {}),
      },
      turns: createTurnHub(),
    };
  }

  test("add returns a REDACTED credential and NEVER echoes the secret", async () => {
    const res = await dispatch(
      { id: 1, method: "credentials.add", params: { domain: "github.com", username: "octocat", secret: SECRET } },
      ctx(),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const result = res.result as { credential: { id: string; domain: string; username: string } };
    expect(result.credential).toMatchObject({ domain: "github.com", username: "octocat" });
    expect(JSON.stringify(res)).not.toContain(SECRET);
  });

  test("list is REDACTED (id/domain/username only) and never carries the secret", async () => {
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: SECRET });
    const res = await dispatch({ id: 2, method: "credentials.list", params: {} }, ctx());
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const result = res.result as { credentials: { id: string; domain: string; username: string }[] };
    expect(result.credentials).toHaveLength(1);
    expect(result.credentials[0]).toMatchObject({ domain: "github.com", username: "octocat" });
    expect(Object.keys(result.credentials[0]!).sort()).toEqual(["domain", "id", "username"]);
    expect(JSON.stringify(res)).not.toContain(SECRET);
  });

  test("remove deletes by id", async () => {
    const store = createCredentialStore(path);
    const added = await store.add({ domain: "github.com", username: "octocat", secret: SECRET });
    if (!added.ok) throw new Error("unreachable");
    const res = await dispatch({ id: 3, method: "credentials.remove", params: { id: added.credential.id } }, ctx());
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toEqual({ removed: true });
    expect(await store.list()).toEqual([]);
  });

  test("add rejects an invalid domain with an error response (not a crash, no secret echoed)", async () => {
    const res = await dispatch(
      { id: 4, method: "credentials.add", params: { domain: "/not a host", username: "u", secret: SECRET } },
      ctx(),
    );
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res)).not.toContain(SECRET);
  });

  test("an unwired daemon lists an honestly empty vault", async () => {
    const res = await dispatch({ id: 5, method: "credentials.list", params: {} }, ctx(false));
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toEqual({ credentials: [] });
  });

  test("the add path never writes the secret to a console surface", async () => {
    const captured: string[] = [];
    const sinks = ["log", "error", "warn", "info", "debug"] as const;
    const originals = sinks.map((k) => [k, console[k]] as const);
    for (const k of sinks) console[k] = ((...a: unknown[]) => captured.push(a.map(String).join(" "))) as typeof console.log;
    try {
      await dispatch(
        { id: 6, method: "credentials.add", params: { domain: "github.com", username: "octocat", secret: SECRET } },
        ctx(),
      );
    } finally {
      for (const [k, fn] of originals) console[k] = fn as typeof console.log;
    }
    expect(captured.join("\n")).not.toContain(SECRET);
  });
});
