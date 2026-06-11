import { randomUUID } from "node:crypto";
import type { ImageInput, Risk, TextAttachment, ToolCall } from "../core/types";
import type { Json } from "../shared/json";
import { highStakesHumanLoopReason } from "../access/human-loop";
import type { RuntimeServices } from "../runtime/services";

type TurnClientMetadata = NonNullable<RuntimeServices["client"]>;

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
  /**
   * Ask the user a question mid-turn and wait for their typed/tapped answer (the `ask_question` tool
   * calls this). Parks like an approval - publishes a `question_request`, races the client's reply
   * against the turn's abort signal and a timeout - but resolves to the answer TEXT, or null if the
   * user never answered (timed out, dismissed, or the turn was cancelled).
   */
  readonly ask: (question: string, options: readonly string[]) => Promise<string | null>;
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
  readonly humanLoopReason: string | null;
}

/**
 * A question the agent asked that is currently parked, waiting for the user's answer. Kept (like a
 * parked approval) so a client can show "what needs me right now?" across every session - the agent
 * asked something and is still waiting, even if the user has closed the conversation it asked in.
 */
export interface QuestionInfo {
  readonly sessionId: string;
  readonly turnId: string;
  readonly callId: string;
  readonly question: string;
  readonly options: readonly string[];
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
  /** Subscribe a sink to a session's events. Returns an unsubscribe function. When `sinceSeq` is
   * given (a client that dropped and is reconnecting), first replay every buffered frame newer than
   * it - so a phone that backgrounded mid-turn, or a Mac that slept, catches the deltas and the
   * in-flight approval it missed instead of resuming blind - then attach to the live stream. */
  subscribe(sessionId: string, sink: EventSink, sinceSeq?: number): () => void;
  /** Fan one named event out to every subscriber of a session. Each frame gets a monotonically
   * increasing per-session `seq` (carried in its data) and is kept in a bounded ring buffer so a
   * reconnecting client can replay the gap via `subscribe(..., sinceSeq)`. */
  publish(sessionId: string, event: string, data: unknown): void;
  /** Start a turn for a session; returns the callbacks + signal to feed `runTurn`. A turnId may be
   * supplied (for a turn that was queued - so its id is stable from enqueue to run); else one is made. */
  begin(sessionId: string, turnId?: string): TurnWiring;
  /** Settle a parked approval by callId. Returns whether one was waiting. */
  resolveApproval(callId: string, approved: boolean): boolean;
  /** Every approval currently parked, across all sessions (for the Needs-you surface). */
  pendingApprovals(): readonly ApprovalInfo[];
  /** Settle a parked question by callId with the user's answer. Returns whether one was waiting. */
  resolveQuestion(callId: string, answer: string): boolean;
  /** Every question the agent is currently waiting on, across all sessions (for the Needs-you surface). */
  pendingQuestions(): readonly QuestionInfo[];
  /** Abort a session's active turn (and deny any approval it is parked on). Returns whether one was active. */
  cancel(sessionId: string): boolean;
  /** Whether a turn is in progress for a session. */
  isActive(sessionId: string): boolean;
  /** Queue a message to run after the current turn (chat-like); returns its (stable) turnId. An open
   * Canvas document id rides along so a revision queued while busy still edits the open document. */
  enqueue(
    sessionId: string,
    text: string,
    artifactId?: string,
    images?: readonly ImageInput[],
    attachments?: readonly TextAttachment[],
    client?: TurnClientMetadata,
  ): string;
  /** Pull the next queued message for a session, or null if none. */
  dequeue(
    sessionId: string,
  ): {
    readonly turnId: string;
    readonly text: string;
    readonly artifactId?: string;
    readonly images?: readonly ImageInput[];
    readonly attachments?: readonly TextAttachment[];
    readonly client?: TurnClientMetadata;
  } | null;
  /** Release a session's active-turn slot once the turn has settled. */
  end(sessionId: string): void;
}

