import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools";
import { dispatch, methodNames } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc/imports", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-imports-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        rpcMethodNames: methodNames(),
        sessionsDir: join(dir, "sessions"),
        workspaceRoot: dir,
      },
      turns: createTurnHub(),
    };
  }

  test("previews and imports a local JSONL conversation", async () => {
    const path = join(dir, "conversation.jsonl");
    await writeFile(path, [
      JSON.stringify({ role: "user", content: "Move recipes next to memory", createdAt: "2026-06-04T09:00:00.000Z" }),
      JSON.stringify({ role: "assistant", content: "I'll update the iOS IA.", createdAt: "2026-06-04T09:00:02.000Z" }),
      "",
    ].join("\n"), "utf8");

    const preview = await dispatch({ id: "p", method: "imports.preview", params: { path } }, ctx());
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error("unreachable");
    expect(preview.result).toMatchObject({
      source: "generic",
      messageCount: 2,
      firstUserText: "Move recipes next to memory",
    });

    const run = await dispatch({ id: "r", method: "imports.run", params: { path } }, ctx());
    expect(run.ok).toBe(true);
    if (!run.ok) throw new Error("unreachable");
    expect(run.result).toMatchObject({ imported: true, skippedReason: null });

    const list = await dispatch({ id: "s", method: "sessions.list", params: {} }, ctx());
    expect(list.ok).toBe(true);
    if (!list.ok) throw new Error("unreachable");
    const sessions = (list.result as { sessions: Array<{ title: string; messageCount: number }> }).sessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ title: "Move recipes next", messageCount: 1 });
  });

  test("rejects relative and non-jsonl paths", async () => {
    const relative = await dispatch({ id: "p", method: "imports.preview", params: { path: "conversation.jsonl" } }, ctx());
    expect(relative.ok).toBe(false);
    if (relative.ok) throw new Error("unreachable");
    expect(relative.error.code).toBe("invalid_params");
    expect(relative.error.message).toContain("absolute");

    const nonJsonl = await dispatch({ id: "p2", method: "imports.preview", params: { path: join(dir, "conversation.txt") } }, ctx());
    expect(nonJsonl.ok).toBe(false);
    if (nonJsonl.ok) throw new Error("unreachable");
    expect(nonJsonl.error.code).toBe("invalid_params");
    expect(nonJsonl.error.message).toContain(".jsonl");
  });

  test("imports bounded JSONL text from a paired phone and appends only new lines", async () => {
    const firstText = [
      JSON.stringify({ sessionId: "away-phone-1", role: "user", content: "I am away from my Mac", createdAt: "2026-06-12T09:00:00.000Z" }),
      JSON.stringify({ sessionId: "away-phone-1", role: "assistant", content: "I can still help from your phone.", createdAt: "2026-06-12T09:00:03.000Z" }),
      "",
    ].join("\n");

    const first = await dispatch({ id: "it1", method: "imports.runText", params: { text: firstText, source: "generic", path: "iPhone Away Mode" } }, ctx());
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("unreachable");
    expect(first.result).toMatchObject({ imported: true, messageCount: 2, firstUserText: "I am away from my Mac" });

    const grownText = [
      firstText.trimEnd(),
      JSON.stringify({ sessionId: "away-phone-1", role: "user", content: "Add this transcript to my Mac", createdAt: "2026-06-12T09:01:00.000Z" }),
      "",
    ].join("\n");
    const second = await dispatch({ id: "it2", method: "imports.runText", params: { text: grownText, source: "generic", path: "iPhone Away Mode" } }, ctx());
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error("unreachable");
    expect(second.result).toMatchObject({ imported: true, messageCount: 3, skippedReason: null });

    const third = await dispatch({ id: "it3", method: "imports.runText", params: { text: grownText, source: "generic", path: "iPhone Away Mode" } }, ctx());
    expect(third.ok).toBe(true);
    if (!third.ok) throw new Error("unreachable");
    expect(third.result).toMatchObject({ imported: false, skippedReason: "already_imported" });
  });

  test("previews and imports a local directory of JSONL conversations", async () => {
    const sourceDir = join(dir, "exports");
    await mkdir(sourceDir);
    await writeFile(join(sourceDir, "one.jsonl"), [
      JSON.stringify({ role: "user", content: "Import my old browser runs", createdAt: "2026-06-04T09:00:00.000Z" }),
      JSON.stringify({ role: "assistant", content: "Imported.", createdAt: "2026-06-04T09:00:02.000Z" }),
      "",
    ].join("\n"), "utf8");
    await writeFile(join(sourceDir, "two.jsonl"), [
      JSON.stringify({ role: "user", content: "Import computer-use runs", createdAt: "2026-06-04T10:00:00.000Z" }),
      JSON.stringify({ role: "assistant", content: "Done.", createdAt: "2026-06-04T10:00:02.000Z" }),
      "",
    ].join("\n"), "utf8");

    const preview = await dispatch({ id: "pd", method: "imports.previewDirectory", params: { path: sourceDir } }, ctx());
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error("unreachable");
    expect(preview.result).toMatchObject({
      fileCount: 2,
      importableCount: 2,
      messageCount: 4,
    });

    const run = await dispatch({ id: "rd", method: "imports.runDirectory", params: { path: sourceDir } }, ctx());
    expect(run.ok).toBe(true);
    if (!run.ok) throw new Error("unreachable");
    expect(run.result).toMatchObject({
      importedCount: 2,
      alreadyImportedCount: 0,
    });

    const runAgain = await dispatch({ id: "rda", method: "imports.runDirectory", params: { path: sourceDir } }, ctx());
    expect(runAgain.ok).toBe(true);
    if (!runAgain.ok) throw new Error("unreachable");
    expect(runAgain.result).toMatchObject({
      importedCount: 0,
      alreadyImportedCount: 2,
    });
  });

  test("rejects relative import directories", async () => {
    const result = await dispatch({ id: "p", method: "imports.previewDirectory", params: { path: "exports" } }, ctx());
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error.code).toBe("invalid_params");
    expect(result.error.message).toContain("absolute");
  });
});
