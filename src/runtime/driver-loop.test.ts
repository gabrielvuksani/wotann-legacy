import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import type { ModelProvider } from "../providers/types";
import { createRegistry, defaultRegistry, defineTool } from "../tools/index";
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

  test("stops when varied arguments keep producing the exact same result (no progress)", async () => {
    // The world never changes no matter what page is asked for - a spin, not a scroll.
    const frozenRead = defineTool({
      name: "frozen_read",
      description: "returns the same content for any page",
      risk: "safe",
      schema: z.object({ page: z.number() }),
      async run() {
        return { ok: true, content: "the same screen, unchanged" };
      },
    });
    let n = 0;
    const provider: ModelProvider = {
      id: "spin",
      async complete() {
        n += 1;
        return { content: "", toolCalls: [{ id: `c${n}`, name: "frozen_read", arguments: { page: n } }] };
      },
    };

    const result = await runTurn(
      { provider, registry: createRegistry([frozenRead]), sessionsDir: dir, workspaceRoot: ws },
      "spin",
      "scroll until you find it",
    );
    expect(result.ok).toBe(false);
    expect(result.reply).toContain("same result");
    const events = await readEvents(dir, "spin");
    expect(events.filter((e) => e.kind === "tool_result")).toHaveLength(5);
    expect(events.find((e) => e.kind === "error")?.data).toMatchObject({
      message: "no-progress tool loop detected",
      tool: "frozen_read",
      sameOutcomeRuns: 5,
    });
  });

  test("allows a long scroll whose content changes every step", async () => {
    const pagedRead = defineTool({
      name: "paged_read",
      description: "returns different content per page",
      risk: "safe",
      schema: z.object({ page: z.number() }),
      async run(args) {
        return { ok: true, content: `page ${args.page} content` };
      },
    });
    let n = 0;
    const provider: ModelProvider = {
      id: "scroll",
      async complete() {
        n += 1;
        if (n <= 7) {
          return { content: "", toolCalls: [{ id: `c${n}`, name: "paged_read", arguments: { page: n } }] };
        }
        return { content: "Found it on page 7.", toolCalls: [] };
      },
    };

    const result = await runTurn(
      { provider, registry: createRegistry([pagedRead]), sessionsDir: dir, workspaceRoot: ws },
      "scroll",
      "scroll through the pages",
    );
    expect(result.ok).toBe(true);
    expect(result.reply).toBe("Found it on page 7.");
    const events = await readEvents(dir, "scroll");
    expect(events.filter((e) => e.kind === "tool_call")).toHaveLength(7);
    expect(events.some((e) => e.kind === "error")).toBe(false);
  });
});
