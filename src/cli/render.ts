import type { Json } from "../shared/json";

/** The event kinds printStep actually renders - so the caller knows when to break a streamed line. */
export const PRINTED_STEP_KINDS: ReadonlySet<string> = new Set([
  "tool_call",
  "tool_result",
  "memory_captured",
  "retry",
  "error",
  "verification",
]);

/** Print one step to the terminal as it happens, so long turns show live progress. Shared by the
 * in-process CLI (`chat.ts`) and the remote client (`remote.ts`) - same trace either way. */
export function printStep(kind: string, data: Json): void {
  if (kind === "tool_call") {
    const d = data as { name?: string; arguments?: unknown };
    console.log(`  -> ${d.name ?? "?"}(${JSON.stringify(d.arguments ?? {})})`);
  } else if (kind === "tool_result") {
    const d = data as { ok?: boolean; content?: string };
    const head = (d.content ?? "").split("\n")[0] ?? "";
    console.log(`    ${d.ok ? "ok" : "x"} ${head.slice(0, 100)}`);
  } else if (kind === "memory_captured") {
    const d = data as { text?: string };
    console.log(`  ✎ remembered: ${d.text ?? ""}`);
  } else if (kind === "retry") {
    const d = data as { attempt?: number; of?: number; message?: string };
    console.log(`  ↻ transient error - retrying (${d.attempt ?? 1}/${d.of ?? 1}): ${(d.message ?? "").slice(0, 80)}`);
  } else if (kind === "error") {
    const d = data as { message?: string };
    console.log(`  ! ${d.message ?? "error"}`);
  } else if (kind === "verification") {
    const d = data as { verdict?: string; confidence?: string; note?: string; evidenceLabel?: string };
    const mark = d.verdict === "verified" ? "✓" : d.verdict === "contradicted" ? "✗" : "⚠";
    const label = d.evidenceLabel ?? d.verdict ?? "?";
    const verdict = d.verdict ? `: ${d.verdict}` : "";
    console.log(`  ${mark} ${label}${verdict} (${d.confidence ?? "?"} confidence)${d.note ? ` - ${d.note}` : ""}`);
  }
}
