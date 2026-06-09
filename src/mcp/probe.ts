import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

import type { Json } from "../shared/json";
import type { McpServerLaunchSpec } from "./discovery";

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
}

const DEFAULT_TIMEOUT_MS = 5_000;
const MAX_TOOLS = 40;
const MAX_DESCRIPTION = 280;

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

export async function probeMcpServerTools(
  server: McpServerLaunchSpec,
  opts: McpToolsProbeOptions = {},
): Promise<McpToolsProbeResult> {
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
