import type { Json } from "../shared/json";
import type { Risk, ToolCall } from "../core/types";
import type { SessionEvent } from "../sessions/types";

/**
 * How much a conversation may do on its own:
 * - `ask`  (default): the consent gate, every non-safe action asks first.
 * - `read`: only safe tools, for research and planning, no changing files or acting on the web.
 * - `full`: in-sandbox actions run without asking each time (the structural containment still holds).
 */
export type AccessLevel = "ask" | "read" | "full";

/** The event kind that sets a session's access level. Latest one wins. */
export const ACCESS_SET = "access_set";

/**
 * Actions that cross a containment boundary out of the sandbox onto the wider world: opening an
 * off-allowlist site (the egress firewall), opening something on the machine (open_item), and acting
 * on the user's real apps and personal data (adding a reminder / calendar event / note, drafting an
 * email - none of which are path-confined like a file write). These ALWAYS prompt, at every access
 * level - even `full` - so a permission setting never silently widens the blast radius, and prompt
 * injection can't quietly write to your calendar or email someone.
 */
const ALWAYS_PROMPT: ReadonlySet<string> = new Set([
  "open_website",
  "open_item",
  "add_reminder",
  "add_calendar_event",
  "create_note",
  "draft_email",
  "run_command",
]);

function alwaysPrompts(name: string): boolean {
  return ALWAYS_PROMPT.has(name);
}

const LEVELS: readonly AccessLevel[] = ["ask", "read", "full"];

export function isAccessLevel(value: unknown): value is AccessLevel {
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value);
}

function readLevel(data: Json): AccessLevel | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const value = (data as { level?: unknown }).level;
  return isAccessLevel(value) ? value : undefined;
}

/**
 * A session's access level as a projection over its log: the latest valid `access_set` wins,
 * defaulting to `ask`. Same pattern as project assignment - the append-only log is the source of truth.
 */
export function accessOfSession(events: readonly SessionEvent[]): AccessLevel {
  let current: AccessLevel = "ask";
  for (const event of events) {
    if (event.kind !== ACCESS_SET) continue;
    const level = readLevel(event.data);
    if (level !== undefined) current = level;
  }
  return current;
}

/** Whether a tool of a given risk is offered to the model at this level. Read-only sees only safe
 * tools (so it cannot even attempt a write or a web action); ask and full see everything. */
export function toolAllowed(level: AccessLevel, risk: Risk): boolean {
  return level === "read" ? risk === "safe" : true;
}

/**
 * Wrap the base consent function with the level's policy. `full` auto-approves in-sandbox actions;
 * `read` denies them (a backstop, since they are also filtered from the toolset); both still defer
 * opening a new website to the base approver, so the egress boundary is never crossed without a
 * prompt. `ask` defers everything to the base approver (the real consent gate).
 */
export function approverFor(
  level: AccessLevel,
  base: (call: ToolCall, risk: Risk) => boolean | Promise<boolean>,
): (call: ToolCall, risk: Risk) => boolean | Promise<boolean> {
  if (level === "full") return (call, risk) => (alwaysPrompts(call.name) ? base(call, risk) : true);
  if (level === "read") return (call, risk) => (alwaysPrompts(call.name) ? base(call, risk) : false);
  return base;
}

/** A short system-prompt note so the model knows this conversation's bounds. Null for `ask` (the
 * default needs no note - the consent gate speaks for itself). */
export function renderAccessNote(level: AccessLevel): string | null {
  if (level === "read") {
    return (
      "This conversation is read-only: you can look things up and read, but you cannot change files " +
      "or act on the web. If a request would need that, say so plainly instead of attempting it."
    );
  }
  if (level === "full") {
    return (
      "This conversation has full access: your actions run without asking each time, within the " +
      "safety sandbox (path confinement and the site allowlist still apply, and opening a new website " +
      "still asks first)."
    );
  }
  return null;
}
