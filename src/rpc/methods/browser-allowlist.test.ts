import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../../providers/scripted";
import { createRegistry } from "../../tools/registry";
import type { RuntimeServices } from "../../runtime/services";
import { createTurnHub } from "../turns";
import type { RpcContext } from "../method";
import { method as browserAllowlist } from "./browser-allowlist";
import { method as browserUpdateAllowlist } from "./browser-update-allowlist";

describe("rpc browser allowlist methods", () => {
  let dir: string;
  let applied: ReadonlyArray<readonly string[]>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-browser-allowlist-rpc-"));
    applied = [];
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function ctx(configured: readonly string[] = ["example.com"]): RpcContext {
    const services: RuntimeServices = {
      provider: scriptedProvider([]),
      registry: createRegistry([]),
      sessionsDir: join(dir, "sessions"),
      workspaceRoot: dir,
      browserAllowlistPath: join(dir, "browser-allowlist.json"),
      browserDefaultAllowlist: configured,
      setBrowserAllowlist: (hosts) => {
        applied = [...applied, [...hosts]];
      },
    };
    return { services, turns: createTurnHub() };
  }

  test("lists configured, user-managed, and effective hosts", async () => {
    const context = ctx(["example.com"]);
    await browserUpdateAllowlist.invoke({ add: ["https://Docs.Example.com/a"] }, context);

    expect(await browserAllowlist.invoke({}, context)).toEqual({
      allowlist: {
        configured: ["example.com"],
        user: ["docs.example.com"],
        effective: ["docs.example.com", "example.com"],
      },
    });
  });

  test("adds/removes only user-managed hosts and applies the effective list live", async () => {
    const context = ctx(["example.com"]);
    const added = await browserUpdateAllowlist.invoke(
      { add: ["Docs.Example.com", "example.com", "https://Docs.Example.com/path"] },
      context,
    );
    expect(added).toEqual({
      allowlist: {
        configured: ["example.com"],
        user: ["docs.example.com", "example.com"],
        effective: ["docs.example.com", "example.com"],
      },
    });
    expect(applied.at(-1)).toEqual(["docs.example.com", "example.com"]);

    const removed = await browserUpdateAllowlist.invoke({ remove: ["example.com", "docs.example.com"] }, context);
    expect(removed).toEqual({
      allowlist: {
        configured: ["example.com"],
        user: [],
        effective: ["example.com"],
      },
    });
    expect(applied.at(-1)).toEqual(["example.com"]);
  });

  test("rejects invalid or internal hosts", async () => {
    await expect(browserUpdateAllowlist.invoke({ add: ["http://127.0.0.1:7777"] }, ctx())).rejects.toThrow(
      "invalid browser host",
    );
    await expect(browserUpdateAllowlist.invoke({ add: ["file:///tmp/secret"] }, ctx())).rejects.toThrow(
      "invalid browser host",
    );
  });
});
