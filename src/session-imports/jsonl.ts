import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";

import type { Json } from "../shared/json";
import { eventText } from "../sessions/payload";
import { appendEvent, readEvents, sessionPath } from "../sessions/store";
import type { SessionEvent } from "../sessions/types";

export const IMPORT_SOURCES = ["codex", "claude", "openclaw", "hermes", "generic"] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

export interface ImportedMessage {
  readonly kind: "user_message" | "assistant_message";
  readonly text: string;
  readonly at?: string;
  readonly line: number;
}

export interface ConversationImportPreview {
  readonly source: ImportSource;
  readonly originalId: string | null;
  readonly sessionId: string;
  readonly messageCount: number;
  readonly userMessageCount: number;
  readonly assistantMessageCount: number;
  readonly firstUserText: string | null;
  readonly lastMessageText: string | null;
  readonly lastActivity: string | null;
}

export interface ConversationImportResult extends ConversationImportPreview {
  readonly imported: boolean;
  readonly skippedReason: "already_imported" | "no_messages" | null;
}

interface JsonLine {
  readonly line: number;
  readonly value: unknown;
}

interface ImportOptions {
  readonly source?: ImportSource;
  readonly importPath?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function field(record: Record<string, unknown> | undefined, key: string): unknown {
  return record?.[key];
}

function asIsoTimestamp(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    const millis = value > 10_000_000_000 ? value : value * 1_000;
    return new Date(millis).toISOString();
  }
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const numeric = Number(value);
  const time = Number.isFinite(numeric)
    ? (numeric > 10_000_000_000 ? numeric : numeric * 1_000)
    : Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

function parseJsonl(text: string): JsonLine[] {
  const lines: JsonLine[] = [];
  const rawLines = text.split("\n");
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]!.trim();
    if (line === "") continue;
    try {
      lines.push({ line: i + 1, value: JSON.parse(line) as unknown });
    } catch {
      throw new Error(`conversation import line ${i + 1} is not valid JSON`);
    }
  }
  return lines;
}

function textFromContent(value: unknown): string | null {
  if (typeof value === "string") return value.trim() === "" ? null : value.trim();
  if (Array.isArray(value)) {
    const parts = value
      .map((part) => textFromContent(part))
      .filter((part): part is string => part !== null && part.trim() !== "");
    return parts.length === 0 ? null : parts.join("\n\n");
  }
  if (!isRecord(value)) return null;

  const type = stringField(value, "type");
  if (type !== null && ["tool_use", "tool_result", "image", "thinking"].includes(type)) return null;

  const text = stringField(value, "text");
  if (text !== null) return text.trim();
  if ("content" in value) return textFromContent(value["content"]);
  if ("message" in value) return textFromContent(value["message"]);
  return null;
}

function messageKind(role: string | null): "user_message" | "assistant_message" | null {
  if (role === "user" || role === "human") return "user_message";
  if (role === "assistant" || role === "gpt") return "assistant_message";
  return null;
}

function recordTimestamp(record: Record<string, unknown>, nested?: Record<string, unknown>): string | undefined {
  return asIsoTimestamp(field(record, "timestamp")) ?? asIsoTimestamp(field(record, "createdAt")) ?? asIsoTimestamp(field(nested, "timestamp"));
}

function originalIdFromLine(line: JsonLine, source: ImportSource): string | null {
  if (!isRecord(line.value)) return null;
  const record = line.value;
  const payload = field(record, "payload");
  if (source === "codex" && field(record, "type") === "session_meta" && isRecord(payload)) {
    return stringField(payload, "id");
  }
  if (source === "claude") return stringField(record, "sessionId");
  if (source === "openclaw") {
    const metadata = isRecord(field(record, "metadata")) ? field(record, "metadata") as Record<string, unknown> : undefined;
    return stringField(record, "sessionId") ?? stringField(record, "sessionKey") ?? stringField(metadata ?? {}, "sessionId") ?? stringField(metadata ?? {}, "sessionKey");
  }
  if (source === "hermes") return stringField(record, "id") ?? stringField(record, "trajectoryId");
  return stringField(record, "sessionId") ?? stringField(record, "conversationId") ?? stringField(record, "threadId") ?? stringField(record, "chatId");
}

function detectSource(lines: readonly JsonLine[]): ImportSource {
  for (const line of lines) {
    if (!isRecord(line.value)) continue;
    const record = line.value;
    const type = field(record, "type");
    if (type === "session_meta" || (type === "response_item" && isRecord(field(record, "payload")))) return "codex";
    if (
      typeof field(record, "sessionId") === "string" &&
      (type === "last-prompt" || type === "permission-mode" || type === "attachment" || "uuid" in record)
    ) {
      return "claude";
    }
    const message = field(record, "message");
    if (isRecord(message) && messageKind(stringField(message, "role")) !== null && typeof field(record, "sessionId") === "string") {
      return "claude";
    }
    if (Array.isArray(field(record, "conversations"))) return "hermes";
    if (
      messageKind(stringField(record, "role")) !== null &&
      (typeof field(record, "parentId") === "string" || isRecord(field(record, "metadata")) || typeof field(record, "timestamp") === "number")
    ) {
      return "openclaw";
    }
  }
  return "generic";
}

