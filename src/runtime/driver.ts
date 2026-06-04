import { randomUUID } from "node:crypto";
import { reduce } from "../core/loop";
import { initialState } from "../core/state";
import type { AgentEvent } from "../core/events";
import type { NextStep } from "../core/next-step";
import type { ModelResponse, Risk } from "../core/types";
import { appendEvent, readEvents } from "../sessions/store";
import { ProviderAuthError } from "../providers/errors";
import type { Json } from "../shared/json";
import { conversationFromEvents } from "./history";
import { toToolSchemas } from "./tool-schema";
import { retriesFor, backoffMs } from "./retry";
import { buildVerifyMessages, parseVerdict, clip } from "./verify";
import type { Verdict, VerifyAction } from "./verify";
import type { RuntimeServices } from "./services";

export interface TurnResult {
  readonly ok: boolean;
  readonly reply: string;
  readonly steps: number;
  /** Set when the turn ended in an error, so a client can react (e.g. re-login on "auth"). */
  readonly errorKind?: "auth" | "model";
  /** Present when second-model verification ran (turns that used tools, with verify enabled). */
  readonly verdict?: Verdict;
  /** True when the kill switch (AbortSignal) halted the turn rather than it completing. */
  readonly stopped?: boolean;
}

// High backstop against a genuine infinite loop (a bug, not a real task). Tool
// calls are NOT limited; only model round-trips count. Override with AGENT_MAX_MODEL_CALLS.
const DEFAULT_MAX_MODEL_CALLS = 100;

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run one full turn: feed the user message into the pure reducer, then interpret
 * each `NextStep` it returns by performing the corresponding I/O - calling the
 * model, running tools (with risk-gated approval), and appending every step to
 * the session log - until the turn responds, finishes, errors, or hits the step
 * cap. Honest by construction: model and tool failures become results, never
 * silent successes.
 */
