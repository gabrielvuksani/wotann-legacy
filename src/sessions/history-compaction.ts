import { isConsequential } from "./activity";
import type { SessionEvent } from "./types";

const MEMORY_TOOLS: ReadonlySet<string> = new Set(["remember", "forget"]);

const COMPACTABLE_TOOLS: ReadonlySet<string> = new Set([
  "files_list",
  "files_search",
  "files_read",
  "files_read_many",
  "browse_read",
  "browse_get_text",
  "browse_find_text",
  "browse_wait_for",
  "browse_extract",
  "browse_tabs",
  "browse_switch_tab",
  "browse_blocked_requests",
  "browse_screenshot",
  "desktop_read",
  "desktop_list_controls",
  "desktop_list_windows",
  "desktop_screenshot",
  "desktop_wait_for",
  "recall",
]);

export interface HistoryCompactionOptions {
  readonly compact?: boolean;
  readonly keepRecentUnits?: number;
}

interface CompactUnit {
  readonly callId?: string;
  readonly events: SessionEvent[];
}

function rec(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function toolCallInfo(event: SessionEvent): { readonly id?: string; readonly name?: string } {
  const data = rec(event.data);
  const id = data["id"];
  const name = data["name"];
  return {
    id: typeof id === "string" ? id : undefined,
    name: typeof name === "string" ? name : undefined,
  };
}

function toolResultId(event: SessionEvent): string | undefined {
  const id = rec(event.data)["id"];
  return typeof id === "string" ? id : undefined;
}

function hasToolCalls(event: SessionEvent): boolean {
  const calls = rec(event.data)["toolCalls"];
  return Array.isArray(calls) && calls.length > 0;
}

function isStickyTool(name: string | undefined): boolean {
  if (name === undefined) return true;
  return isConsequential(name) || MEMORY_TOOLS.has(name);
}

function isCompactableTool(name: string | undefined): boolean {
  return name !== undefined && COMPACTABLE_TOOLS.has(name);
}

function compactMarker(dropped: readonly CompactUnit[], kept: readonly CompactUnit[]): SessionEvent {
  const droppedEvents = dropped.reduce((sum, unit) => sum + unit.events.length, 0);
  const first = dropped[0]?.events[0];
  const last = dropped[dropped.length - 1]?.events.at(-1);
  return {
    seq: first?.seq ?? 1,
    at: first?.at ?? new Date(0).toISOString(),
    kind: "history_compacted",
    data: {
      droppedEvents,
      droppedSteps: dropped.length,
      keptRecentSteps: kept.length,
      fromSeq: first?.seq ?? null,
      toSeq: last?.seq ?? null,
    },
  };
}

/**
 * Return a compact read projection of an append-only session log for native replay.
 *
 * The durable log is never rewritten. This trims only repetitive read/perception units from long
 * computer-use/browser turns, while preserving every user/assistant message and every consequential
 * action result. That keeps reopened conversations fluid without erasing the trust receipts users need.
 */
export function compactHistoryEvents(
  events: readonly SessionEvent[],
  options: HistoryCompactionOptions = {},
): SessionEvent[] {
  if (options.compact !== true) return [...events];
  const keepRecentUnits = Math.max(1, Math.floor(options.keepRecentUnits ?? 8));
  const output: SessionEvent[] = [];
  let pending: CompactUnit[] = [];
  const stickyCallIds = new Set<string>();

  const flush = (): void => {
    if (pending.length === 0) return;
    if (pending.length <= keepRecentUnits) {
      for (const unit of pending) output.push(...unit.events);
      pending = [];
      return;
    }
    const dropped = pending.slice(0, pending.length - keepRecentUnits);
    const kept = pending.slice(-keepRecentUnits);
    output.push(compactMarker(dropped, kept));
    for (const unit of kept) output.push(...unit.events);
    pending = [];
  };

  const appendToPendingCall = (callId: string, event: SessionEvent): boolean => {
    for (let i = pending.length - 1; i >= 0; i--) {
      const unit = pending[i];
      if (unit?.callId === callId) {
        pending[i] = { callId: unit.callId, events: [...unit.events, event] };
        return true;
      }
    }
    return false;
  };

  for (const event of events) {
    if (event.kind === "model_response" && hasToolCalls(event)) {
      pending.push({ events: [event] });
      continue;
    }

    if (event.kind === "tool_call") {
      const { id, name } = toolCallInfo(event);
      if (isStickyTool(name)) {
        flush();
        if (id !== undefined) stickyCallIds.add(id);
        output.push(event);
      } else if (isCompactableTool(name)) {
        pending.push({ callId: id, events: [event] });
      } else {
        flush();
        output.push(event);
      }
      continue;
    }

    if (event.kind === "tool_result") {
      const id = toolResultId(event);
      if (id !== undefined && stickyCallIds.has(id)) {
        flush();
        output.push(event);
        continue;
      }
      if (id !== undefined && appendToPendingCall(id, event)) continue;
      flush();
      output.push(event);
      continue;
    }

    flush();
    output.push(event);
  }
  flush();
  return output;
}
