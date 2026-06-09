import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

import type { Json } from "../shared/json";
import type { McpHttpServerSpec, McpRunnableServer, McpServerLaunchSpec } from "./discovery";

export interface McpAdvertisedTool {
  readonly name: string;
  readonly description: string;
}

export interface McpToolsProbeResult {
  readonly serverName: string;
  readonly serverInfo: string | null;
  readonly tools: readonly McpAdvertisedTool[];
  readonly truncated: boolean;
}

export interface McpToolsProbeOptions {
  readonly timeoutMs?: number;
  readonly cwd?: string;
  readonly extraRedactions?: readonly string[];
}

export interface McpToolCallContent {
  readonly type: string;
  readonly text: string;
}

export interface McpToolCallResult {
  readonly serverName: string;
  readonly serverInfo: string | null;
  readonly toolName: string;
  readonly isError: boolean;
  readonly content: readonly McpToolCallContent[];
  readonly truncated: boolean;
  readonly rawResult: Json;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const MCP_PROTOCOL_VERSION = "2025-06-18";
const MAX_TOOLS = 40;
const MAX_DESCRIPTION = 280;
const MAX_CALL_CONTENT_ITEMS = 12;
const MAX_CALL_CONTENT_CHARS = 4_000;
const MAX_JSON_RENDER_CHARS = 6_000;

type JsonObject = Record<string, Json>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function contentLengthFrame(payload: JsonObject): string {
  const body = JSON.stringify(payload);
  return `Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`;
}

function shortText(value: unknown): string {
  if (typeof value !== "string") return "";
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > MAX_DESCRIPTION ? `${clean.slice(0, MAX_DESCRIPTION - 1)}...` : clean;
}

function clipText(value: string, max: number): { readonly text: string; readonly truncated: boolean } {
  const clean = value.replace(/\0/g, "").trim();
  if (clean.length <= max) return { text: clean, truncated: false };
  return { text: `${clean.slice(0, max - 13)}...<truncated>`, truncated: true };
}

function redactionNeedles(server: McpServerLaunchSpec, extra: readonly string[] = []): readonly string[] {
  return [...Object.values(server.env), ...extra]
    .map((value) => value.trim())
    .filter((value, index, all) => value.length >= 4 && all.indexOf(value) === index);
}

function runnableRedactionNeedles(server: McpRunnableServer, extra: readonly string[] = []): readonly string[] {
  if (server.transport === "stdio") return redactionNeedles(server, extra);
  return [...Object.values(server.headers), ...extra]
    .map((value) => value.trim())
    .filter((value, index, all) => value.length >= 4 && all.indexOf(value) === index);
}

function redactText(value: string, needles: readonly string[]): string {
  let out = value;
  for (const needle of needles) out = out.split(needle).join("<redacted>");
  return out;
}

function serverInfoOf(value: unknown): string | null {
  if (!isObject(value)) return null;
  const result = value["result"];
  if (!isObject(result)) return null;
  const info = result["serverInfo"];
  if (!isObject(info)) return null;
  const name = shortText(info["name"]);
  const version = shortText(info["version"]);
  if (name && version) return `${name} ${version}`;
  return name || version || null;
}

function toolsOf(value: unknown): readonly McpAdvertisedTool[] {
  if (!isObject(value)) return [];
  const result = value["result"];
  if (!isObject(result) || !Array.isArray(result["tools"])) return [];
  return result["tools"]
    .filter(isObject)
    .map((tool) => ({
      name: shortText(tool["name"]),
      description: shortText(tool["description"]),
    }))
    .filter((tool) => tool.name.length > 0);
}

function jsonSafe(value: unknown, needles: readonly string[], depth = 0): Json {
  if (depth > 6) return "<truncated>";
  if (typeof value === "string") return redactText(value, needles);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => jsonSafe(item, needles, depth + 1));
  if (isObject(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 80)
        .map(([key, item]) => [key, jsonSafe(item, needles, depth + 1)]),
    ) as Json;
  }
  return String(value);
}