export async function runTurn(
  services: RuntimeServices,
  sessionId: string,
  userText: string,
): Promise<TurnResult> {
  const maxModelCalls = services.maxModelCalls ?? DEFAULT_MAX_MODEL_CALLS;
  const approve = services.approve ?? (() => false); // default deny: consent is required, not assumed
  // Turn an off-allowlist site into a consent prompt instead of a dead end: the browser tool calls
  // this, and on a yes the host is granted for the session. Routed through the same approval wire.
  const confirmSiteAccess = (host: string): Promise<boolean> =>
    Promise.resolve(approve({ id: randomUUID(), name: "open_website", arguments: { host } }, "caution"));
  const toolSchemas = toToolSchemas(services.registry.list());

  const log = async (kind: string, data: Json): Promise<void> => {
    await appendEvent(services.sessionsDir, sessionId, { kind, data });
    services.onEvent?.(kind, data);
  };

  // Backstop capture: at turn's end, deterministically save any durable fact the user
  // stated (e.g. an explicit "remember ...") that the model may not have saved itself.
  // Logged like any other step - never a silent write.
  const captureMemories = async (): Promise<void> => {
    const memory = services.memory;
    const capture = services.captureMemory;
    if (memory === undefined || capture === undefined) return;
    for (const candidate of capture(userText)) {
      const saved = memory.remember({ ...candidate, source: sessionId });
      await log("memory_captured", { id: saved.id, kind: saved.kind, text: saved.text });
    }
  };

  // What the agent actually did this turn - the evidence the optional verifier checks against.
  const actions: VerifyAction[] = [];

  // Anti-silent-failure: a second model checks the final answer against the actions taken,
  // surfacing a confidence verdict. Runs only when verify is enabled and tools were used. A
  // verifier failure is reported as `unverified` - never a false "verified".
  const runVerification = async (answer: string): Promise<Verdict | undefined> => {
    if (services.verify !== true || actions.length === 0) return undefined;
    try {
      const response = await services.provider.complete(
        { messages: buildVerifyMessages(userText, actions, answer), tools: [] },
        services.signal ? { signal: services.signal } : undefined,
      );
      const verdict = parseVerdict(response.content);
      await log("verification", { verdict: verdict.verdict, confidence: verdict.confidence, note: verdict.note });
      return verdict;
    } catch (err) {
      const note = `the verifier could not run: ${errMessage(err)}`;
      await log("verification", { verdict: "unverified", confidence: "low", note });
      return { verdict: "unverified", confidence: "low", note };
    }
  };

  // The system prompt may be composed per-turn (persona + memory recalled for this
  // message); otherwise fall back to the static one. The pure core sees only the result.
  const systemPrompt = services.composeSystemPrompt
    ? await services.composeSystemPrompt(userText)
    : services.systemPrompt;
  // Replay the session's earlier turns so the model has the conversation's context. Without this a
  // turn started blank and the agent forgot what was just said ("do the same" had no referent). The
  // append-only log is the source of truth; we read it back as a clean user/assistant transcript.
  const history = conversationFromEvents(await readEvents(services.sessionsDir, sessionId));
  let state = initialState(systemPrompt, history);
  await log("user_message", { text: userText });

  let transition = reduce(state, { type: "user_message", text: userText });
  state = transition.state;
  let next: NextStep = transition.next;

  // The kill switch: returned to the caller so it can clean up (close the browser, report
  // what was done) instead of being hard-killed mid-action.
  const stopped = (reason: string): Promise<TurnResult> =>
    log("stopped", { reason }).then(() => ({ ok: false, reply: "Stopped at your request.", steps, stopped: true }));

  let steps = 0;
  let modelCalls = 0;
  for (;;) {
    if (services.signal?.aborted) return stopped("kill switch");
    steps += 1;
    const step = next;
    switch (step.type) {
      case "call_model": {
        modelCalls += 1;
        if (modelCalls > maxModelCalls) {
          await log("error", { message: "max model calls exceeded", maxModelCalls });
          return {
            ok: false,
            reply: `I stopped after ${maxModelCalls} model calls (a safety backstop against runaway loops). Raise it with AGENT_MAX_MODEL_CALLS, or narrow the question.`,
            steps,
          };
        }
        // Intelligently retry transient model failures (5xx, 429, network) with backoff;
        // never retry auth or 4xx errors - the request itself is the problem there.
        let response: ModelResponse;
        for (let attempt = 0; ; attempt++) {
          try {
            response = await services.provider.complete(
              { messages: step.messages, tools: toolSchemas },
              { onDelta: services.onDelta, ...(services.signal ? { signal: services.signal } : {}) },
            );
            break;
          } catch (err) {
            if (services.signal?.aborted) return stopped("kill switch (during model call)");
            const message = errMessage(err);
            const maxRetries = retriesFor(err);
            if (attempt >= maxRetries) {
              await log("error", { message });
              const errorKind = err instanceof ProviderAuthError ? "auth" : "model";
              return { ok: false, reply: `I hit an error reaching the model: ${message}`, steps, errorKind };
            }
            await log("retry", { attempt: attempt + 1, of: maxRetries, message });
            await sleep(backoffMs(attempt + 1));
          }
        }
        const risks: Record<string, Risk> = {};
        for (const call of response.toolCalls) {
          risks[call.id] = services.registry.riskOf(call.name);
        }
        await log("model_response", {
          content: response.content,
          toolCalls: response.toolCalls.map((c) => ({
            id: c.id,
            name: c.name,
            arguments: c.arguments,
          })),
        });
        const event: AgentEvent = { type: "model_response", response, risks };
        transition = reduce(state, event);
        state = transition.state;
        next = transition.next;
        break;
      }

      case "call_tool": {
        await log("tool_call", {
          id: step.call.id,
          name: step.call.name,
          arguments: step.call.arguments,
        });
        const tool = services.registry.get(step.call.name);
        const result = tool
          ? await tool.invoke(step.call.arguments, {
              root: services.workspaceRoot,
              memory: services.memory,
              sessionId,
              browser: services.browserFor?.(sessionId) ?? services.browser,
              allowlist: services.browserAllowlist,
              confirmSiteAccess,
            })
          : { ok: false, content: `unknown tool: ${step.call.name}` };
        await log("tool_result", {
          id: step.call.id,
          ok: result.ok,
          content: result.content,
          data: result.data ?? null,
        });
        // Give the verifier real evidence. A page read puts its structural outline up top and
        // its visible TEXT at the bottom, so weight the tail heavily - that's where the actual
        // content (the thing the answer is judged against) lives.
        actions.push({ name: step.call.name, ok: result.ok, detail: clip(result.content, 1000, 8000) });
        transition = reduce(state, {
          type: "tool_result",
          callId: step.call.id,
          toolName: step.call.name,
          ok: result.ok,
          content: result.content,
        });
        state = transition.state;
        next = transition.next;
        break;
      }

      case "await_approval": {
        const decision = (await approve(step.call, step.risk)) ? "approve" : "deny";
        await log("approval", { id: step.call.id, risk: step.risk, decision });
        transition = reduce(state, { type: "approval", callId: step.call.id, decision });
        state = transition.state;
        next = transition.next;
        break;
      }

      case "respond": {
        await log("assistant_message", { text: step.text });
        await captureMemories();
        const verdict = await runVerification(step.text);
        return { ok: true, reply: step.text, steps, ...(verdict ? { verdict } : {}) };
      }

      case "done": {
        await log("done", { reason: step.reason });
        await captureMemories();
        return { ok: true, reply: "", steps };
      }

      default: {
        const exhaustive: never = step;
        throw new Error(`unhandled step ${JSON.stringify(exhaustive)}`);
      }
    }
  }
}
