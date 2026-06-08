import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import type { ModelProvider } from "../providers/types";
import { defaultRegistry } from "../tools/index";
import { readEvents } from "../sessions/store";

describe("runtime/driver loop detection", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-loop-sess-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-loop-ws-"));
    await writeFile(join(ws, "notes.md"), "hello", "utf8");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ModelProvider): RuntimeServices {
    return {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: ws,
    };
  }

  test("stops before running a fourth identical tool call", async () => {
    let n = 0;
    const provider: ModelProvider = {
      id: "repeat-tool",
      async complete() {
        n += 1;
        return { content: "", toolCalls: [{ id: `c${n}`, name: "files_search", arguments: { query: "missing" } }] };
      },
    };

    const result = await runTurn(services(provider), "repeat", "keep searching forever");
    expect(result.ok).toBe(false);
    expect(result.reply).toContain("repeat files_search");
    const events = await readEvents(dir, "repeat");
    expect(events.filter((e) => e.kind === "tool_call")).toHaveLength(3);
    expect(events.find((e) => e.kind === "error")?.data).toMatchObject({
      message: "repeated tool call loop detected",
      tool: "files_search",
      repeats: 4,
      maxRepeatedToolCalls: 3,
    });
  });

  test("allows repeated tool names when the arguments change", async () => {
    let n = 0;
    const provider: ModelProvider = {
      id: "varied-tool",
      async complete() {
        n += 1;
        if (n <= 4) {
          return { content: "", toolCalls: [{ id: `c${n}`, name: "files_search", arguments: { query: `q${n}` } }] };
        }
        return { content: "I checked several searches.", toolCalls: [] };
      },
    };

    const result = await runTurn(services(provider), "varied", "try a few searches");
    expect(result.ok).toBe(true);
    expect(result.reply).toBe("I checked several searches.");
    const events = await readEvents(dir, "varied");
    expect(events.filter((e) => e.kind === "tool_call")).toHaveLength(4);
    expect(events.some((e) => e.kind === "error")).toBe(false);
  });
});
