import type { ToolContext } from "../tools/types";
import type { PageView } from "./session";
import { toStageFrame, type StageAction } from "./stage";

const MAX_TEXT = 8000;

function formatBlocked(view: PageView): string {
  const blocked = view.blockedRequests ?? [];
  if (blocked.length === 0) return "";
  const lines = blocked
    .slice(-8)
    .map((b) => `- ${b.host} (${b.count} blocked request${b.count === 1 ? "" : "s"})`);
  return `\n\n## Blocked off-allowlist requests\n${lines.join("\n")}`;
}

function formatLoadTiming(view: PageView): string {
  return view.loadTimedOut === true ? "\n\nLoad note: the page did not finish loading before the read timeout; this is a partial snapshot." : "";
}

/** Format a page view (title + accessibility outline + visible text) for the model. */
export function formatPage(view: PageView): string {
  const text = view.text.length > MAX_TEXT ? `${view.text.slice(0, MAX_TEXT)}\n...[truncated]` : view.text;
  return (
    `# ${view.title || view.url}\n\n` +
    `Page state: ${view.state}\n\n` +
    `## Page outline\n${view.snapshot || "(no accessible elements)"}\n\n` +
    `## Visible text\n${text}` +
    formatLoadTiming(view) +
    formatBlocked(view)
  );
}

/**
 * Stream a Stage frame for this browse action, when a client is watching. Telemetry only - the
 * driver routes it to the `stage` event (never persisted).
 */
export function emitStage(ctx: ToolContext, view: PageView, action: StageAction): void {
  ctx.onStage?.(toStageFrame(view, action));
}