function jsonPreview(value: unknown, needles: readonly string[]): { readonly text: string; readonly truncated: boolean } {
  const raw = JSON.stringify(jsonSafe(value, needles), null, 2);
  return clipText(raw, MAX_JSON_RENDER_CHARS);
}

function toolCallResultOf(value: unknown, needles: readonly string[]): {
  readonly isError: boolean;
  readonly content: readonly McpToolCallContent[];
  readonly truncated: boolean;
  readonly rawResult: Json;
} {
  const result = isObject(value) && isObject(value["result"]) ? value["result"] : {};
  let truncated = false;
  const content: McpToolCallContent[] = [];
  const items = Array.isArray(result["content"]) ? result["content"] : [];
  for (const item of items) {
    if (content.length >= MAX_CALL_CONTENT_ITEMS) {
      truncated = true;
      break;
    }
    if (!isObject(item)) continue;
    const type = shortText(item["type"]) || "content";
    if (type === "text") {
      const clipped = clipText(redactText(String(item["text"] ?? ""), needles), MAX_CALL_CONTENT_CHARS);
      truncated = truncated || clipped.truncated;
      content.push({ type, text: clipped.text || "(empty text)" });
    } else if (type === "image") {
      const mime = shortText(item["mimeType"]) || "unknown type";
      const bytes = typeof item["data"] === "string" ? item["data"].length : 0;
      content.push({ type, text: `Image content (${mime}, ${bytes} base64 characters) was returned but not embedded in this text result.` });
    } else {
      const clipped = jsonPreview(item, needles);
      truncated = truncated || clipped.truncated;
      content.push({ type, text: clipped.text });
    }
  }
  if (content.length < MAX_CALL_CONTENT_ITEMS && result["structuredContent"] !== undefined) {
    const clipped = jsonPreview(result["structuredContent"], needles);
    truncated = truncated || clipped.truncated;
    content.push({ type: "structured", text: clipped.text });
  }
  if (content.length === 0) content.push({ type: "empty", text: "No content returned." });
  return {
    isError: result["isError"] === true,
    content,
    truncated,
    rawResult: jsonSafe(result, needles),
  };
}

class McpStdioClient {
  private buffer = Buffer.alloc(0);
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (err: Error) => void }>();
  private readonly stderrChunks: string[] = [];
  private closed = false;

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.on("data", (chunk: Buffer) => this.receive(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      this.stderrChunks.push(chunk.toString("utf8"));
      if (this.stderrChunks.join("").length > 2_000) this.stderrChunks.splice(0, this.stderrChunks.length - 1);
    });
    child.on("error", (err) => this.failAll(err instanceof Error ? err : new Error(String(err))));
    child.on("exit", (code, signal) => {
      this.closed = true;
      if (this.pending.size > 0) {
        this.failAll(new Error(`MCP server exited before replying (${signal ?? code ?? "unknown"}).${this.stderrNote()}`));
      }
    });
  }

  request(method: string, params: JsonObject = {}): Promise<unknown> {
    const id = this.nextId++;
    const payload: JsonObject = { jsonrpc: "2.0", id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write(payload, reject);
    });
  }

  notify(method: string, params: JsonObject = {}): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  close(): void {
    this.closed = true;
    this.child.kill("SIGTERM");
    setTimeout(() => {
      if (!this.child.killed) this.child.kill("SIGKILL");
    }, 250).unref();
  }

  private write(payload: JsonObject, onError?: (err: Error) => void): void {
    if (this.closed) {
      onError?.(new Error("MCP server is already closed."));
      return;
    }
    this.child.stdin.write(contentLengthFrame(payload), (err) => {
      if (err) onError?.(err);
    });
  }

  private receive(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (true) {
      const sep = this.buffer.indexOf("\r\n\r\n");
      if (sep < 0) return;
      const header = this.buffer.subarray(0, sep).toString("utf8");
      const match = header.match(/content-length:\s*(\d+)/i);
      if (match === null) {
        this.failAll(new Error("MCP server sent a frame without Content-Length."));
        return;
      }
      const length = Number(match[1]);
      const start = sep + 4;
      const end = start + length;
      if (this.buffer.length < end) return;
      const body = this.buffer.subarray(start, end).toString("utf8");
      this.buffer = this.buffer.subarray(end);
      this.handleMessage(body);
    }
  }

  private handleMessage(body: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      this.failAll(new Error("MCP server sent invalid JSON."));
      return;
    }
    if (!isObject(parsed) || typeof parsed["id"] !== "number") return;
    const id = parsed["id"];
    const pending = this.pending.get(id);
    if (pending === undefined) return;
    this.pending.delete(id);
    if (isObject(parsed["error"])) {
      pending.reject(new Error(shortText(parsed["error"]["message"]) || `MCP request ${id} failed.`));
    } else {
      pending.resolve(parsed);
    }
  }

  private failAll(err: Error): void {
    for (const pending of this.pending.values()) pending.reject(err);
    this.pending.clear();
  }

  private stderrNote(): string {
    const stderr = this.stderrChunks.join("").replace(/\s+/g, " ").trim();
    return stderr ? ` Stderr: ${stderr.slice(0, 500)}` : "";
  }
}

