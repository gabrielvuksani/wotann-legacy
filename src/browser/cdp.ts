/** The minimal socket surface CdpClient needs — satisfied by Bun's native WebSocket. */
export interface RawSocket {
  send(data: string): void;
  close(): void;
}

interface Pending {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface CdpMessage {
  readonly id?: number;
  readonly result?: unknown;
  readonly error?: { readonly message?: string };
  readonly method?: string;
  readonly params?: unknown;
  /** In flatten mode every event carries the target session it came from. */
  readonly sessionId?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * A tiny Chrome DevTools Protocol client over a WebSocket: send a command, get its
 * `result` back, correlated by id; CDP events (no id) are ignored. Zero dependency —
 * the real transport is Bun's native WebSocket, but the logic here (correlation,
 * timeouts, error mapping) is transport-agnostic and unit-tested with a fake socket.
 */
export class CdpClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly eventWaiters = new Map<string, Set<(arrived: boolean) => void>>();
  private readonly handlers = new Map<string, Set<(params: unknown, sessionId?: string) => void>>();

  constructor(
    private readonly socket: RawSocket,
    private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ) {}

  /** Feed a raw inbound message (the WebSocket payload). Safe against non-JSON/events. */
  receive(raw: string): void {
    let msg: CdpMessage;
    try {
      msg = JSON.parse(raw) as CdpMessage;
    } catch {
      return;
    }
    if (typeof msg.id !== "number") {
      if (typeof msg.method === "string") {
        this.fireEvent(msg.method); // one-shot waiters
        const hs = this.handlers.get(msg.method);
        if (hs !== undefined) for (const h of [...hs]) h(msg.params, msg.sessionId); // persistent handlers
      }
      return;
    }
    const p = this.pending.get(msg.id);
    if (p === undefined) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error !== undefined) p.reject(new Error(msg.error.message ?? "CDP error"));
    else p.resolve(msg.result);
  }

  /** Send a CDP command and resolve with its `result`. `sessionId` targets a page. */
  send<T = unknown>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP timeout: ${method}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId !== undefined ? { sessionId } : {}) }));
    });
  }

  /** Resolve true when a CDP event named `method` arrives, false on timeout. Never rejects (settle). */
  waitForEvent(method: string, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      let done = false;
      const finish = (arrived: boolean): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.eventWaiters.get(method)?.delete(finish);
        resolve(arrived);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      const set = this.eventWaiters.get(method) ?? new Set<(arrived: boolean) => void>();
      set.add(finish);
      this.eventWaiters.set(method, set);
    });
  }

  /**
   * Subscribe to a CDP event (persistent); the handler receives the event params and, in
   * flatten mode, the originating target's `sessionId` — so a handler can reply on the
   * exact session that emitted the event (e.g. continue/fail a paused request per-target).
   */
  on(method: string, handler: (params: unknown, sessionId?: string) => void): void {
    const set = this.handlers.get(method) ?? new Set<(params: unknown, sessionId?: string) => void>();
    set.add(handler);
    this.handlers.set(method, set);
  }

  private fireEvent(method: string): void {
    const set = this.eventWaiters.get(method);
    if (set === undefined) return;
    for (const finish of [...set]) finish(true);
  }

  /** Reject everything in flight (e.g. the socket closed under us). */
  fail(error: Error): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
    for (const set of this.eventWaiters.values()) for (const finish of [...set]) finish(false);
    this.eventWaiters.clear();
  }

  close(): void {
    this.fail(new Error("CDP connection closed"));
    this.socket.close();
  }
}