function parseCodexMessages(lines: readonly JsonLine[]): ImportedMessage[] {
  const messages: ImportedMessage[] = [];
  for (const line of lines) {
    if (!isRecord(line.value) || field(line.value, "type") !== "response_item" || !isRecord(field(line.value, "payload"))) continue;
    const payload = field(line.value, "payload") as Record<string, unknown>;
    if (field(payload, "type") !== "message") continue;
    const kind = messageKind(stringField(payload, "role"));
    if (kind === null) continue;
    const text = textFromContent(field(payload, "content"));
    if (text === null) continue;
    messages.push({ kind, text, at: recordTimestamp(line.value, payload), line: line.line });
  }
  return messages;
}

function parseClaudeMessages(lines: readonly JsonLine[]): ImportedMessage[] {
  const messages: ImportedMessage[] = [];
  for (const line of lines) {
    if (!isRecord(line.value)) continue;
    const record = line.value;
    const message = isRecord(field(record, "message")) ? field(record, "message") as Record<string, unknown> : null;
    const kind = messageKind(message ? stringField(message, "role") : stringField(record, "type"));
    if (kind === null) continue;
    const text = textFromContent(field(message ?? undefined, "content") ?? field(record, "content") ?? field(record, "text"));
    if (text === null) continue;
    messages.push({ kind, text, at: recordTimestamp(record, message ?? undefined), line: line.line });
  }
  return messages;
}

function parseGenericMessages(lines: readonly JsonLine[]): ImportedMessage[] {
  const messages: ImportedMessage[] = [];
  for (const line of lines) {
    if (!isRecord(line.value)) continue;
    const record = line.value;
    const kind = messageKind(stringField(record, "role") ?? stringField(record, "type"));
    if (kind === null) continue;
    const text = textFromContent(field(record, "content") ?? field(record, "text") ?? field(record, "message"));
    if (text === null) continue;
    messages.push({ kind, text, at: recordTimestamp(record), line: line.line });
  }
  return messages;
}

function parseOpenClawMessages(lines: readonly JsonLine[]): ImportedMessage[] {
  const messages: ImportedMessage[] = [];
  for (const line of lines) {
    if (!isRecord(line.value)) continue;
    const record = line.value;
    const kind = messageKind(stringField(record, "role"));
    if (kind === null) continue;
    const text = textFromContent(field(record, "content") ?? field(record, "text") ?? field(record, "message"));
    if (text === null) continue;
    messages.push({ kind, text, at: recordTimestamp(record), line: line.line });
  }
  return messages;
}

function parseHermesMessages(lines: readonly JsonLine[]): ImportedMessage[] {
  const messages: ImportedMessage[] = [];
  for (const line of lines) {
    if (!isRecord(line.value) || !Array.isArray(field(line.value, "conversations"))) continue;
    const at = recordTimestamp(line.value);
    for (const item of field(line.value, "conversations") as unknown[]) {
      if (!isRecord(item)) continue;
      const kind = messageKind(stringField(item, "from") ?? stringField(item, "role"));
      if (kind === null) continue;
      const text = textFromContent(field(item, "value") ?? field(item, "content") ?? field(item, "text"));
      if (text === null) continue;
      messages.push({ kind, text, at, line: line.line });
    }
  }
  return messages;
}

function messagesFor(source: ImportSource, lines: readonly JsonLine[]): ImportedMessage[] {
  if (source === "codex") return parseCodexMessages(lines);
  if (source === "claude") return parseClaudeMessages(lines);
  if (source === "openclaw") return parseOpenClawMessages(lines);
  if (source === "hermes") return parseHermesMessages(lines);
  return parseGenericMessages(lines);
}

function stableSessionId(input: {
  readonly source: ImportSource;
  readonly originalId: string | null;
  readonly importPath?: string;
  readonly text: string;
}): string {
  // With an originalId, identity is source+id alone, so re-importing a grown export of the same
  // conversation maps to the same session (already_imported) instead of duplicating it.
  const hash = createHash("sha256").update(input.source).update("\0").update(input.originalId ?? "").update("\0");
  if (input.originalId === null) {
    hash.update(input.importPath ?? "").update("\0").update(input.text);
  }
  return `import-${input.source}-${hash.digest("hex").slice(0, 20)}`;
}

function importedMessageKey(message: ImportedMessage): string {
  return [
    message.kind,
    message.at ?? "",
    message.line.toString(),
    message.text,
  ].join("\0");
}

