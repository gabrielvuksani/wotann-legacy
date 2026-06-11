import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readEvents } from "../sessions/store";
import { summarizeEvents } from "../sessions/summary";
import {
  importConversationDirectory,
  previewConversationImportDirectory,
} from "./directory";
import {
  importConversationFile,
  previewConversationImportFromText,
  previewConversationImportFile,
} from "./jsonl";

function jsonl(records: readonly unknown[]): string {
  return records.map((record) => JSON.stringify(record)).join("\n") + "\n";
}

describe("session JSONL imports", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-imports-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("previews Codex rollout JSONL and skips non-chat records", () => {
    const preview = previewConversationImportFromText(jsonl([
      { timestamp: "2026-06-01T10:00:00.000Z", type: "session_meta", payload: { id: "019d-codex" } },
      { timestamp: "2026-06-01T10:00:01.000Z", type: "response_item", payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "rules" }] } },
      { timestamp: "2026-06-01T10:00:02.000Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Plan my morning" }] } },
      { timestamp: "2026-06-01T10:00:03.000Z", type: "response_item", payload: { type: "function_call", name: "files_read" } },
      { timestamp: "2026-06-01T10:00:04.000Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Start with coffee." }] } },
    ]));

    expect(preview).toMatchObject({
      source: "codex",
      originalId: "019d-codex",
      messageCount: 2,
      userMessageCount: 1,
      assistantMessageCount: 1,
      firstUserText: "Plan my morning",
      lastMessageText: "Start with coffee.",
      lastActivity: "2026-06-01T10:00:04.000Z",
    });
    expect(preview.sessionId).toStartWith("import-codex-");
  });

  test("imports Claude Code JSONL into the append-only session store", async () => {
    const path = join(dir, "claude.jsonl");
    await writeFile(path, jsonl([
      { type: "last-prompt", sessionId: "688a8eaf-claude" },
      { type: "user", sessionId: "688a8eaf-claude", timestamp: "2026-06-02T12:00:00.000Z", message: { role: "user", content: [{ type: "text", text: "Fix the onboarding" }] } },
      { type: "assistant", sessionId: "688a8eaf-claude", timestamp: "2026-06-02T12:00:01.000Z", message: { role: "assistant", content: [{ type: "text", text: "I'll inspect it." }] } },
      { type: "attachment", sessionId: "688a8eaf-claude", attachment: { type: "hook_success", content: "ignore hook output" } },
    ]), "utf8");

    const result = await importConversationFile(dir, path);
    expect(result.imported).toBe(true);
    expect(result.skippedReason).toBe(null);
    expect(result.source).toBe("claude");

    const events = await readEvents(dir, result.sessionId);
    expect(events.map((event) => event.kind)).toEqual(["session_imported", "user_message", "assistant_message"]);
    expect(events[1]!.data).toMatchObject({ text: "Fix the onboarding" });
    expect(events[2]!.data).toMatchObject({ text: "I'll inspect it." });
    expect(summarizeEvents(result.sessionId, events)).toMatchObject({
      title: "Fix the onboarding",
      preview: "I'll inspect it.",
      messageCount: 1,
    });
  });

  test("imports generic role/content JSONL and is idempotent", async () => {
    const path = join(dir, "generic.jsonl");
    await writeFile(path, jsonl([
      { id: "m1", role: "user", content: "Research browser agents", createdAt: "2026-06-03T08:00:00.000Z" },
      { id: "m2", role: "assistant", content: [{ type: "text", text: "Here are the notes." }], createdAt: "2026-06-03T08:01:00.000Z" },
    ]), "utf8");

    const preview = await previewConversationImportFile(path, { source: "generic" });
    expect(preview.messageCount).toBe(2);
    expect(preview.firstUserText).toBe("Research browser agents");

    const first = await importConversationFile(dir, path, { source: "generic" });
    const second = await importConversationFile(dir, path, { source: "generic" });
    expect(first.imported).toBe(true);
    expect(second.imported).toBe(false);
    expect(second.skippedReason).toBe("already_imported");
    expect(first.sessionId).toBe(second.sessionId);
    expect(await readEvents(dir, first.sessionId)).toHaveLength(3);
  });

  test("does not treat generic message ids as conversation ids", () => {
    const first = previewConversationImportFromText(jsonl([
      { id: "m1", role: "user", content: "Plan the Mac setup" },
      { id: "m2", role: "assistant", content: "Start with permissions." },
    ]), { source: "generic", importPath: "/tmp/first.jsonl" });
    const second = previewConversationImportFromText(jsonl([
      { id: "m1", role: "user", content: "Plan the phone setup" },
      { id: "m2", role: "assistant", content: "Start with pairing." },
    ]), { source: "generic", importPath: "/tmp/second.jsonl" });

    expect(first.originalId).toBe(null);
    expect(second.originalId).toBe(null);
    expect(first.sessionId).not.toBe(second.sessionId);
  });

  test("a grown export of the same conversation appends unseen messages to the same session", async () => {
    const original = [
      { type: "user", sessionId: "688a-grow", timestamp: "2026-06-02T12:00:00.000Z", message: { role: "user", content: [{ type: "text", text: "Fix the onboarding" }] } },
      { type: "assistant", sessionId: "688a-grow", timestamp: "2026-06-02T12:00:01.000Z", message: { role: "assistant", content: [{ type: "text", text: "I'll inspect it." }] } },
    ];
    const path = join(dir, "claude-grow.jsonl");
    await writeFile(path, jsonl(original), "utf8");
    const first = await importConversationFile(dir, path);
    expect(first.imported).toBe(true);

    // The same conversation, exported again after one more exchange.
    await writeFile(path, jsonl([
      ...original,
      { type: "user", sessionId: "688a-grow", timestamp: "2026-06-02T12:05:00.000Z", message: { role: "user", content: [{ type: "text", text: "Thanks" }] } },
    ]), "utf8");
    const second = await importConversationFile(dir, path);
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.imported).toBe(true);
    expect(second.skippedReason).toBe(null);

    const third = await importConversationFile(dir, path);
    expect(third.sessionId).toBe(first.sessionId);
    expect(third.imported).toBe(false);
    expect(third.skippedReason).toBe("already_imported");

    const events = await readEvents(dir, first.sessionId);
    expect(events.map((event) => event.kind)).toEqual([
      "session_imported",
      "user_message",
      "assistant_message",
      "session_imported",
      "user_message",
    ]);
    expect(summarizeEvents(first.sessionId, events)).toMatchObject({
      title: "Fix the onboarding",
      preview: "Thanks",
      messageCount: 2,
    });
  });

  test("previews OpenClaw session JSONL with numeric timestamps", () => {
    const preview = previewConversationImportFromText(jsonl([
      {
        id: "msg_001",
        parentId: null,
        role: "user",
        content: "Hello",
        timestamp: 1710400000,
        metadata: { userId: "user_123", platform: "telegram", channelType: "dm" },
      },
      {
        id: "msg_002",
        parentId: "msg_001",
        role: "assistant",
        content: "Hello! How can I help you?",
        timestamp: 1710400002,
        metadata: { model: "claude-sonnet-4-20250514" },
      },
    ]));

    expect(preview).toMatchObject({
      source: "openclaw",
      messageCount: 2,
      userMessageCount: 1,
      assistantMessageCount: 1,
      firstUserText: "Hello",
      lastMessageText: "Hello! How can I help you?",
      lastActivity: "2024-03-14T07:06:42.000Z",
    });
  });

  test("previews Hermes ShareGPT-compatible trajectories", () => {
    const preview = previewConversationImportFromText(jsonl([
      {
        conversations: [
          { from: "system", value: "You are a function calling AI model." },
          { from: "human", value: "What Python version is installed?" },
          { from: "gpt", value: "<think>\nI should run python3 --version.\n</think>\n<tool_call>{}</tool_call>" },
          { from: "tool", value: "<tool_response>Python 3.11.6</tool_response>" },
          { from: "gpt", value: "<think>\nGot the version.\n</think>\nPython 3.11.6 is installed on this system." },
        ],
        timestamp: "2026-03-30T14:22:31.456789",
        model: "anthropic/claude-sonnet-4.6",
        completed: true,
      },
    ]));

    expect(preview).toMatchObject({
      source: "hermes",
      messageCount: 3,
      userMessageCount: 1,
      assistantMessageCount: 2,
      firstUserText: "What Python version is installed?",
      lastMessageText: "<think>\nGot the version.\n</think>\nPython 3.11.6 is installed on this system.",
      lastActivity: "2026-03-30T14:22:31.456Z",
    });
  });

  test("reports no_messages for metadata-only logs without writing a session", async () => {
    const path = join(dir, "empty.jsonl");
    await writeFile(path, jsonl([{ type: "session_meta", payload: { id: "empty" } }]), "utf8");

    const result = await importConversationFile(dir, path);
    expect(result.imported).toBe(false);
    expect(result.skippedReason).toBe("no_messages");
    expect(await readEvents(dir, result.sessionId)).toEqual([]);
  });

  test("previews and imports a directory of JSONL conversations", async () => {
    const sourceDir = join(dir, "export");
    const sessionsDir = join(dir, "sessions");
    await mkdir(sourceDir);
    await writeFile(join(sourceDir, "a.jsonl"), jsonl([
      { role: "user", content: "One", createdAt: "2026-06-01T10:00:00.000Z" },
      { role: "assistant", content: "First answer", createdAt: "2026-06-01T10:01:00.000Z" },
    ]), "utf8");
    await writeFile(join(sourceDir, "b.jsonl"), jsonl([
      { role: "user", content: "Two", createdAt: "2026-06-01T11:00:00.000Z" },
      { role: "assistant", content: "Second answer", createdAt: "2026-06-01T11:01:00.000Z" },
    ]), "utf8");
    await writeFile(join(sourceDir, "empty.jsonl"), jsonl([{ type: "session_meta", payload: { id: "empty" } }]), "utf8");
    await writeFile(join(sourceDir, "bad.jsonl"), "{", "utf8");
    await writeFile(join(sourceDir, "notes.txt"), "ignored", "utf8");

    const preview = await previewConversationImportDirectory(sourceDir);
    expect(preview).toMatchObject({
      fileCount: 4,
      importableCount: 2,
      messageCount: 4,
      userMessageCount: 2,
      assistantMessageCount: 2,
      skippedFileCount: 1,
      truncated: false,
    });
    expect(preview.previews).toHaveLength(3);

    const first = await importConversationDirectory(sessionsDir, sourceDir);
    const second = await importConversationDirectory(sessionsDir, sourceDir);
    expect(first.importedCount).toBe(2);
    expect(first.alreadyImportedCount).toBe(0);
    expect(first.noMessagesCount).toBe(1);
    expect(second.importedCount).toBe(0);
    expect(second.alreadyImportedCount).toBe(2);
  });
});
