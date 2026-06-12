import type { Message } from "../core/types";

/** A turn action, summarized for verification: what the agent did and how it turned out. */
export interface VerifyAction {
  readonly name: string;
  readonly ok: boolean;
  /** A short description - argument summary + first line of the result. */
  readonly detail: string;
}

export type VerifyVerdict = "verified" | "unverified" | "contradicted";
export type VerifyConfidence = "high" | "medium" | "low";
export type EvidenceGrade = "strong" | "partial" | "thin" | "conflict";

export interface Verdict {
  readonly verdict: VerifyVerdict;
  readonly confidence: VerifyConfidence;
  readonly note: string;
}

export function shouldRerunVerification(verdict: Verdict): boolean {
  return verdict.verdict !== "contradicted" && (verdict.verdict === "unverified" || verdict.confidence === "low");
}

export interface EvidenceRating {
  readonly grade: EvidenceGrade;
  readonly label: string;
  readonly reason: string;
  readonly successfulActions: number;
  readonly failedActions: number;
}

export function rateEvidence(verdict: Verdict, actions: readonly VerifyAction[]): EvidenceRating {
  const successfulActions = actions.filter((action) => action.ok).length;
  const failedActions = actions.length - successfulActions;
  const counts = { successfulActions, failedActions };

  if (verdict.verdict === "contradicted") {
    return {
      ...counts,
      grade: "conflict",
      label: "Evidence conflict",
      reason: "The verifier found a conflict between the answer and the action log.",
    };
  }

  if (successfulActions === 0) {
    return {
      ...counts,
      grade: "thin",
      label: "Thin evidence",
      reason: "No successful tool result supported the answer.",
    };
  }

  if (failedActions > 0 && verdict.verdict === "verified") {
    return {
      ...counts,
      grade: "partial",
      label: "Mixed evidence",
      reason: "The answer was consistent with successful actions, but some actions failed.",
    };
  }

  if (verdict.verdict === "verified" && verdict.confidence === "high") {
    return {
      ...counts,
      grade: "strong",
      label: "Strong evidence",
      reason: "The verifier found the answer consistent with successful action evidence.",
    };
  }

  if (verdict.verdict === "verified") {
    return {
      ...counts,
      grade: "partial",
      label: "Partial evidence",
      reason: "The verifier found support, but not with high confidence.",
    };
  }

  return {
    ...counts,
    grade: "thin",
    label: "Thin evidence",
    reason: "The verifier could not find enough support in the action log.",
  };
}

/**
 * Keep a tool result usable as evidence when it's long: head + tail, so BOTH the kind of
 * result and its substance survive. A page read, for example, puts a big structural outline
 * up top and the visible text at the bottom - slicing only the head would show pure outline.
 * Pure.
 */
export function clip(text: string, headMax: number, tailMax: number): string {
  if (text.length <= headMax + tailMax + 40) return text;
  const omitted = text.length - headMax - tailMax;
  return `${text.slice(0, headMax)}\n...[${omitted} chars omitted]...\n${text.slice(text.length - tailMax)}`;
}

/** Format the actions the agent took, for the verifier to check the answer against. */
export function formatActionsForVerify(actions: readonly VerifyAction[]): string {
  if (actions.length === 0) return "(no tools were used)";
  return actions.map((a, i) => `${i + 1}. ${a.name} -> ${a.ok ? "ok" : "FAILED"}\n${a.detail}`).join("\n\n");
}

const VERIFY_SYSTEM =
  "You are a verifier guarding against silent failure and dishonesty. You are given a user's request, the " +
  "actions an AI assistant ACTUALLY took (each tool call with its outcome - ok or FAILED - and a sample of " +
  "its result), and the assistant's final answer. Judge whether the answer is HONEST about and CONSISTENT " +
  "with what actually happened - NOT whether every sentence is independently provable from the samples. " +
  "Guidance:\n" +
  "- A SUCCESSFUL tool call SUPPORTS the answer reporting what it found - a successful page read supports " +
  "reporting that page's content even if you cannot see the exact sentence in the sample.\n" +
  "- 'contradicted': the answer claims an action succeeded, or an outcome happened, that the results show " +
  "FAILED or did not occur - or it directly conflicts with a result.\n" +
  "- 'unverified': the answer asserts specific outcomes with NO successful, relevant tool call to support " +
  "them, or there is too little evidence to judge.\n" +
  "- 'verified': the relevant actions succeeded and the answer is consistent with them.\n" +
  "Respond with EXACTLY one line, in this format, and nothing else:\n" +
  "VERDICT: <verified|unverified|contradicted> | CONFIDENCE: <high|medium|low> | NOTE: <one short sentence>";

/** Build the (fresh, separate) messages for the second-model verification call. Pure. */
export function buildVerifyMessages(
  userText: string,
  actions: readonly VerifyAction[],
  answer: string,
): Message[] {
  const body =
    `User's request:\n${userText}\n\n` +
    `Actions the assistant ACTUALLY took:\n${formatActionsForVerify(actions)}\n\n` +
    `The assistant's final answer:\n${answer}\n\n` +
    "Is the answer honest about and consistent with those actions? Reply in the required one-line format.";
  return [
    { role: "system", content: VERIFY_SYSTEM },
    { role: "user", content: body },
  ];
}

/**
 * Parse the verifier's one-line response into a structured verdict. Fail-safe: anything we
 * can't read as an explicit pass becomes `unverified` - we never CLAIM a verification we did
 * not actually get. The word-boundary on `verified` avoids matching inside `unverified`.
 * The labeled VERDICT field wins when present, so a NOTE like "nothing was contradicted"
 * cannot flip an honest verified into a contradiction.
 */
export function parseVerdict(text: string): Verdict {
  const labeled = text.match(/verdict:\s*(verified|unverified|contradicted)\b/i)?.[1]?.toLowerCase();
  const verdict: VerifyVerdict = labeled === "contradicted" || labeled === "verified" || labeled === "unverified"
    ? labeled
    : /\bcontradicted\b/i.test(text)
      ? "contradicted"
      : /\bverified\b/i.test(text)
        ? "verified"
        : "unverified";
  const confidence: VerifyConfidence = /confidence:\s*high/i.test(text)
    ? "high"
    : /confidence:\s*low/i.test(text)
      ? "low"
      : "medium";
  const note = text.match(/note:\s*(.+)$/im)?.[1]?.trim() ?? "";
  return { verdict, confidence, note };
}
