import { randomUUID } from "node:crypto";
import { reduce } from "../core/loop";
import { initialState } from "../core/state";
import type { AgentEvent } from "../core/events";
import type { NextStep } from "../core/next-step";
import type { ImageInput, ModelResponse, PlannedCall, Risk, TextAttachment, ToolCall } from "../core/types";
import type { AgentState } from "../core/state";
import { appendEvent, readEvents } from "../sessions/store";
import type { SessionEvent } from "../sessions/types";
import { projectOfSession } from "../projects/assignment";
import { accessOfSession, approverFor, preapprovedRecipeScopeOfSession, toolAllowed, renderAccessNote } from "../access/level";
import { highStakesHumanLoopReason } from "../access/human-loop";
import { modelOfSession } from "../providers/selection";
import { DEFAULT_EFFORT } from "../providers/effort";
import { ProviderAuthError } from "../providers/errors";
import { unavailableProvider } from "../providers/unconfigured";
import { modelSupportsEffort, providerGroupName } from "../providers/catalog";
import { memoryPrivacyAllowsCapture, memoryPrivacyAllowsKindCapture, memoryPrivacyRequiresReview } from "../memory/privacy";
import type { CapturedMemory } from "../memory/capture";
import { syncRecallWordVectors } from "../memory/embedding";
import { selectPromptMemories } from "../memory/recall";
import type { Json } from "../shared/json";
import type { ModelProvider } from "../providers/types";
import type { ToolResult } from "../tools/types";
import { conversationFromEvents } from "./history";
import { credentialResolver } from "./resolve-credential";
import { runReadOnlySubagents } from "./subagents";
import { toToolSchemas } from "./tool-schema";
import { retriesFor, backoffMs, MAX_RESET_WAIT_MS } from "./retry";
import { providerErrorPayload, publicModelErrorReply } from "./model-errors";
import { buildVerifyMessages, parseVerdict, rateEvidence, shouldRerunVerification, clip } from "./verify";
import type { Verdict, VerifyAction } from "./verify";
import { resolveHonestReply, commitHonestyCorrection } from "./honesty-correction";
import type { RuntimeServices } from "./services";
import {
  IMAGE_DEPENDENT_TOOLS,
  imageSupportForTarget,
  imageTargetForTurn,
  renderImageCapabilityNote,
  unsupportedImageNote,
  withToolImagesForModel,
} from "./image-capability";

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
const MAX_REPEATED_TOOL_CALLS = 3;
// A loop can also spin with VARIED arguments while the world stays still - a scroll position
// that creeps, a query that rewords - so the exact-signature guard above is paired with an
// OUTCOME guard: the same tool returning byte-identical content this many times in a row is
// no progress, full stop. Legitimate scrolls, paginations, and fixed-then-retried commands
// all change the result text, so they never trip it.
const MAX_SAME_OUTCOME_RUNS = 5;

// One huge page read or command dump must not ride the live message list for the rest of the
// turn - that is the dominant token cost on long tool chains and eventually hard-fails the
// context window. The durable log and the UI keep the FULL text; only the model's working
// context gets the head+tail cut (tail-weighted: page reads put the visible text at the bottom).
const TOOL_CONTEXT_HEAD_CHARS = 6_000;
const TOOL_CONTEXT_TAIL_CHARS = 18_000;

// One model response often fans out several independent reads (read three files, list a
// directory, search twice). The longest HEAD run of pending calls that are safe AND whose
// tools opted in as order-independent (`parallelizable`) may overlap in wall-clock time; the
// cap keeps a burst of reads from stampeding the disk. The prefix stops at the first non-safe
// or non-opted-in call, so approval gates and ordering semantics stay exactly serial.
const MAX_PARALLEL_TOOLS = 8;

