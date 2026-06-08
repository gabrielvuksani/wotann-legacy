import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { composeSystemPrompt, formatDateNote } from "./brain";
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

  test("with memory off (no store) the prompt is persona + operational + the date note", () => {
    const compose = composeSystemPrompt(DEFAULT_PERSONA, "Operational rules.");
    const sys = compose("hi");
    expect(sys).toContain("personal assistant");
    expect(sys).toContain("Operational rules.");
    expect(sys).toContain("current date and time"); // the live date note is always present
    expect(sys).not.toContain("remember tool");
    expect(sys).not.toContain("<memory>");
  });

  test("with memory learning off the prompt recalls existing memory but does not instruct saving", () => {
    store.remember({ kind: "profile", text: "Your name is Gabriel", source: "s" });
    const compose = composeSystemPrompt(DEFAULT_PERSONA, "Operational rules.", store, { memoryLearning: "off" });
    const sys = compose("hi");

    expect(sys).toContain("memory learning is currently off");
    expect(sys).toContain("Your name is Gabriel");
    expect(sys).not.toContain("save it with the remember tool");
  });

  test("with memory review mode the prompt says remembered facts need approval", () => {
    store.remember({ kind: "profile", text: "Your name is Gabriel", source: "s" });
    const compose = composeSystemPrompt(DEFAULT_PERSONA, "Operational rules.", store, { memoryLearning: "review" });
    const sys = compose("hi");

    expect(sys).toContain("Memory learning is in review mode");
    expect(sys).toContain("queued for the user to approve");
    expect(sys).toContain("Your name is Gabriel");
  });

  test("formatDateNote renders the local date and time in the explicit form the tools want", () => {
    const note = formatDateNote(new Date(2026, 5, 5, 15, 24)); // local June 5 2026, 15:24
    expect(note).toContain("2026-06-05");
    expect(note).toContain("15:24");
    expect(note).toContain("tomorrow"); // it coaches the model to resolve relative times
  });
});
