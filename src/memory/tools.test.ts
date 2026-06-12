import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { rememberTool, recallTool, forgetTool, memoryTools } from "./tools";
import { openMemoryStore } from "./store";
import type { MemoryStore } from "./types";

describe("memory/tools", () => {
  let dir: string;
  let memory: MemoryStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-memtool-"));
    memory = openMemoryStore(join(dir, "m.db"));
  });

  afterEach(async () => {
    memory.close();
    await rm(dir, { recursive: true, force: true });
  });

  test("the memory tools are all safe (touching the user's own memory needs no confirmation)", () => {
    expect(rememberTool.risk).toBe("safe");
    expect(recallTool.risk).toBe("safe");
    expect(forgetTool.risk).toBe("safe");
    expect(memoryTools().map((t) => t.name)).toEqual(["remember", "recall", "forget"]);
  });

  test("forget removes a matching memory and reports exactly what it forgot", async () => {
    await rememberTool.invoke({ text: "You take your coffee black", kind: "preference" }, { root: dir, memory });
    const res = await forgetTool.invoke({ about: "coffee" }, { root: dir, memory });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("coffee black");
    expect(memory.search("coffee").length).toBe(0); // actually gone
  });

  test("forget with no match reports cleanly and deletes nothing", async () => {
    await rememberTool.invoke({ text: "You take your coffee black", kind: "preference" }, { root: dir, memory });
    const res = await forgetTool.invoke({ about: "nonexistent topic zzz" }, { root: dir, memory });
    expect(res.ok).toBe(true);
    expect(res.content.toLowerCase()).toContain("nothing");
    expect(memory.all().length).toBe(1);
  });

  test("forget removes ONLY the single best match, never loosely-related memories", async () => {
    // Reproduces a live bug: forgetting the coffee note also deleted "name is Gabriel"
    // because both share the word "Gabriel".
    await rememberTool.invoke({ text: "Your name is Gabriel", kind: "profile" }, { root: dir, memory });
    await rememberTool.invoke({ text: "Gabriel takes his coffee black", kind: "preference" }, { root: dir, memory });

    const res = await forgetTool.invoke({ about: "Gabriel takes his coffee black" }, { root: dir, memory });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("coffee black"); // the intended one is gone
    expect(memory.all().length).toBe(1); // exactly one removed
    expect(memory.profile().some((r) => r.text.includes("name is Gabriel"))).toBe(true); // the name survives
  });

  test("remember persists a fact that recall can then find", async () => {
    const saved = await rememberTool.invoke({ text: "Your sister's birthday is June 5" }, { root: dir, memory });
    expect(saved.ok).toBe(true);
    const found = await recallTool.invoke({ query: "birthday sister" }, { root: dir, memory });
    expect(found.ok).toBe(true);
    expect(found.content).toContain("June 5");
  });

  test("remember refuses to write when memory learning is off", async () => {
    const saved = await rememberTool.invoke(
      { text: "Your sister's birthday is June 5" },
      { root: dir, memory, memoryPrivacy: { storage: "local_plaintext", sync: "off", learning: "off", retentionDays: null, captureKinds: ["profile", "preference", "fact", "episode"] } },
    );

    expect(saved.ok).toBe(false);
    expect(saved.content).toContain("learning is off");
    expect(memory.all()).toEqual([]);
  });

  test("remember queues a suggestion when memory learning is review-first", async () => {
    const saved = await rememberTool.invoke(
      { text: "Your sister's birthday is June 5", kind: "fact" },
      { root: dir, memory, memoryPrivacy: { storage: "local_plaintext", sync: "off", learning: "review", retentionDays: null, captureKinds: ["profile", "preference", "fact", "episode"] }, sessionId: "chat-review" },
    );

    expect(saved.ok).toBe(true);
    expect(saved.content).toContain("Queued memory for review");
    expect(memory.all()).toEqual([]);
    expect(memory.suggestions()).toMatchObject([
      { kind: "fact", text: "Your sister's birthday is June 5", source: "chat-review" },
    ]);
  });

  test("remember refuses obvious secrets even though the tool is otherwise safe", async () => {
    const saved = await rememberTool.invoke({ text: "Your password is correct-horse-battery-staple" }, { root: dir, memory });

    expect(saved.ok).toBe(false);
    expect(saved.content).toContain("did not save");
    expect(saved.data).toEqual({ reason: "unsafe_memory_secret" });
    expect(memory.all()).toEqual([]);
  });

  test("remember refuses one-off reply instructions so test prompts cannot poison the profile", async () => {
    const saved = await rememberTool.invoke(
      { text: "You prefer the assistant to reply with exactly 'compact'", kind: "preference" },
      { root: dir, memory },
    );

    expect(saved.ok).toBe(false);
    expect(saved.data).toEqual({ reason: "ephemeral_memory_instruction" });
    expect(memory.all()).toEqual([]);
  });

  test("remember honors an explicit kind (profile -> always-loaded)", async () => {
    await rememberTool.invoke({ text: "Your name is Gabriel", kind: "profile" }, { root: dir, memory });
    expect(memory.profile().some((r) => r.text.includes("Gabriel"))).toBe(true);
  });

  test("remember records provenance from the session id", async () => {
    await rememberTool.invoke({ text: "You drive a blue car" }, { root: dir, memory, sessionId: "sess-42" });
    const hit = memory.search("car")[0];
    expect(hit?.source).toBe("sess-42");
  });

  test("recall with no hits reports cleanly (ok, not an error)", async () => {
    const res = await recallTool.invoke({ query: "nonexistent topic xyz" }, { root: dir, memory });
    expect(res.ok).toBe(true);
    expect(res.content.toLowerCase()).toContain("no matching");
  });

  test("invalid arguments are rejected by the schema as a value, not a throw", async () => {
    const res = await rememberTool.invoke({ text: "" }, { root: dir, memory });
    expect(res.ok).toBe(false);
  });

  test("without a memory store wired, the tools fail as a value (never throw)", async () => {
    const res = await rememberTool.invoke({ text: "x" }, { root: dir });
    expect(res.ok).toBe(false);
    expect(res.content.toLowerCase()).toContain("not available");
  });
});
