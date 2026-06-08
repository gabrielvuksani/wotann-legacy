import { test, expect } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runTurn } from "./driver";
import { scriptedProvider } from "../providers/scripted";
import { defaultRegistry } from "../tools/index";
import { openMemoryStore } from "../memory/store";

test("runtime/driver queues proactive memory suggestions in review-first mode", async () => {
  const sessionsDir = await mkdtemp(join(tmpdir(), "agentic-sess-"));
  const workspaceRoot = await mkdtemp(join(tmpdir(), "agentic-ws-"));
  const memory = openMemoryStore(join(sessionsDir, "memory.db"));
  try {
    await writeFile(join(workspaceRoot, "notes.md"), "", "utf8");
    const kinds: string[] = [];
    await runTurn({
      provider: scriptedProvider([{ content: "Noted.", toolCalls: [] }]),
      registry: defaultRegistry(),
      sessionsDir,
      workspaceRoot,
      memory,
      memoryPrivacy: () => ({ storage: "local_plaintext", sync: "off", learning: "review", retentionDays: null, captureKinds: ["profile", "preference", "fact", "episode"] }),
      extractMemory: async () => [{ kind: "preference", text: "You prefer aisle seats on evening flights" }],
      onEvent: (kind) => kinds.push(kind),
    }, "turnProactiveMemoryReview", "For late flights, I prefer aisle seats.");

    expect(memory.search("aisle seats")).toEqual([]);
    expect(memory.suggestions().map((m) => m.text)).toEqual(["You prefer aisle seats on evening flights"]);
    expect(kinds).toContain("memory_suggested");
    expect(kinds).not.toContain("memory_captured");
  } finally {
    memory.close();
    await rm(sessionsDir, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});
