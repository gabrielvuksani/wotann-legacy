import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

import type { Json } from "../shared/json";
import { isSecretValue, type McpHttpServerSpec, type McpRunnableServer, type McpServerLaunchSpec } from "./discovery";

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
  // Secrets can ride in the command args (a positional token, a DSN), not only env values. Include
  // secret-shaped rawArgs so a tool that echoes its own arguments cannot leak them back to the model.
  const secretArgs = server.rawArgs.filter((arg) => isSecretValue(arg));
  return [...Object.values(server.env), ...secretArgs, ...extra]
    .map((value) => value.trim())
    // The 4-char floor keeps short config values ("true", "1") from being redacted everywhere, but
    // a secret-SHAPED value is scrubbed at any length - short secrets must never leak either.
    .filter((value, index, all) => (value.length >= 4 || (value.length > 0 && isSecretValue(value))) && all.indexOf(value) === index);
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

function parseSseFrames(text: string): readonly { readonly event: string; readonly data: string }[] {
  const frames: Array<{ event: string; data: string }> = [];
  for (const frame of text.split(/\n\n+/)) {
    let event = "message";
    const data: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    if (data.length > 0) frames.push({ event, data: data.join("\n").trim() });
  }
  return frames;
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

interface McpJsonRpcClient {
  request(method: string, params?: JsonObject): Promise<unknown>;
  notify(method: string, params?: JsonObject): Promise<void>;
  close?(): void;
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

class McpLegacySseClient implements McpJsonRpcClient {
  private nextId = 1;
  private endpoint: string | null = null;
  private connected: Promise<void> | null = null;
  private buffer = "";
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (err: Error) => void }>();
  private readonly controller = new AbortController();

  constructor(private readonly server: McpHttpServerSpec, private readonly timeoutMs: number) {}

  async request(method: string, params: JsonObject = {}): Promise<unknown> {
    await this.ensureConnected();
    const id = this.nextId++;
    const payload: JsonObject = { jsonrpc: "2.0", id, method, params };
    const response = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP legacy SSE server did not answer ${method} within ${this.timeoutMs}ms.`));
      }, this.timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
    await this.post(payload);
    const message = await response;
    throwIfRpcError(message, `MCP legacy SSE request ${method} failed.`);
    return message;
  }

  async notify(method: string, params: JsonObject = {}): Promise<void> {
    await this.ensureConnected();
    await this.post({ jsonrpc: "2.0", method, params });
  }

  close(): void {
    this.controller.abort();
    this.failAll(new Error("MCP legacy SSE connection closed."));
  }

  private async ensureConnected(): Promise<void> {
    if (this.endpoint !== null) return;
    this.connected ??= this.connect();
    await this.connected;
  }

  private async connect(): Promise<void> {
    const response = await fetch(this.server.url, {
      method: "GET",
      headers: { ...this.server.headers, Accept: "text/event-stream" },
      signal: this.controller.signal,
    });
    if (!response.ok || response.body === null) throw new Error(`MCP legacy SSE endpoint returned HTTP ${response.status}.`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const endpointReady = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("MCP legacy SSE endpoint did not announce a POST endpoint.")), this.timeoutMs);
      const readLoop = async (): Promise<void> => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) {
              this.failAll(new Error("MCP legacy SSE stream ended."));
              return;
            }
            this.receive(decoder.decode(value, { stream: true }));
            if (this.endpoint !== null) {
              clearTimeout(timer);
              resolve();
            }
          }
        } catch (err) {
          if (this.controller.signal.aborted) return;
          const error = err instanceof Error ? err : new Error(String(err));
          this.failAll(error);
          reject(error);
        }
      };
      void readLoop();
    });
    await endpointReady;
  }

  private receive(chunk: string): void {
    this.buffer += chunk;
    const lastBoundary = this.buffer.lastIndexOf("\n\n");
    if (lastBoundary < 0) return;
    const complete = this.buffer.slice(0, lastBoundary + 2);
    this.buffer = this.buffer.slice(lastBoundary + 2);
    for (const frame of parseSseFrames(complete)) this.handleFrame(frame);
  }

  private handleFrame(frame: { readonly event: string; readonly data: string }): void {
    if (frame.event === "endpoint") {
      this.endpoint = new URL(frame.data, this.server.url).toString();
      return;
    }
    if (frame.event !== "message") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(frame.data);
    } catch {
      this.failAll(new Error("MCP legacy SSE server sent invalid JSON."));
      return;
    }
    if (!isObject(parsed) || typeof parsed["id"] !== "number") return;
    const id = parsed["id"];
    const pending = this.pending.get(id);
    if (pending === undefined) return;
    this.pending.delete(id);
    if (isObject(parsed["error"])) pending.reject(new Error(shortText(parsed["error"]["message"]) || `MCP request ${id} failed.`));
    else pending.resolve(parsed);
  }

  private async post(payload: JsonObject): Promise<void> {
    if (this.endpoint === null) throw new Error("MCP legacy SSE POST endpoint is not ready.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        headers: { ...this.server.headers, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!response.ok && response.status !== 202) {
        const text = await response.text();
        throw new Error(`MCP legacy SSE POST returned HTTP ${response.status}: ${shortText(text)}`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw new Error(`MCP legacy SSE POST did not finish within ${this.timeoutMs}ms.`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private failAll(err: Error): void {
    for (const pending of this.pending.values()) pending.reject(err);
    this.pending.clear();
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

async function initializeHttpClient(server: McpHttpServerSpec, timeoutMs: number): Promise<{ readonly client: McpJsonRpcClient; readonly initialized: unknown }> {
  const streamable = new McpHttpClient(server, timeoutMs);
  try {
    const initialized = await initializeClient(streamable, MCP_PROTOCOL_VERSION);
    return { client: streamable, initialized };
  } catch {
    const legacy = new McpLegacySseClient(server, timeoutMs);
    const initialized = await initializeClient(legacy, "2024-11-05");
    return { client: legacy, initialized };
  }
}

async function initializeClient(client: McpJsonRpcClient, protocolVersion: string): Promise<unknown> {
  const initialized = await client.request("initialize", {
    protocolVersion,
    capabilities: {},
    clientInfo: { name: "Wotann", version: "0.1" },
  });
  await client.notify("notifications/initialized");
  return initialized;
}

async function probeMcpHttpServerTools(
  server: McpHttpServerSpec,
  opts: McpToolsProbeOptions = {},
): Promise<McpToolsProbeResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { client, initialized } = await initializeHttpClient(server, timeoutMs);
  try {
    const listed = await client.request("tools/list");
    const allTools = toolsOf(listed);
    return {
      serverName: server.name,
      serverInfo: serverInfoOf(initialized),
      tools: allTools.slice(0, MAX_TOOLS),
      truncated: allTools.length > MAX_TOOLS,
    };
  } finally {
    client.close?.();
  }
}

async function callMcpHttpServerTool(
  server: McpHttpServerSpec,
  toolName: string,
  toolArguments: JsonObject,
  opts: McpToolsProbeOptions = {},
): Promise<McpToolCallResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { client, initialized } = await initializeHttpClient(server, timeoutMs);
  try {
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
  } finally {
    client.close?.();
  }
}
