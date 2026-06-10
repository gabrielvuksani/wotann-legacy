import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ACCESS_SET } from "../access/level";
import { MODEL_SET } from "../providers/selection";
import { PROJECT_ASSIGNED } from "../projects/assignment";
import { appendEvent, readEvents } from "./store";
import { forkBeforeUserMessage, forkSession, SESSION_FORKED } from "./fork";

describe("sessions/fork", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-session-fork-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function seed(): Promise<void> {
    await appendEvent(dir, "source", { kind: PROJECT_ASSIGNED, data: { projectId: "p1" }, at: "2026-01-01T00:00:00Z" });
    await appendEvent(dir, "source", { kind: "user_message", data: { text: "first" }, at: "2026-01-01T00:00:01Z" });
    await appendEvent(dir, "source", { kind: "assistant_message", data: { text: "answer" }, at: "2026-01-01T00:00:02Z" });
    await appendEvent(dir, "source", { kind: ACCESS_SET, data: { level: "full" }, at: "2026-01-01T00:00:03Z" });
    await appendEvent(dir, "source", { kind: MODEL_SET, data: { model: "m1", effort: "high" }, at: "2026-01-01T00:00:04Z" });
    await appendEvent(dir, "source", { kind: "user_message", data: { text: "second" }, at: "2026-01-01T00:00:05Z" });
  }

  test("forkSession copies through an inclusive seq and records provenance", async () => {
    await seed();
    const result = await forkSession(dir, "source", { upToSeq: 3, newSessionId: "forked" });
    expect(result).toEqual({ sessionId: "forked", copied: 3 });
    const events = await readEvents(dir, "forked");
    expect(events.map((e) => e.kind)).toEqual([PROJECT_ASSIGNED, "user_message", "assistant_message", SESSION_FORKED]);
    expect(events.at(-1)?.data).toMatchObject({ sourceSessionId: "source", upToSeq: 3, mode: "copy" });
  });

  test("forkBeforeUserMessage copies the prefix and carries current settings", async () => {
    await seed();
    const result = await forkBeforeUserMessage(dir, "source", 6, "edit");
    expect(result.sourceText).toBe("second");
    const events = await readEvents(dir, "edit");
    expect(events.map((e) => e.kind)).toEqual([
      PROJECT_ASSIGNED,
      "user_message",
      "assistant_message",
      ACCESS_SET,
      MODEL_SET,
      SESSION_FORKED,
    ]);
    expect(events.at(-1)?.data).toMatchObject({ sourceSessionId: "source", editedFromSeq: 6, mode: "edit" });
  });

  test("forkBeforeUserMessage carries settings that were chosen after the edited message", async () => {
    await seed();
    await forkBeforeUserMessage(dir, "source", 2, "early-edit");
    const events = await readEvents(dir, "early-edit");
    expect(events.map((e) => e.kind)).toEqual([PROJECT_ASSIGNED, ACCESS_SET, MODEL_SET, SESSION_FORKED]);
    expect(events[0]?.data).toEqual({ projectId: "p1" });
    expect(events[1]?.data).toEqual({ level: "full" });
    expect(events[2]?.data).toEqual({ model: "m1", effort: "high" });
  });

  test("forkBeforeUserMessage carries a provider pin chosen after the edited message", async () => {
    await appendEvent(dir, "pinned", { kind: "user_message", data: { text: "first" }, at: "2026-01-01T00:00:00Z" });
    await appendEvent(dir, "pinned", { kind: "assistant_message", data: { text: "answer" }, at: "2026-01-01T00:00:01Z" });
    await appendEvent(dir, "pinned", { kind: "user_message", data: { text: "second" }, at: "2026-01-01T00:00:02Z" });
    await appendEvent(dir, "pinned", {
      kind: MODEL_SET,
      data: { model: "gemma4:e4b", provider: "ollama" },
      at: "2026-01-01T00:00:03Z",
    });
    await forkBeforeUserMessage(dir, "pinned", 3, "pin-edit");
    const events = await readEvents(dir, "pin-edit");
    const modelEvent = events.find((e) => e.kind === MODEL_SET);
    expect(modelEvent?.data).toEqual({ model: "gemma4:e4b", provider: "ollama" });
  });
});
