import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { composeSystemPrompt } from "./brain";
import { openMemoryStore } from "../memory/store";
import { DEFAULT_PERSONA } from "../persona/defaults";
import type { MemoryStore } from "../memory/types";

describe("runtime/brain composeSystemPrompt", () => {
  let dir: string;
  let store: MemoryStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-brain-"));
    store = openMemoryStore(join(dir, "m.db"));
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test("fuses persona + operational + memory into one system prompt", () => {
    store.remember({ kind: "profile", text: "Your name is Gabriel", source: "s" });
    const compose = composeSystemPrompt(DEFAULT_PERSONA, "Use tools before answering.", store);
    const sys = compose("hello");
    expect(sys).toContain("personal assistant"); // persona
    expect(sys).toContain("Use tools before answering"); // operational
    expect(sys).toContain("remember tool"); // memory-usage note (store wired)
    expect(sys).toContain("Your name is Gabriel"); // the always-loaded profile
  });

  test("recalls memory relevant to the current message, and only then", () => {
    store.remember({ kind: "fact", text: "Renew the passport before the Italy trip", source: "s" });
    const compose = composeSystemPrompt(DEFAULT_PERSONA, "op", store);
    expect(compose("what about my passport?")).toContain("passport");
    expect(compose("what is the weather")).not.toContain("passport");
  });

  test("an empty memory store yields persona + operational + note, but no <memory> block", () => {
    const compose = composeSystemPrompt(DEFAULT_PERSONA, "Operational rules.", store);
    const sys = compose("hi");
    expect(sys).toContain("personal assistant");
    expect(sys).toContain("Operational rules.");
    expect(sys).not.toContain("<memory>");
  });

  test("with memory off (no store) the prompt is persona + operational only", () => {
    const compose = composeSystemPrompt(DEFAULT_PERSONA, "Operational rules.");
    const sys = compose("hi");
    expect(sys).toContain("personal assistant");
    expect(sys).toContain("Operational rules.");
    expect(sys).not.toContain("remember tool");
    expect(sys).not.toContain("<memory>");
  });
});