function parallelizableToolPrefix(
  pending: readonly PlannedCall[],
  registry: RuntimeServices["registry"],
): readonly PlannedCall[] {
  const prefix: PlannedCall[] = [];
  for (const planned of pending) {
    if (prefix.length >= MAX_PARALLEL_TOOLS || planned.risk !== "safe") break;
    if (registry.get(planned.call.name)?.parallelizable !== true) break;
    prefix.push(planned);
  }
  return prefix;
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function stableJson(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const object = value as { readonly [key: string]: Json };
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stableJson(object[key]!)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function toolCallSignature(call: ToolCall): string {
  return `${call.name}:${stableJson(call.arguments)}`;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function withUpdatedState(next: NextStep, state: AgentState): NextStep {
  return next.type === "call_model" ? { type: "call_model", messages: state.messages } : next;
}


/**
 * Append a project's standing instructions to the base system prompt when this session is filed
 * under a project (derived from its own log). The lookup is injected through services so the driver
 * stays testable and the prompt seam is one clean function. A loose chat (no project) returns the
 * base unchanged and never consults the resolver.
 */
async function withProjectContext(
  base: string | undefined,
  events: readonly SessionEvent[],
  services: RuntimeServices,
): Promise<string | undefined> {
  if (services.projectInstructionsFor === undefined) return base;
  const projectId = projectOfSession(events);
  if (projectId === null) return base;
  const block = await services.projectInstructionsFor(projectId);
  if (block === undefined || block.length === 0) return base;
  return base !== undefined && base.length > 0 ? `${base}\n\n${block}` : block;
}

/**
 * When the user has a document open in the Canvas, show its current content to the model and tell it
 * how to revise it (call update_artifact with the COMPLETE new text). Injected through services so the
 * driver stays decoupled from the artifact store. No open document, or no loader, leaves the prompt
 * unchanged - a normal turn looks exactly as it did before.
 */
async function withArtifactContext(
  base: string | undefined,
  activeArtifactId: string | undefined,
  services: RuntimeServices,
): Promise<string | undefined> {
  if (activeArtifactId === undefined || services.loadArtifact === undefined) return base;
  const artifact = await services.loadArtifact(activeArtifactId);
  if (artifact === null) return base;
  const block =
    `The user has a document open in the Canvas titled ${JSON.stringify(artifact.title)}. Its current ` +
    `content is between the markers below.\n\n<<<DOCUMENT\n${artifact.content}\nDOCUMENT>>>\n\n` +
    `If they ask you to revise, rewrite, shorten, lengthen, change the tone of, fix, or otherwise edit ` +
    `this document, call the update_artifact tool with the COMPLETE new document (the whole text, not a ` +
    `diff or a fragment) - one call is enough. Then tell them what you changed in your own words. Do not ` +
    `paste the full document into your reply; it already shows in the Canvas. For anything else, just ` +
    `answer normally.`;
  return base !== undefined && base.length > 0 ? `${base}\n\n${block}` : block;
}

/**
 * The root the file tools are confined to for this turn. A code project (one bound to a folder) roots
 * them at that folder, so a chat in it reads and edits that codebase exactly like a coding agent; a
 * loose chat or a plain context project uses the workspace. Path confinement is unchanged - the
 * chosen root is the boundary, and the agent still cannot escape it.
 */
async function resolveFileRoot(events: readonly SessionEvent[], services: RuntimeServices): Promise<string> {
  if (services.projectFolderFor === undefined) return services.workspaceRoot;
  const projectId = projectOfSession(events);
  if (projectId === null) return services.workspaceRoot;
  const folder = await services.projectFolderFor(projectId);
  return folder ?? services.workspaceRoot;
}

/**
 * The provider this turn runs on: the conversation's pinned provider when one is set and still
 * configured, else the globally active one. A pin whose provider was since removed fails honestly
 * at the first model call - it must NEVER silently fall back, or a chat the user set to a local
 * model would quietly run on a cloud provider.
 */
function resolveTurnProvider(services: RuntimeServices, pinned: string | undefined): ModelProvider {
  if (pinned === undefined || pinned === services.providerInfo?.kind) return services.provider;
  if (services.providerRouter === undefined) return services.provider; // CLI: one provider, no pins offered
  const routed = services.providerRouter.providerFor(pinned);
  return routed !== null ? routed.provider : unavailableProvider(providerGroupName(pinned));
}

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
  activeArtifactId?: string,
  userImages: readonly ImageInput[] = [],
  userAttachments: readonly TextAttachment[] = [],
): Promise<TurnResult> {
  const maxModelCalls = services.maxModelCalls ?? DEFAULT_MAX_MODEL_CALLS;
  // Read the session's log up front: it drives the conversation replay, the project context, AND
  // this conversation's access level (how much it may do on its own). The append-only log is the
  // source of truth for all three.
  const priorEvents = await readEvents(services.sessionsDir, sessionId);
  const access = accessOfSession(priorEvents);
  // Web read egress is free under full/autopilot (the autonomy grant) and gated under ask/read. This
  // flag is threaded into the conversation's browser session below; the SSRF/internal-host floor and the
  // credential/sensitive-write gates are independent of it and hold at every level.
  const freeEgress = access === "full" || access === "autopilot";
  // The conversation's chosen model + reasoning effort (also a projection over its log). Null means
  // none chosen, so the provider's configured default is used - this turn looks exactly like today.
  const selection = modelOfSession(priorEvents);
  // Default reasoning effort to low when the conversation has not chosen one, so out of the box a turn
  // is fast and cheap (the user raises it per chat from the composer pill). The model itself stays the
  // provider's configured default (gpt-5.5) unless a model was chosen.
  // A pinned provider routes the WHOLE turn - main model calls, verification, subagents, and
  // memory extraction - so a conversation set to a local model never sends a token to a cloud one.
  const turnProvider = resolveTurnProvider(services, selection?.provider);
  const imageTarget = imageTargetForTurn(services, selection);
  const imageSupport = imageSupportForTarget(imageTarget);
  // The effort knob only goes on the wire when the target model can actually turn it, and the
  // session id rides as the prompt-cache key so the long multi-call tool loop reuses its prefix.
  const modelOpts = {
    ...(selection ? { model: selection.model } : {}),
    ...(modelSupportsEffort(imageTarget.kind, imageTarget.model) === false
      ? {}
      : { effort: selection?.effort ?? DEFAULT_EFFORT }),
    cacheKey: sessionId,
  };
  const memoryPrivacy = services.memoryPrivacy ? await services.memoryPrivacy() : undefined;
  const memoryCaptureAllowed = memoryPrivacy === undefined || memoryPrivacyAllowsCapture(memoryPrivacy);
  const memoryReviewRequired = memoryPrivacy !== undefined && memoryPrivacyRequiresReview(memoryPrivacy);
  // Where the file tools may read and write this turn: the project's folder for a code project,
  // else the workspace. Resolved once from the log; path confinement holds the agent inside it.
  const fileRoot = await resolveFileRoot(priorEvents, services);

  const log = async (kind: string, data: Json): Promise<void> => {
    await appendEvent(services.sessionsDir, sessionId, { kind, data });
    services.onEvent?.(kind, data);
  };

  // Consent is governed by the access level: `ask` uses the real gate, `full` auto-approves
  // in-sandbox actions, `read` denies them - but every level still prompts to open a new website, so
  // the egress boundary is never crossed silently.
  const baseApprove = services.approve ?? (() => false); // default deny: consent is required, not assumed
  const approve = approverFor(access, baseApprove, { preapprovedRecipe: preapprovedRecipeScopeOfSession(priorEvents) });
  // Turn an off-allowlist site into a consent prompt instead of a dead end: the browser tool calls
  // this, and on a yes the host is granted for the session. Routed through the same approval wire.
  const confirmSiteAccess = async (host: string): Promise<boolean> => {
    const call = { id: randomUUID(), name: "open_website", arguments: { host } };
    const granted = await approve(call, "caution");
    await log("approval", {
      id: call.id,
      name: call.name,
      arguments: call.arguments,
      risk: "caution",
      decision: granted ? "approve" : "deny",
    });
    return granted;
  };
  // Resolve a stored login for the LIVE page origin, daemon-internal; handed to the browser fill tool via
  // ToolContext.resolveCredential. The vault does the security work (https + exact-or-subdomain on the
  // real origin); the secret it returns is typed server-side and never logged or shown to the model.
  const resolveCredential = credentialResolver(services.credentialStore);
  // The Canvas's revise tool is offered ONLY when a document is open this turn (the app passes its id);
  // otherwise the model never sees it, so it can't try to edit a document that isn't there.
  const artifactOpen = activeArtifactId !== undefined && services.loadArtifact !== undefined;
  // Read-only conversations are offered only safe tools, so the model cannot even attempt a write or
  // a web action; ask and full see the whole toolset (consent governs use).
  const toolSchemas = toToolSchemas(
    services.registry.list().filter(
      (tool) =>
        toolAllowed(access, tool.risk) &&
        (tool.name !== "update_artifact" || artifactOpen) &&
        (imageSupport !== false || !IMAGE_DEPENDENT_TOOLS.has(tool.name)),
    ),
  );

  // Backstop capture: at turn's end, deterministically save any durable fact the user
  // stated (e.g. an explicit "remember ...") that the model may not have saved itself.
  // Logged like any other step - never a silent write.
  const captureMemories = async (assistantText: string): Promise<void> => {
	    const memory = services.memory;
	    if (memory === undefined) return;
	    if (!memoryCaptureAllowed) return;
    const candidates: CapturedMemory[] = [];
    const seen = new Set<string>();
    const add = (candidate: CapturedMemory): void => {
      if (memoryPrivacy !== undefined && !memoryPrivacyAllowsKindCapture(memoryPrivacy, candidate.kind)) return;
      const key = `${candidate.kind}\u0000${candidate.text.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push(candidate);
    };
    for (const candidate of services.captureMemory?.(userText) ?? []) add(candidate);
    if (services.extractMemory !== undefined) {
      try {
        for (const candidate of await services.extractMemory(
          {
            userText,
            assistantText,
            ...(services.signal ? { signal: services.signal } : {}),
          },
          turnProvider,
        )) {
          add(candidate);
        }
      } catch (err) {
        // Memory extraction is opportunistic. The completed user turn must not fail just
        // because the background extractor could not run - but a fully silent failure made
        // "memory stopped learning" undiagnosable, so leave a quiet receipt.
        await log("memory_extraction_failed", { message: errMessage(err) });
      }
    }
	    for (const candidate of candidates) {
	      if (memoryReviewRequired) {
	        const suggested = memory.suggest({ ...candidate, source: sessionId });
	        if (suggested !== null) {
	          await log("memory_suggested", { id: suggested.id, kind: suggested.kind, text: suggested.text });
	        }
	      } else {
	        const saved = memory.remember({ ...candidate, source: sessionId });
	        await log("memory_captured", { id: saved.id, kind: saved.kind, text: saved.text });
	      }
	    }
	  };

  // What the agent actually did this turn - the evidence the optional verifier checks against.
  const actions: VerifyAction[] = [];
  const repeatedToolCalls = new Map<string, number>();
  let lastToolOutcome = "";
  let sameOutcomeRuns = 0;

  // Anti-silent-failure: a second model checks the final answer against the actions taken,
  // surfacing a confidence verdict. Runs only when verify is enabled and tools were used. A
  // verifier failure is reported as `unverified` - never a false "verified".
  const runVerification = async (answer: string): Promise<Verdict | undefined> => {
    if (services.verify !== true || actions.length === 0) return undefined;
    const verifyOnce = async (attempt: number): Promise<Verdict> => {
      try {
        // The verifier runs on the same pinned model/effort as the turn it judges, so a chat
        // pinned to a local model is not silently verified by a different remote default.
        const response = await turnProvider.complete(
          { messages: buildVerifyMessages(userText, actions, answer), tools: [] },
          { ...modelOpts, ...(services.signal ? { signal: services.signal } : {}) },
        );
        const verdict = parseVerdict(response.content);
        const evidence = rateEvidence(verdict, actions);
        await log("verification", {
          attempt,
          verdict: verdict.verdict,
          confidence: verdict.confidence,
          note: verdict.note,
          evidenceGrade: evidence.grade,
          evidenceLabel: evidence.label,
          evidenceReason: evidence.reason,
          evidenceSuccessfulActions: evidence.successfulActions,
          evidenceFailedActions: evidence.failedActions,
        });
        return verdict;
      } catch (err) {
        const note = `the verifier could not run: ${errMessage(err)}`;
        const verdict: Verdict = { verdict: "unverified", confidence: "low", note };
        const evidence = rateEvidence(verdict, actions);
        await log("verification", {
          attempt,
          verdict: verdict.verdict,
          confidence: verdict.confidence,
          note,
          evidenceGrade: evidence.grade,
          evidenceLabel: evidence.label,
          evidenceReason: evidence.reason,
          evidenceSuccessfulActions: evidence.successfulActions,
          evidenceFailedActions: evidence.failedActions,
        });
        return verdict;
      }
    };
    const first = await verifyOnce(1);
    if (!shouldRerunVerification(first)) return first;
    await log("verification_retry", {
      reason: first.verdict === "unverified" ? "unverified" : "low confidence",
    });
    return verifyOnce(2);
  };

  // Replay the session's earlier turns so the model has the context of what was already said
  // (without this a turn started blank and "do the same" had no referent). Bounded to the most
  // recent slice so a long-running chat does not grow the request without limit (token cost +
  // context overflow); long-term facts live in durable memory, not the raw transcript.
  const history = conversationFromEvents(priorEvents, { maxChars: services.historyMaxChars });
  // The base system prompt may be composed per-turn (persona + memory recalled for this message);
  // otherwise fall back to the static one. Then, for a chat filed under a project, append that
  // project's standing instructions, and a note about this conversation's access level. The pure
  // core sees only the final string.
  // Real semantic recall: the query's content-word vectors from the on-device dictionary
  // (one bounded helper call that also backfills new memory words). Undefined when the Mac
  // helper is absent - recall stays lexical. The SAME map feeds the composed prompt and the
  // receipt selection below, so what the model sees and what the user is told cannot drift.
  const queryWordVectors = services.composeSystemPrompt && services.memory
    ? await syncRecallWordVectors(services.memory, userText)
    : undefined;
  const basePrompt = services.composeSystemPrompt
    ? await services.composeSystemPrompt(userText, queryWordVectors)
    : services.systemPrompt;
  const promptMemories = selectPromptMemories(
    services.composeSystemPrompt ? services.memory : undefined,
    userText,
    undefined,
    queryWordVectors,
  );
  let systemPrompt = await withProjectContext(basePrompt, priorEvents, services);
  const accessNote = renderAccessNote(access);
  if (accessNote) systemPrompt = systemPrompt && systemPrompt.length > 0 ? `${systemPrompt}\n\n${accessNote}` : accessNote;
  if (imageSupport === false) {
    const imageNote = renderImageCapabilityNote(imageTarget);
    systemPrompt = systemPrompt && systemPrompt.length > 0 ? `${systemPrompt}\n\n${imageNote}` : imageNote;
  }
  // When the Canvas is open, show the document to the model so a "make it warmer" rewrites it in place.
  systemPrompt = await withArtifactContext(systemPrompt, activeArtifactId, services);
  let state = initialState(systemPrompt, history);
  // Append the user's message, then emit the frame WITH its durable log seq. A client shows the bubble
  // optimistically (no seq yet), so handing it the seq the log just assigned is what lets fork-from-here
  // and edit-and-resend work on the live message right away, not only after the thread is reopened. The
  // persisted event data stays {text}; the seq is the event's own field, which forkBeforeUserMessage matches.
  const userMessageData: Json = {
    text: userText,
    ...(services.client !== undefined
      ? {
          client: {
            surface: services.client.surface,
            ...(services.client.deviceName !== undefined ? { deviceName: services.client.deviceName } : {}),
          },
        }
      : {}),
    ...(userImages.length > 0 ? { imageCount: userImages.length } : {}),
    ...(userAttachments.length > 0
      ? {
          attachmentCount: userAttachments.length,
          attachments: userAttachments.map((attachment) => ({
            name: attachment.name,
            ...(attachment.mimeType !== undefined ? { mimeType: attachment.mimeType } : {}),
            charCount: attachment.text.length,
          })),
        }
      : {}),
  };
  // A same-message retry (reactive re-login) already logged and rendered this message on the
  // first attempt; appending again would duplicate it in the durable history.
  const loggedByPriorAttempt = services.reuseLoggedUserMessage === true
    ? [...priorEvents].reverse().find((event) => event.kind === "user_message" && (event.data as { text?: string }).text === userText)
    : undefined;
  if (loggedByPriorAttempt === undefined) {
    const userEvent = await appendEvent(services.sessionsDir, sessionId, { kind: "user_message", data: userMessageData });
    services.onEvent?.("user_message", { ...userMessageData, seq: userEvent.seq });
  }
  if (promptMemories.totalCount > 0) {
    await log("memory_recalled", {
      profileCount: promptMemories.profileCount,
      relevantCount: promptMemories.relevantCount,
      totalCount: promptMemories.totalCount,
      omittedCount: Math.max(0, promptMemories.totalCount - promptMemories.visible.length),
      memories: promptMemories.visible.map((memory) => ({
        id: memory.id,
        kind: memory.kind,
        text: memory.text,
        source: memory.source,
        createdAt: memory.createdAt,
        origin: memory.origin,
      })),
    });
  }

  if (imageSupport === false && userImages.length > 0) {
    await log("image_omitted", {
      source: "user_message",
      count: userImages.length,
      provider: imageTarget.kind ?? null,
      model: imageTarget.model ?? null,
      reason: "model_does_not_support_images",
    });
  }
  const modelUserText = imageSupport === false && userImages.length > 0
    ? `${userText}\n\n${unsupportedImageNote(`${userImages.length} attached image${userImages.length === 1 ? "" : "s"}`, imageTarget)}`
    : userText;
  const modelUserImages = imageSupport === false ? [] : userImages;
  let transition = reduce(state, {
    type: "user_message",
    text: modelUserText,
    images: modelUserImages,
    attachments: userAttachments,
  });
  state = transition.state;
  let next: NextStep = transition.next;

  // The kill switch: returned to the caller so it can clean up (close the browser, report
  // what was done) instead of being hard-killed mid-action.
  const stopped = (reason: string): Promise<TurnResult> =>
    log("stopped", { reason }).then(() => ({ ok: false, reply: "Stopped at your request.", steps, stopped: true }));

  let steps = 0;
  let modelCalls = 0;

  // Run one tool call with the turn's full context. Declared once per turn; the closures read
  // live bindings (modelCalls, state), so behavior matches the old per-call inline literal.
  const executeTool = async (toolCall: ToolCall): Promise<ToolResult> => {
    const tool = services.registry.get(toolCall.name);
    if (!tool) return { ok: false, content: `unknown tool: ${toolCall.name}` };
    // Set this conversation's egress mode on its browser before the tool runs: full/autopilot navigate
    // the public web freely; ask/read stay gated (setEgressMode is a no-op when the mode is unchanged).
    const browser = services.browserFor?.(sessionId) ?? services.browser;
    browser?.setEgressMode?.(freeEgress);
    return tool.invoke(toolCall.arguments, {
      root: fileRoot,
      memory: services.memory,
      memoryPrivacy,
      sessionId,
      browser,
      allowlist: services.browserAllowlist,
      confirmSiteAccess,
      ...(resolveCredential !== undefined ? { resolveCredential } : {}),
      // Stream the agent's perception + action (the Work Stage) to watching clients. Telemetry
      // only - routed to the `stage` event, never persisted (the frame is regenerable).
      onStage: (frame) => services.onEvent?.("stage", frame as unknown as Json),
      // Let a tool ask the user a question mid-turn (the ask_question tool); the daemon parks
      // the turn and resumes with the answer. Absent on the CLI, where the tool says it can't.
      askUser: services.askUser,
      // Let a tool spend extra model calls on no-tool specialist perspectives. These calls
      // are counted against the same model-call cap and reserve one final call for synthesis.
      runSubagents: async (input) => {
        const required = input.agents.length;
        const available = Math.max(0, Math.min(
          maxModelCalls - modelCalls - 1,
          services.modelCallBudget === undefined ? Number.POSITIVE_INFINITY : services.modelCallBudget.remaining() - 1,
        ));
        if (required > available) {
          return input.agents.map((agent) => ({
            name: agent.name,
            focus: agent.focus,
            ok: false,
            content:
              `Skipped: running ${required} subagents would exceed the model-call cap ` +
              `(${maxModelCalls}) after reserving one call for synthesis.`,
          }));
        }
        modelCalls += required;
        services.modelCallBudget?.spend(required);
        await log("subagents_started", {
          task: clip(input.task, 300, 300),
          count: required,
          agents: input.agents.map((agent) => ({ name: agent.name, focus: agent.focus })),
        });
        const results = await runReadOnlySubagents(turnProvider, input, {
          ...modelOpts,
          ...(services.signal ? { signal: services.signal } : {}),
        });
        await log("subagents_finished", {
          count: results.length,
          okCount: results.filter((result) => result.ok).length,
          agents: results.map((result) => ({
            name: result.name,
            ok: result.ok,
            content: clip(result.content, 300, 500),
          })),
        });
        return results;
      },
      // Bound to the open document only when one is open and the store is wired; the
      // update_artifact tool calls this, and it records a version on each change.
      ...(artifactOpen && services.saveArtifact
        ? { updateArtifact: (content: string) => services.saveArtifact!(activeArtifactId!, content) }
        : {}),
      // Create a new artifact (e.g. a comparison) for this conversation; the driver supplies the
      // session + its project so the tool only carries the content.
      ...(services.createArtifact
        ? {
            createArtifact: (input: { type: string; title: string; content: string }) =>
              services.createArtifact!({ ...input, sessionId, projectId: projectOfSession(priorEvents) }),
          }
        : {}),
    });
  };

  // Overlap a head run of order-independent safe reads: execution is an I/O-scheduling concern
  // of this shell, so later results PARK here until the pure core asks for them - the reducer
  // still consumes one ordered tool_result at a time and the durable log keeps its serial
  // call/result interleaving. Pure reads only, so a turn that aborts mid-run orphans nothing.
  const prefetchedToolResults = new Map<string, ToolResult>();
  const takeToolResult = async (toolCall: ToolCall): Promise<ToolResult> => {
    const prefetched = prefetchedToolResults.get(toolCall.id);
    if (prefetched !== undefined) {
      prefetchedToolResults.delete(toolCall.id);
      return prefetched;
    }
    const batch = parallelizableToolPrefix(state.pending, services.registry);
    if (batch.length > 1 && batch[0]?.call.id === toolCall.id) {
      const settled = await Promise.all(batch.map((planned) => executeTool(planned.call)));
      for (let i = 1; i < batch.length; i += 1) prefetchedToolResults.set(batch[i]!.call.id, settled[i]!);
      return settled[0]!;
    }
    return executeTool(toolCall);
  };

  for (;;) {
    if (services.signal?.aborted) return stopped("kill switch");
    steps += 1;
    const step = next;
    switch (step.type) {
      case "call_model": {
        modelCalls += 1;
        if (modelCalls > maxModelCalls) {
          await log("error", { message: "max model calls exceeded", maxModelCalls });
          const reply = `I stopped after ${maxModelCalls} model calls (a safety backstop against runaway loops). Raise it with AGENT_MAX_MODEL_CALLS, or narrow the question.`;
          services.onDelta?.(reply); // stream it so the user sees the reason, not silence
          return { ok: false, reply, steps };
        }
        // The cross-turn pool (background batches share one): check-then-spend runs
        // synchronously, so sibling turns cannot double-spend the last call.
        if (services.modelCallBudget !== undefined) {
          if (services.modelCallBudget.remaining() < 1) {
            await log("error", { message: "cross-turn model call budget exhausted" });
            const reply =
              "I paused this work because the shared model-call budget for this batch of background runs " +
              "is used up. It resets on the next scheduled window.";
            services.onDelta?.(reply);
            return { ok: false, reply, steps };
          }
          services.modelCallBudget.spend(1);
        }
        // Intelligently retry transient model failures (5xx, 429, network) with backoff;
        // never retry auth or 4xx errors - the request itself is the problem there.
        let response: ModelResponse;
        for (let attempt = 0; ; attempt++) {
          let streamedChars = 0;
          try {
            const onDelta = services.onDelta === undefined ? undefined : (text: string) => {
              streamedChars += text.length;
              services.onDelta?.(text);
            };
            response = await turnProvider.complete(
              { messages: step.messages, tools: toolSchemas },
              { onDelta, ...modelOpts, ...(services.signal ? { signal: services.signal } : {}) },
            );
            break;
          } catch (err) {
            if (services.signal?.aborted) return stopped("kill switch (during model call)");
            const message = errMessage(err);
            const maxRetries = retriesFor(err);
            // A provider-stated reset far beyond any sane in-turn wait means retrying now is
            // pure waste: answer honestly ("resets in about an hour") on the first failure.
            const resetSeconds = providerErrorPayload(message).resetSeconds;
            const hopeless = resetSeconds !== undefined && resetSeconds * 1000 > MAX_RESET_WAIT_MS;
            if (attempt >= maxRetries || hopeless) {
              await log("error", { message });
              const errorKind = err instanceof ProviderAuthError ? "auth" : "model";
              const reply = publicModelErrorReply(err);
              services.onDelta?.(reply); // stream it so the user sees the error as it happens, not silence
              return { ok: false, reply, steps, errorKind };
            }
            if (streamedChars > 0) services.onEvent?.("delta_reset", { reason: "model_retry", attempt: attempt + 1, of: maxRetries, chars: streamedChars });
            await log("retry", { attempt: attempt + 1, of: maxRetries, message });
            // A short provider-stated reset is worth waiting out; it succeeds where three
            // quick exponential retries would just give up.
            await sleep(backoffMs(attempt + 1, resetSeconds));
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
        const signature = toolCallSignature(step.call);
        const repeats = (repeatedToolCalls.get(signature) ?? 0) + 1;
        repeatedToolCalls.set(signature, repeats);
        if (repeats > MAX_REPEATED_TOOL_CALLS) {
          await log("error", {
            message: "repeated tool call loop detected",
            tool: step.call.name,
            repeats,
            maxRepeatedToolCalls: MAX_REPEATED_TOOL_CALLS,
          });
          const reply =
            `I stopped because I was about to repeat ${step.call.name} with the same arguments ` +
            `more than ${MAX_REPEATED_TOOL_CALLS} times. Re-read the state, change the approach, or narrow the task.`;
          services.onDelta?.(reply);
          return { ok: false, reply, steps };
        }
        await log("tool_call", {
          id: step.call.id,
          name: step.call.name,
          arguments: step.call.arguments,
        });
        const result = await takeToolResult(step.call);
        await log("tool_result", {
          id: step.call.id,
          ok: result.ok,
          content: result.content,
          data: result.data ?? null,
        });
        const outcome = `${step.call.name} ${Bun.hash(result.content).toString(16)}`;
        sameOutcomeRuns = outcome === lastToolOutcome ? sameOutcomeRuns + 1 : 1;
        lastToolOutcome = outcome;
        if (sameOutcomeRuns >= MAX_SAME_OUTCOME_RUNS) {
          await log("error", {
            message: "no-progress tool loop detected",
            tool: step.call.name,
            sameOutcomeRuns,
            maxSameOutcomeRuns: MAX_SAME_OUTCOME_RUNS,
          });
          const reply =
            `I stopped because ${step.call.name} returned the exact same result ${MAX_SAME_OUTCOME_RUNS} times in a row ` +
            `even as the request varied - I was no longer making progress. The state needs to change, or the approach does.`;
          services.onDelta?.(reply);
          return { ok: false, reply, steps };
        }
        // Evidence parity: the verifier judges against the SAME clip the model worked from -
        // one clip, two readers. A narrower verifier cut returned false "unverified" when an
        // answer's support lived past it; buildVerifyMessages bounds the TOTAL across actions.
        actions.push({
          name: step.call.name,
          ok: result.ok,
          detail: clip(result.content, TOOL_CONTEXT_HEAD_CHARS, TOOL_CONTEXT_TAIL_CHARS),
        });
        transition = reduce(state, {
          type: "tool_result",
          callId: step.call.id,
          toolName: step.call.name,
          ok: result.ok,
          content: clip(result.content, TOOL_CONTEXT_HEAD_CHARS, TOOL_CONTEXT_TAIL_CHARS),
        });
        const imageUpdate = withToolImagesForModel(transition.state, step.call.name, result.images, imageSupport, imageTarget);
        if (imageUpdate.omittedCount > 0) {
          await log("image_omitted", {
            source: step.call.name,
            count: imageUpdate.omittedCount,
            provider: imageTarget.kind ?? null,
            model: imageTarget.model ?? null,
            reason: "model_does_not_support_images",
          });
        }
        state = imageUpdate.state;
        next = withUpdatedState(transition.next, state);
        break;
      }

      case "await_approval": {
        const humanLoopReason = highStakesHumanLoopReason(step.call);
        const decision = (await approve(step.call, step.risk)) ? "approve" : "deny";
        await log("approval", { id: step.call.id, risk: step.risk, decision, ...(humanLoopReason !== null ? { humanLoopReason } : {}) });
        transition = reduce(state, { type: "approval", callId: step.call.id, decision });
        state = transition.state;
        next = transition.next;
        break;
      }

      case "respond": {
        await log("assistant_message", { text: step.text });
        const verdict = await runVerification(step.text);
        // A contradicted answer overclaimed a FAILED outcome: rewrite it honestly, then make that rewrite the
        // durable + live source of truth (reload, replay, memory). Other verdicts pass through and capture memory.
        const reply = await resolveHonestReply(verdict, step.text, { provider: turnProvider, userText, actions, modelOpts, log, ...(services.signal ? { signal: services.signal } : {}) });
        if (verdict?.verdict === "contradicted") await commitHonestyCorrection(reply, step.text, { log, onEvent: services.onEvent });
        else await captureMemories(step.text);
        return { ok: true, reply, steps, ...(verdict ? { verdict } : {}) };
      }

      case "done": {
        await log("done", { reason: step.reason });
        await captureMemories("");
        return { ok: true, reply: "", steps };
      }

      default: {
        const exhaustive: never = step;
        throw new Error(`unhandled step ${JSON.stringify(exhaustive)}`);
      }
    }
  }
}
