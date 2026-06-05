import { randomUUID } from "node:crypto";
import type { Risk, ToolCall } from "../core/types";
import type { Json } from "../shared/json";

/**
 * A live one-directional sink the hub fans events to - kept transport-neutral on purpose
 * so the RPC layer never depends on a concrete transport. The daemon's SSE stream provides
 * one (structurally); a future WebSocket or stdio transport could provide another.
 */
export interface EventSink {
  send(event: string, data: unknown): void;
  close(): void;
}

/**
 * Everything a running turn needs wired to the channel: the live callbacks the driver
 * pushes through, plus the kill-switch signal. `begin` returns this; `chat.send` spreads
 * it into `runTurn` exactly the way `cli/chat.ts` spreads its own callbacks.
 */
export interface TurnWiring {
  readonly turnId: string;
  readonly onEvent: (kind: string, data: Json) => void;
  readonly onDelta: (text: string) => void;
  readonly approve: (call: ToolCall, risk: Risk) => Promise<boolean>;
  readonly signal: AbortSignal;
}

/**
 * A consent request that is currently parked, waiting for the user. The hub keeps these so a
 * client can ask "what needs me right now?" across every session (the Needs-you surface), not
 * only catch the live `approval_request` frame on the one channel it happens to be watching.
 */
export interface ApprovalInfo {
  readonly sessionId: string;
  readonly turnId: string;
  readonly callId: string;
  readonly name: string;
  readonly risk: Risk;
  readonly arguments: Json;
}

/**
 * The per-session event hub: the small piece of state that lets one running turn span
 * three separate RPC interactions - the event subscription (subscribe/publish), the
 * `chat.approve` reply (resolveApproval), and the `chat.cancel` request (cancel).
 *
 * Consent is made kill-switch-aware here, not in the pure core: a turn parked in
 * `await approve(...)` is invisible to the driver's loop-top abort check, so `approve`
 * races the client's reply against the turn's abort signal and denies on abort. That is
 * what lets `cancel` unwind a turn that is waiting for consent.
 */
export interface TurnHub {
  /** Subscribe a sink to a session's events. Returns an unsubscribe function. */
  subscribe(sessionId: string, sink: EventSink): () => void;
  /** Fan one named event out to every subscriber of a session. */
  publish(sessionId: string, event: string, data: unknown): void;
  /** Start a turn for a session; returns the callbacks + signal to feed `runTurn`. A turnId may be
   * supplied (for a turn that was queued - so its id is stable from enqueue to run); else one is made. */
  begin(sessionId: string, turnId?: string): TurnWiring;
  /** Settle a parked approval by callId. Returns whether one was waiting. */
  resolveApproval(callId: string, approved: boolean): boolean;
  /** Every approval currently parked, across all sessions (for the Needs-you surface). */
  pendingApprovals(): readonly ApprovalInfo[];
  /** Abort a session's active turn (and deny any approval it is parked on). Returns whether one was active. */
  cancel(sessionId: string): boolean;
  /** Whether a turn is in progress for a session. */
  isActive(sessionId: string): boolean;
  /** Queue a message to run after the current turn (chat-like); returns its (stable) turnId. An open
   * Canvas document id rides along so a revision queued while busy still edits the open document. */
  enqueue(sessionId: string, text: string, artifactId?: string): string;
  /** Pull the next queued message for a session, or null if none. */
  dequeue(sessionId: string): { readonly turnId: string; readonly text: string; readonly artifactId?: string } | null;
  /** Release a session's active-turn slot once the turn has settled. */
  end(sessionId: string): void;
}

// Long enough for a human to read a preview and decide, short enough that a client which vanished
// mid-approval can never wedge a session forever. Override per-hub for tests.
const DEFAULT_APPROVAL_TIMEOUT_MS = 300_000;

export function createTurnHub(opts?: { readonly approvalTimeoutMs?: number }): TurnHub {
  const approvalTimeoutMs = opts?.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;
  const subscribers = new Map<string, Set<EventSink>>();
  const pending = new Map<string, (approved: boolean) => void>();
  const pendingInfo = new Map<string, ApprovalInfo>();
  const active = new Map<string, AbortController>();
  const queues = new Map<string, Array<{ turnId: string; text: string; artifactId?: string }>>();

  const publish = (sessionId: string, event: string, data: unknown): void => {
    const sinks = subscribers.get(sessionId);
    if (!sinks) return;
    for (const sink of sinks) sink.send(event, data);
  };

  const subscribe = (sessionId: string, sink: EventSink): (() => void) => {
    let set = subscribers.get(sessionId);
    if (!set) {
      set = new Set<EventSink>();
      subscribers.set(sessionId, set);
    }
    set.add(sink);
    return () => {
      const current = subscribers.get(sessionId);
      if (!current) return;
      current.delete(sink);
      if (current.size === 0) subscribers.delete(sessionId);
    };
  };

  const begin = (sessionId: string, turnId: string = randomUUID()): TurnWiring => {
    const aborter = new AbortController();
    active.set(sessionId, aborter);
    const { signal } = aborter;

    const approve = (call: ToolCall, risk: Risk): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        if (signal.aborted) {
          resolve(false); // already cancelled - deny without asking
          return;
        }
        let settled = false;
        let timer: ReturnType<typeof setTimeout>;
        const finish = (approved: boolean): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          pending.delete(call.id);
          pendingInfo.delete(call.id);
          signal.removeEventListener("abort", onAbort);
          resolve(approved);
        };
        const onAbort = (): void => finish(false); // cancel while awaiting consent -> deny + unwind
        timer = setTimeout(() => finish(false), approvalTimeoutMs); // a vanished client can't wedge the turn
        pending.set(call.id, finish);
        pendingInfo.set(call.id, { sessionId, turnId, callId: call.id, name: call.name, risk, arguments: call.arguments });
        signal.addEventListener("abort", onAbort);
        publish(sessionId, "approval_request", { turnId, callId: call.id, name: call.name, risk, arguments: call.arguments });
      });

    return {
      turnId,
      onEvent: (kind, data) => publish(sessionId, "event", { turnId, kind, data }),
      onDelta: (text) => publish(sessionId, "delta", { turnId, text }),
      approve,
      signal,
    };
  };

  const resolveApproval = (callId: string, approved: boolean): boolean => {
    const settle = pending.get(callId);
    if (!settle) return false;
    settle(approved);
    return true;
  };

  const pendingApprovals = (): readonly ApprovalInfo[] => Array.from(pendingInfo.values());

  const cancel = (sessionId: string): boolean => {
    const aborter = active.get(sessionId);
    if (!aborter) return false;
    aborter.abort(); // fires the abort listener on any parked approval -> denies it -> turn unwinds
    return true;
  };

  const isActive = (sessionId: string): boolean => active.has(sessionId);

  const enqueue = (sessionId: string, text: string, artifactId?: string): string => {
    const turnId = randomUUID();
    const q = queues.get(sessionId) ?? [];
    q.push({ turnId, text, ...(artifactId !== undefined ? { artifactId } : {}) });
    queues.set(sessionId, q);
    return turnId;
  };

  const dequeue = (
    sessionId: string,
  ): { readonly turnId: string; readonly text: string; readonly artifactId?: string } | null => {
    const q = queues.get(sessionId);
    const next = q?.shift() ?? null;
    if (q && q.length === 0) queues.delete(sessionId);
    return next;
  };

  const end = (sessionId: string): void => {
    active.delete(sessionId);
  };

  return { subscribe, publish, begin, resolveApproval, pendingApprovals, cancel, isActive, enqueue, dequeue, end };
}
