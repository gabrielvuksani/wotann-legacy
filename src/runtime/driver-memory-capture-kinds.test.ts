import { test, expect } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runTurn } from "./driver";
import { openMemoryStore } from "../memory/store";
import { scriptedProvider } from "../providers/scripted";
import { defaultRegistry } from "../tools";

test("runtime/driver filters disabled automatic memory kinds before saving", async () => {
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
      memoryPrivacy: () => ({
        storage: "local_plaintext",
        sync: "off",
        learning: "on",
        retentionDays: null,
        captureKinds: ["profile"],
      }),
      extractMemory: async () => [
        { kind: "profile", text: "Your name is Gabriel" },
        { kind: "fact", text: "Your renewal is due Friday" },
      ],
      onEvent: (kind) => kinds.push(kind),
    }, "turnCaptureKinds", "My name is Gabriel and the renewal is due Friday.");

    expect(memory.search("Gabriel").map((m) => m.text)).toEqual(["Your name is Gabriel"]);
    expect(memory.search("renewal")).toEqual([]);
    expect(kinds.filter((kind) => kind === "memory_captured")).toHaveLength(1);
  } finally {
    memory.close();
    await rm(sessionsDir, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});
