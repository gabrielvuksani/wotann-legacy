import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import { scriptedProvider } from "../providers/scripted";
import type { ModelProvider } from "../providers/types";
import { defaultRegistry } from "../tools/index";
import { readEvents } from "../sessions/store";

describe("runtime/driver attachments", () => {
  let sessionsDir: string;
  let workspaceRoot: string;

  beforeEach(async () => {
    sessionsDir = await mkdtemp(join(tmpdir(), "agentic-sess-"));
    workspaceRoot = await mkdtemp(join(tmpdir(), "agentic-ws-"));
  });

  afterEach(async () => {
    await rm(sessionsDir, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  });

  function services(provider: ModelProvider): RuntimeServices {
    return { provider, registry: defaultRegistry(), sessionsDir, workspaceRoot };
  }

  test("passes current-turn text file attachments to the model without storing their contents in the session log", async () => {
    const provider = scriptedProvider([{ content: "I read it.", toolCalls: [] }]);
    const attachment = { name: "private-notes.txt", mimeType: "text/plain", text: "launch plan secret body" };
    const result = await runTurn(services(provider), "turnFile", "Summarize this file.", undefined, [], [attachment]);

    expect(result.ok).toBe(true);
    expect(provider.calls[0]?.messages.at(-1)).toEqual({
      role: "user",
      content: "Summarize this file.",
      attachments: [attachment],
    });
    const events = await readEvents(sessionsDir, "turnFile");
    expect(events[0]?.data).toEqual({
      text: "Summarize this file.",
      attachmentCount: 1,
      attachments: [{ name: "private-notes.txt", mimeType: "text/plain", charCount: 23 }],
    });
    expect(JSON.stringify(events)).not.toContain("launch plan secret body");
  });
});