// Long enough for a human to read a preview and decide, short enough that a client which vanished
// mid-approval can never wedge a session forever. Override per-hub for tests.
const DEFAULT_APPROVAL_TIMEOUT_MS = 300_000;
// How much to remember per session for reconnect-replay, and how many sessions to keep buffers for.
// Both bounded on purpose (scaling): memory is at most maxSessions * bufferPerSession small frames,
// regardless of how long the daemon runs or how many conversations pass through it. A reconnect that
// falls outside the window simply falls back to the durable session log (session.history).
const DEFAULT_BUFFER_PER_SESSION = 256;
const DEFAULT_MAX_BUFFERED_SESSIONS = 128;

interface BufferedFrame {
  readonly seq: number;
  readonly event: string;
  readonly data: unknown;
}

/** Attach the per-session seq to a frame's data so the client can track where it is and ask to
 * resume from there. Frame payloads are always objects in practice; anything else is wrapped. */
function withSeq(data: unknown, seq: number): unknown {
  if (typeof data === "object" && data !== null && !Array.isArray(data)) {
    return { ...(data as Record<string, unknown>), seq };
  }
  return { value: data, seq };
}

export function createTurnHub(opts?: {
  readonly approvalTimeoutMs?: number;
  readonly bufferPerSession?: number;
  readonly maxSessions?: number;
}): TurnHub {
  const approvalTimeoutMs = opts?.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;
  const bufferPerSession = opts?.bufferPerSession ?? DEFAULT_BUFFER_PER_SESSION;
  const maxSessions = opts?.maxSessions ?? DEFAULT_MAX_BUFFERED_SESSIONS;
  const subscribers = new Map<string, Set<EventSink>>();
  const pending = new Map<string, (approved: boolean) => void>();
  const pendingInfo = new Map<string, ApprovalInfo>();
  const pendingQuestion = new Map<string, (answer: string | null) => void>();
  const pendingQuestionInfo = new Map<string, QuestionInfo>();
  const active = new Map<string, AbortController>();
  const queues = new Map<
    string,
    Array<{
      turnId: string;
      text: string;
      artifactId?: string;
      images?: readonly ImageInput[];
      attachments?: readonly TextAttachment[];
    }>
  >();
  // Per-session replay state: a monotonic seq and a bounded ring of recent frames. The Map is itself
  // bounded (LRU) - re-inserting on publish keeps active sessions at the end, so the oldest idle one
  // is evicted first when over budget.
  const channels = new Map<string, { seq: number; buffer: BufferedFrame[] }>();

  const channelFor = (sessionId: string): { seq: number; buffer: BufferedFrame[] } => {
    const existing = channels.get(sessionId);
    if (existing) {
      channels.delete(sessionId);
      channels.set(sessionId, existing); // move to most-recently-used
      return existing;
    }
    const created = { seq: 0, buffer: [] as BufferedFrame[] };
    channels.set(sessionId, created);
    while (channels.size > maxSessions) {
      const oldest = channels.keys().next().value;
      if (oldest === undefined) break;
      channels.delete(oldest);
    }
    return created;
  };

  const publish = (sessionId: string, event: string, data: unknown): void => {
    // Always seq + buffer, even with no live subscriber: a client that dropped mid-turn must be able
    // to replay what it missed when it reconnects.
    const channel = channelFor(sessionId);
    channel.seq += 1;
    const framed = withSeq(data, channel.seq);
    channel.buffer.push({ seq: channel.seq, event, data: framed });
    if (channel.buffer.length > bufferPerSession) channel.buffer.shift();
    const sinks = subscribers.get(sessionId);
    if (sinks) for (const sink of sinks) sink.send(event, framed);
  };

  const subscribe = (sessionId: string, sink: EventSink, sinceSeq?: number): (() => void) => {
    if (sinceSeq !== undefined) {
      const channel = channels.get(sessionId);
      if (channel) for (const frame of channel.buffer) if (frame.seq > sinceSeq) sink.send(frame.event, frame.data);
    }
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
        const humanLoopReason = highStakesHumanLoopReason(call);
        pending.set(call.id, finish);
        pendingInfo.set(call.id, {
          sessionId,
          turnId,
          callId: call.id,
          name: call.name,
          risk,
          arguments: call.arguments,
          humanLoopReason,
        });
        signal.addEventListener("abort", onAbort);
        publish(sessionId, "approval_request", {
          turnId,
          callId: call.id,
          name: call.name,
          risk,
          arguments: call.arguments,
          ...(humanLoopReason !== null ? { humanLoopReason } : {}),
        });
      });

    // The sibling of `approve`, but for a free-text answer: park the question, publish a
    // `question_request` for whatever client is watching, and race the user's reply against the
    // turn's abort signal and the timeout. Resolves to the answer, or null when no answer comes
    // (a vanished or silent client can never wedge the turn).
    const ask = (question: string, options: readonly string[]): Promise<string | null> =>
      new Promise<string | null>((resolve) => {
        if (signal.aborted) {
          resolve(null); // already cancelled - do not ask
          return;
        }
        const callId = randomUUID();
        let settled = false;
        let timer: ReturnType<typeof setTimeout>;
        const finish = (answer: string | null): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          pendingQuestion.delete(callId);
          pendingQuestionInfo.delete(callId);
          signal.removeEventListener("abort", onAbort);
          resolve(answer);
        };
        const onAbort = (): void => finish(null); // cancel while awaiting an answer -> null + unwind
        timer = setTimeout(() => finish(null), approvalTimeoutMs);
        pendingQuestion.set(callId, finish);
        pendingQuestionInfo.set(callId, { sessionId, turnId, callId, question, options });
        signal.addEventListener("abort", onAbort);
        publish(sessionId, "question_request", { turnId, callId, question, options });
      });

    return {
      turnId,
      onEvent: (kind, data) => publish(sessionId, "event", { turnId, kind, data }),
      onDelta: (text) => publish(sessionId, "delta", { turnId, text }),
      approve,
      ask,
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

  const resolveQuestion = (callId: string, answer: string): boolean => {
    const settle = pendingQuestion.get(callId);
    if (!settle) return false;
    settle(answer);
    return true;
  };

  const pendingQuestions = (): readonly QuestionInfo[] => Array.from(pendingQuestionInfo.values());

  const cancel = (sessionId: string): boolean => {
    const aborter = active.get(sessionId);
    if (!aborter) return false;
    aborter.abort(); // fires the abort listener on any parked approval -> denies it -> turn unwinds
    return true;
  };

  const isActive = (sessionId: string): boolean => active.has(sessionId);

  const enqueue = (
    sessionId: string,
    text: string,
    artifactId?: string,
    images?: readonly ImageInput[],
    attachments?: readonly TextAttachment[],
    client?: TurnClientMetadata,
  ): string => {
    const turnId = randomUUID();
    const q = queues.get(sessionId) ?? [];
    q.push({
      turnId,
      text,
      ...(artifactId !== undefined ? { artifactId } : {}),
      ...(images !== undefined && images.length > 0 ? { images } : {}),
      ...(attachments !== undefined && attachments.length > 0 ? { attachments } : {}),
      ...(client !== undefined ? { client } : {}),
    });
    queues.set(sessionId, q);
    return turnId;
  };

  const dequeue = (
    sessionId: string,
  ): {
    readonly turnId: string;
    readonly text: string;
    readonly artifactId?: string;
    readonly images?: readonly ImageInput[];
    readonly attachments?: readonly TextAttachment[];
    readonly client?: TurnClientMetadata;
  } | null => {
    const q = queues.get(sessionId);
    const next = q?.shift() ?? null;
    if (q && q.length === 0) queues.delete(sessionId);
    return next;
  };

  const end = (sessionId: string): void => {
    active.delete(sessionId);
  };

  return {
    subscribe,
    publish,
    begin,
    resolveApproval,
    pendingApprovals,
    resolveQuestion,
    pendingQuestions,
    cancel,
    isActive,
    enqueue,
    dequeue,
    end,
  };
}