function existingImportedMessageKeys(events: readonly SessionEvent[]): Set<string> {
  const keys = new Set<string>();
  for (const event of events) {
    if (event.kind !== "user_message" && event.kind !== "assistant_message") continue;
    const text = eventText(event.data);
    if (text === null) continue;
    const importedFrom = isRecord(event.data) && isRecord(event.data["importedFrom"]) ? event.data["importedFrom"] : null;
    const line = importedFrom !== null && typeof importedFrom["line"] === "number" ? importedFrom["line"].toString() : "";
    keys.add([event.kind, event.at ?? "", line, text].join("\0"));
    keys.add([event.kind, event.at ?? "", "", text].join("\0"));
  }
  return keys;
}

async function appendImportedMessages(
  sessionsDir: string,
  sessionId: string,
  source: ImportSource,
  path: string,
  originalId: string | null,
  messages: readonly ImportedMessage[],
): Promise<void> {
  const importedAt = new Date().toISOString();
  await appendEvent(sessionsDir, sessionId, {
    kind: "session_imported",
    at: importedAt,
    data: {
      source,
      sourcePath: path,
      originalId,
      messageCount: messages.length,
      importedAt,
    } satisfies Json,
  });
  for (const message of messages) {
    await appendEvent(sessionsDir, sessionId, {
      kind: message.kind,
      at: message.at,
      data: {
        text: message.text,
        importedFrom: { source, line: message.line },
      } satisfies Json,
    });
  }
}

function previewFromMessages(input: {
  readonly source: ImportSource;
  readonly originalId: string | null;
  readonly sessionId: string;
  readonly messages: readonly ImportedMessage[];
}): ConversationImportPreview {
  let userMessageCount = 0;
  let assistantMessageCount = 0;
  let firstUserText: string | null = null;
  let lastMessageText: string | null = null;
  let lastActivity: string | null = null;
  for (const message of input.messages) {
    if (message.kind === "user_message") {
      userMessageCount += 1;
      if (firstUserText === null) firstUserText = message.text;
    } else {
      assistantMessageCount += 1;
    }
    lastMessageText = message.text;
    lastActivity = message.at ?? lastActivity;
  }
  return {
    source: input.source,
    originalId: input.originalId,
    sessionId: input.sessionId,
    messageCount: input.messages.length,
    userMessageCount,
    assistantMessageCount,
    firstUserText,
    lastMessageText,
    lastActivity,
  };
}

export function previewConversationImportFromText(text: string, options: ImportOptions = {}): ConversationImportPreview {
  const lines = parseJsonl(text);
  const source = options.source ?? detectSource(lines);
  const originalId = lines.map((line) => originalIdFromLine(line, source)).find((id): id is string => id !== null) ?? null;
  const messages = messagesFor(source, lines);
  return previewFromMessages({
    source,
    originalId,
    sessionId: stableSessionId({ source, originalId, importPath: options.importPath, text }),
    messages,
  });
}

export async function previewConversationImportFile(path: string, options: Omit<ImportOptions, "importPath"> = {}): Promise<ConversationImportPreview> {
  const text = await readFile(path, "utf8");
  return previewConversationImportFromText(text, { ...options, importPath: path });
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if (typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "ENOENT") return false;
    throw err;
  }
}

export async function importConversationFile(
  sessionsDir: string,
  path: string,
  options: Omit<ImportOptions, "importPath"> = {},
): Promise<ConversationImportResult> {
  const text = await readFile(path, "utf8");
  return await importConversationText(sessionsDir, text, { ...options, importPath: path });
}

export async function importConversationText(
  sessionsDir: string,
  text: string,
  options: ImportOptions = {},
): Promise<ConversationImportResult> {
  const lines = parseJsonl(text);
  const source = options.source ?? detectSource(lines);
  const originalId = lines.map((line) => originalIdFromLine(line, source)).find((id): id is string => id !== null) ?? null;
  const messages = messagesFor(source, lines);
  const preview = previewFromMessages({
    source,
    originalId,
    sessionId: stableSessionId({ source, originalId, importPath: options.importPath, text }),
    messages,
  });
  if (messages.length === 0) return { ...preview, imported: false, skippedReason: "no_messages" };
  if (await fileExists(sessionPath(sessionsDir, preview.sessionId))) {
    const existingKeys = existingImportedMessageKeys(await readEvents(sessionsDir, preview.sessionId));
    const unseen = messages.filter((message) => {
      const key = importedMessageKey(message);
      const lineAgnosticKey = [message.kind, message.at ?? "", "", message.text].join("\0");
      return !existingKeys.has(key) && !existingKeys.has(lineAgnosticKey);
    });
    if (unseen.length === 0) return { ...preview, imported: false, skippedReason: "already_imported" };
    await appendImportedMessages(sessionsDir, preview.sessionId, source, options.importPath ?? "inline-jsonl", originalId, unseen);
    return { ...preview, imported: true, skippedReason: null };
  }

  await appendImportedMessages(sessionsDir, preview.sessionId, source, options.importPath ?? "inline-jsonl", originalId, messages);

  return { ...preview, imported: true, skippedReason: null };
}