function parseSseMessages(text: string): readonly unknown[] {
  const messages: unknown[] = [];
  for (const frame of text.split(/\n\n+/)) {
    const data = frame
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n")
      .trim();
    if (!data) continue;
    try {
      messages.push(JSON.parse(data));
    } catch {
      throw new Error("MCP HTTP server sent invalid SSE JSON.");
    }
  }
  return messages;
}

function responseForId(value: unknown, id: number): unknown | undefined {
  if (Array.isArray(value)) return value.find((item) => isObject(item) && item["id"] === id);
  if (isObject(value) && value["id"] === id) return value;
  return undefined;
}

function throwIfRpcError(value: unknown, fallback: string): void {
  if (isObject(value) && isObject(value["error"])) {
    throw new Error(shortText(value["error"]["message"]) || fallback);
  }
}

class McpHttpClient {
  private nextId = 1;
  private sessionId: string | null = null;

  constructor(private readonly server: McpHttpServerSpec, private readonly timeoutMs: number) {}

  async request(method: string, params: JsonObject = {}): Promise<unknown> {
    const id = this.nextId++;
    const response = await this.post({ jsonrpc: "2.0", id, method, params });
    const message = responseForId(response, id);
    if (message === undefined) throw new Error(`MCP HTTP server did not return a response for ${method}.`);
    throwIfRpcError(message, `MCP HTTP request ${method} failed.`);
    return message;
  }

  async notify(method: string, params: JsonObject = {}): Promise<void> {
    await this.post({ jsonrpc: "2.0", method, params });
  }

  private async post(payload: JsonObject): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = {
        ...this.server.headers,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        ...(this.sessionId !== null ? { "Mcp-Session-Id": this.sessionId } : {}),
      };
      const response = await fetch(this.server.url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const session = response.headers.get("Mcp-Session-Id");
      if (session !== null && session.length > 0) this.sessionId = session;
      if (response.status === 202) return null;
      const text = await response.text();
      if (!response.ok) throw new Error(`MCP HTTP server returned HTTP ${response.status}: ${shortText(text)}`);
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("text/event-stream")) {
        const messages = parseSseMessages(text);
        if (messages.length === 0) throw new Error("MCP HTTP server returned an empty SSE stream.");
        return messages;
      }
      try {
        return JSON.parse(text);
      } catch {
        throw new Error("MCP HTTP server returned invalid JSON.");
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw new Error(`MCP HTTP server did not answer within ${this.timeoutMs}ms.`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function callMcpServerTool(
  server: McpRunnableServer,
  toolName: string,
  toolArguments: JsonObject,
  opts: McpToolsProbeOptions = {},
): Promise<McpToolCallResult> {
  if (server.transport === "http") return callMcpHttpServerTool(server, toolName, toolArguments, opts);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const child = spawn(server.command, server.rawArgs, {
    cwd: opts.cwd ?? process.cwd(),
    env: { ...process.env, ...server.env },
    stdio: "pipe",
  });
  const client = new McpStdioClient(child);
  let timer: NodeJS.Timeout | undefined;
  try {
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`MCP server did not answer within ${timeoutMs}ms.`)), timeoutMs);
    });
    const initialize = client.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "Wotann", version: "0.1" },
    });
    const initialized = await Promise.race([initialize, timedOut]);
    client.notify("notifications/initialized");
    const listed = await Promise.race([client.request("tools/list"), timedOut]);
    const advertised = toolsOf(listed);
    if (!advertised.some((tool) => tool.name === toolName)) {
      throw new Error(`MCP server ${server.name} did not advertise tool ${JSON.stringify(toolName)}.`);
    }
    const called = await Promise.race([
      client.request("tools/call", { name: toolName, arguments: toolArguments }),
      timedOut,
    ]);
    const needles = redactionNeedles(server, opts.extraRedactions);
    const result = toolCallResultOf(called, needles);
    return {
      serverName: server.name,
      serverInfo: serverInfoOf(initialized),
      toolName,
      ...result,
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    client.close();
  }
}

