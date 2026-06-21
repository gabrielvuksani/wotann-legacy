import type { Json } from "../shared/json";
import type { CompletionOptions, ModelProvider } from "../providers/types";
import { ASSISTANT_MESSAGE_CORRECTED } from "../sessions/corrected";
import { buildHonestyCorrectionMessages } from "./verify";
import type { Verdict, VerifyAction } from "./verify";

/**
 * The deterministic honest banner prepended to the original answer when the correction model call
 * cannot produce a usable rewrite (it threw, returned empty, or the kill switch already fired). A
 * false "Done" must NEVER be presented as a clean success, even when the correction model dies - so
 * the fail-safe still refuses the bare overclaim and frames it as unconfirmed and caution-worthy.
 */
export const HONESTY_CORRECTION_BANNER =
  "I could not confirm this - some steps failed, so treat the summary below with caution.";

function bannered(answer: string): string {
  return `${HONESTY_CORRECTION_BANNER}\n\n${answer}`;
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Everything the shell-side correction needs, injected so the seam stays testable. */
export interface HonestyCorrectionInput {
  readonly provider: ModelProvider;
  readonly userText: string;
  readonly actions: readonly VerifyAction[];
  /** The contradicted answer the verifier flagged - the text we must NOT present as-is. */
  readonly answer: string;
  /** The turn's model options (pinned model/effort/cacheKey); the signal is merged in here. */
  readonly modelOpts: CompletionOptions;
  /** The kill switch. Already aborted means do not spin a doomed call; mid-call abort throws. */
  readonly signal?: AbortSignal;
  readonly log: (kind: string, data: Json) => Promise<void>;
}

/**
 * Rewrite a contradicted answer so it is honest about what actually happened, then return the
 * rewrite. Runs ONE model pass on the same provider/options as the turn it judges. Fail-safe by
 * construction: if the pass throws, returns empty, or the kill switch already fired, it falls back
 * to a deterministic banner + the original - it NEVER returns the bare overclaim. The diagnostic
 * `honesty_correction` event records lengths and outcome only, never the answer prose itself (it is
 * already logged once by the turn). Shell-side I/O; the prompt is built by the pure verify module.
 */
export async function runHonestyCorrection(input: HonestyCorrectionInput): Promise<string> {
  const { provider, userText, actions, answer, modelOpts, signal, log } = input;
  // Already aborted: a correction call would just be cancelled, so do not spin it - fall back now.
  if (signal?.aborted) {
    const reply = bannered(answer);
    await log("honesty_correction", { ok: false, reason: "aborted", originalLength: answer.length, correctedLength: reply.length });
    return reply;
  }
  try {
    const response = await provider.complete(
      { messages: buildHonestyCorrectionMessages(userText, actions, answer), tools: [] },
      { ...modelOpts, ...(signal ? { signal } : {}) },
    );
    const corrected = response.content.trim();
    // An empty rewrite is a failure, not a blank "success" - fall back rather than show nothing.
    if (corrected.length === 0) {
      const reply = bannered(answer);
      await log("honesty_correction", { ok: false, reason: "empty", originalLength: answer.length, correctedLength: reply.length });
      return reply;
    }
    await log("honesty_correction", { ok: true, originalLength: answer.length, correctedLength: corrected.length });
    return corrected;
  } catch (err) {
    const reply = bannered(answer);
    await log("honesty_correction", { ok: false, reason: errMessage(err), originalLength: answer.length, correctedLength: reply.length });
    return reply;
  }
}

/**
 * The reply to actually show the user, given the verifier's verdict. Honest answers (verified,
 * unverified, or no verdict at all) pass through UNCHANGED - this never touches the non-contradicted
 * path. Only a `contradicted` answer, which overclaimed an outcome the action log shows FAILED, is
 * routed through the one-shot honesty correction (with its deterministic fail-safe) and replaced.
 */
export async function resolveHonestReply(
  verdict: Verdict | undefined,
  answer: string,
  deps: Omit<HonestyCorrectionInput, "answer">,
): Promise<string> {
  if (verdict?.verdict !== "contradicted") return answer;
  return runHonestyCorrection({ ...deps, answer });
}

/** Where a committed correction is published: the durable log, and any live stream client. */
export interface HonestyCorrectionSinks {
  readonly log: (kind: string, data: Json) => Promise<void>;
  readonly onEvent?: (kind: string, data: Json) => void;
}

/**
 * Make the honest rewrite the AUTHORITATIVE assistant message, durably and live. Called ONLY on a
 * contradicted turn, AFTER `resolveHonestReply` produced `reply`. The driver already logged the model's
 * raw `assistant_message` (the overclaim) before verification, so the durable record survives a crash
 * mid-verify and the per-turn event ORDER never changes; this APPENDS a superseding event rather than
 * rewriting that one. Two effects:
 *   1. durable: log `assistant_message_corrected` so every read-back path (history replay, thread reload,
 *      memory) folds in the honest text via applyHonestyCorrections instead of replaying the overclaim;
 *   2. live: emit a `delta_reset` (same shape the model-retry path uses) so a client discards the
 *      overclaim it already streamed - the corrected reply then reaches it over the existing done event.
 */
export async function commitHonestyCorrection(
  reply: string,
  streamedOverclaim: string,
  sinks: HonestyCorrectionSinks,
): Promise<void> {
  await sinks.log(ASSISTANT_MESSAGE_CORRECTED, { text: reply });
  sinks.onEvent?.("delta_reset", { reason: "honesty_correction", chars: streamedOverclaim.length });
}
