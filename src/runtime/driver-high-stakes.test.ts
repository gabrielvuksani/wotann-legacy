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
import type { RuntimeServices } from "./services";
import { runTurn } from "./driver";

function call(id: string, name: string, args: Json = {}): ModelResponse {
  return { content: "", toolCalls: [{ id, name, arguments: args }] };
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
});
