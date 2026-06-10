import { randomInt } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface BridgeManagerConfig {
  readonly binPath?: string;
  readonly baseUrl: string;
  readonly tokenPath: string;
  readonly keyPath: string;
  readonly devicesPath: string;
  readonly pairingCodePath: string;
  readonly nodePath: string;
}

export interface BridgeStatus {
  readonly configured: boolean;
  readonly running: boolean;
  readonly nodeId: string | null;
  readonly pairingCode: string | null;
  readonly devicesPath: string;
  readonly unavailable: string | null;
  readonly restarts: number;
  readonly pid: number | null;
}

const PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function normalizePairingCode(text: string): string | null {
  const normalized = text.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return normalized.length >= 6 ? normalized : null;
}

async function ensurePairingCode(path: string): Promise<string> {
  try {
    const existing = normalizePairingCode(await readFile(path, "utf8"));
    if (existing !== null) return existing;
  } catch {
    // Missing or unreadable means regenerate below. Pairing codes are short-lived owner-visible secrets.
  }
  let code = "";
  for (let i = 0; i < 8; i += 1) {
    code += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${code}\n`, { mode: 0o600 });
  await chmod(path, 0o600).catch(() => undefined);
  return code;
}

async function readPairingCode(path: string): Promise<string | null> {
  try {
    return normalizePairingCode(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

async function drainText(stream: ReadableStream<Uint8Array> | null, onText: (text: string) => void): Promise<void> {
  if (stream === null) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      onText(decoder.decode(chunk.value, { stream: true }));
    }
    const rest = decoder.decode();
    if (rest.length > 0) onText(rest);
  } catch {
    // Process shutdown can close the stream while the manager is stopping; status carries the process state.
  } finally {
    reader.releaseLock();
  }
}

function readableStreamOrNull(value: unknown): ReadableStream<Uint8Array> | null {
  if (value === null || typeof value !== "object") return null;
  return "getReader" in value ? value as ReadableStream<Uint8Array> : null;
}

export class BridgeManager {
  private proc: ReturnType<typeof Bun.spawn> | null = null;
  private nodeId: string | null = null;
  private pairingCode: string | null = null;
  private unavailable: string | null = null;
  private started = false;
  private stopping = false;
  private restarts = 0;
  private lastStart = 0;
  private stdoutBuffer = "";

  constructor(private readonly config: BridgeManagerConfig) {}

  status(): BridgeStatus {
    return {
      configured: this.config.binPath !== undefined,
      running: this.proc !== null && this.nodeId !== null,
      nodeId: this.nodeId,
      pairingCode: this.pairingCode,
      devicesPath: this.config.devicesPath,
      unavailable: this.unavailable,
      restarts: this.restarts,
      pid: this.proc?.pid ?? null,
    };
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.stopping = false;
    await this.spawn();
  }

  async restart(): Promise<BridgeStatus> {
    this.stop();
    this.started = true;
    this.stopping = false;
    this.restarts = 0;
    await this.spawn();
    return this.status();
  }

  stop(): void {
    this.stopping = true;
    this.started = false;
    this.proc?.kill();
    this.proc = null;
    this.nodeId = null;
  }

  private async spawn(): Promise<void> {
    if (!this.started || this.proc !== null) return;
    if (this.config.binPath === undefined) {
      this.unavailable = "The phone bridge is not configured for this daemon.";
      return;
    }
    this.pairingCode = await ensurePairingCode(this.config.pairingCodePath);
    this.stdoutBuffer = "";
    this.lastStart = Date.now();
    let proc: ReturnType<typeof Bun.spawn>;
    try {
      proc = Bun.spawn([
        this.config.binPath,
        this.config.baseUrl,
        this.config.tokenPath,
        this.config.keyPath,
        this.config.devicesPath,
        this.config.pairingCodePath,
      ], {
        stdout: "pipe",
        stderr: "pipe",
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.unavailable = `Could not start the phone bridge: ${message}`;
      return;
    }
    this.proc = proc;
    this.unavailable = null;
    void drainText(readableStreamOrNull(proc.stdout), (text) => this.captureStdout(text));
    void drainText(readableStreamOrNull(proc.stderr), (text) => {
      const trimmed = text.trim();
      // Stderr is user-facing status only until the node id proves a healthy start; after that it
      // is just logging and must not flip a running bridge to a scary "unavailable".
      if (trimmed.length > 0 && this.nodeId === null) this.unavailable = trimmed.slice(0, 240);
    });
    void proc.exited.then(() => this.handleExit(proc));
  }

  private captureStdout(text: string): void {
    if (this.nodeId !== null) return;
    this.stdoutBuffer += text;
    const newline = this.stdoutBuffer.indexOf("\n");
    if (newline === -1) return;
    const id = this.stdoutBuffer.slice(0, newline).trim();
    if (id.length === 0) return;
    this.nodeId = id;
    void mkdir(dirname(this.config.nodePath), { recursive: true })
      .then(() => writeFile(this.config.nodePath, `${id}\n`, { mode: 0o600 }))
      .then(() => chmod(this.config.nodePath, 0o600).catch(() => undefined))
      .catch(() => undefined);
  }

  private handleExit(proc: ReturnType<typeof Bun.spawn>): void {
    if (this.proc !== proc) return;
    this.proc = null;
    this.nodeId = null;
    if (!this.started || this.stopping) return;
    if (Date.now() - this.lastStart > 30_000) this.restarts = 0;
    this.restarts += 1;
    if (this.restarts > 5) {
      this.unavailable = "The phone bridge keeps stopping. Restart Wotann to try again.";
      return;
    }
    const delayMs = Math.min(2 ** (this.restarts - 1), 30) * 1000;
    const timer = setTimeout(() => {
      void this.spawn();
    }, delayMs);
    timer.unref?.();
  }

  async refreshPairingCode(): Promise<string | null> {
    const fresh = await readPairingCode(this.config.pairingCodePath);
    // A torn read mid-rotation must not blank a code we already hold; keep the last good one.
    if (fresh !== null) this.pairingCode = fresh;
    return this.pairingCode;
  }
}

export function createBridgeManager(config: BridgeManagerConfig): BridgeManager {
  return new BridgeManager(config);
}