export async function probeMcpServerTools(
  server: McpRunnableServer,
  opts: McpToolsProbeOptions = {},
): Promise<McpToolsProbeResult> {
  if (server.transport === "http") return probeMcpHttpServerTools(server, opts);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const child = spawn(server.command, server.rawArgs, {
    cwd: opts.cwd ?? process.cwd(),
    env: { ...process.env, ...server.env },
    stdio: "pipe",
  });
  const client = new McpStdioClient(child);
  let timer: NodeJS.Timeout | undefined;
  try {
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`MCP server did not answer within ${timeoutMs}ms.`)), timeoutMs);
    });
    const initialize = client.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "Wotann", version: "0.1" },
    });
    const initialized = await Promise.race([initialize, timedOut]);
    client.notify("notifications/initialized");
    const listed = await Promise.race([client.request("tools/list"), timedOut]);
    const allTools = toolsOf(listed);
    return {
      serverName: server.name,
      serverInfo: serverInfoOf(initialized),
      tools: allTools.slice(0, MAX_TOOLS),
      truncated: allTools.length > MAX_TOOLS,
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    client.close();
  }
}

async function initializeHttpClient(server: McpHttpServerSpec, timeoutMs: number): Promise<{ readonly client: McpHttpClient; readonly initialized: unknown }> {
  const client = new McpHttpClient(server, timeoutMs);
  const initialized = await client.request("initialize", {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "Wotann", version: "0.1" },
  });
  await client.notify("notifications/initialized");
  return { client, initialized };
}

async function probeMcpHttpServerTools(
  server: McpHttpServerSpec,
  opts: McpToolsProbeOptions = {},
): Promise<McpToolsProbeResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { client, initialized } = await initializeHttpClient(server, timeoutMs);
  const listed = await client.request("tools/list");
  const allTools = toolsOf(listed);
  return {
    serverName: server.name,
    serverInfo: serverInfoOf(initialized),
    tools: allTools.slice(0, MAX_TOOLS),
    truncated: allTools.length > MAX_TOOLS,
  };
}

async function callMcpHttpServerTool(
  server: McpHttpServerSpec,
  toolName: string,
  toolArguments: JsonObject,
  opts: McpToolsProbeOptions = {},
): Promise<McpToolCallResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { client, initialized } = await initializeHttpClient(server, timeoutMs);
  const listed = await client.request("tools/list");
  const advertised = toolsOf(listed);
  if (!advertised.some((tool) => tool.name === toolName)) {
    throw new Error(`MCP server ${server.name} did not advertise tool ${JSON.stringify(toolName)}.`);
  }
  const called = await client.request("tools/call", { name: toolName, arguments: toolArguments });
  const result = toolCallResultOf(called, runnableRedactionNeedles(server, opts.extraRedactions));
  return {
    serverName: server.name,
    serverInfo: serverInfoOf(initialized),
    toolName,
    ...result,
  };
}
