import type { Json } from "../shared/json";
import type { Risk, ToolCall } from "../core/types";
import type { SessionEvent } from "../sessions/types";
import { FULL_ACCESS_HUMAN_LOOP_NOTE, highStakesHumanLoopReason, preapprovedRecipeAutoApprovalReason } from "./human-loop";
import { openItemTarget, targetIsWebUrl } from "./open-target";

/**
 * How much a conversation may do on its own:
 * - `ask`  (default): the consent gate, every non-safe action asks first.
 * - `read`: only safe tools, for research and planning, no changing files or acting on the web.
 * - `full`: in-sandbox actions run without asking each time (the structural containment still holds).
 * - `autopilot`: proactive work started by the daemon from a standing goal or trigger.
 */
export type AccessLevel = "ask" | "read" | "full" | "autopilot";

/** The event kind that sets a session's access level. Latest one wins. */
export const ACCESS_SET = "access_set";

export interface PreapprovedRecipeScope {
  readonly recipeId: string;
  readonly recipeName: string;
  readonly preapprovedAt: string;
}

export interface ApprovalPolicyScope {
  readonly preapprovedRecipe?: PreapprovedRecipeScope | null;
}

/**
 * The dedicated browser egress boundary - the pseudo-tool the runtime uses when a page is off the
 * current allowlist. Under `ask`/`read` it still routes through the real consent gate before a host is
 * added to the session allowlist. Under `full`/`autopilot` it auto-approves: web navigation and read
 * egress are FREE (the autonomy grant). The SSRF/internal-host floor and the request-layer firewall
 * still hold regardless, and sensitive WRITES (credentials, payments, uploads) still gate everywhere.
 */
const SITE_ACCESS = "open_website";

/**
 * The one open that still crosses a containment boundary even under Full access and Autopilot: an
 * `open_item` whose target is a URL. `open <url>` hands the address to the user's REAL default browser,
 * which BYPASSES Wotann's contained-Chrome default-deny egress allowlist (the #1 moat), so it keeps
 * asking - exactly as credentials and money still gate under full. Everything else open_item does
 * (launch an app, open a file or folder) and `finder_open_selection` (open user-picked Finder files,
 * never a URL) is routine work that auto-approves under full; both still prompt under ask/read via
 * READ_LEVEL_PROMPT below. `open_website` is likewise free under full/autopilot (still prompting under
 * ask/read), while the SSRF and credential floors hold at every level. Mirrors the egress asymmetry:
 * free the routine, gate only the containment escape.
 */
function openEscapesContainmentUnderFull(call: ToolCall): boolean {
  return call.name === "open_item" && targetIsWebUrl(openItemTarget(call));
}

/**
 * Actions that still prompt under ask and read: widening the browser to a new site, opening something on
 * the machine, moving files, personal-app writes, and shell. A read conversation defers these to the base
 * approver (so it can be widened with a prompt); Full/Autopilot treat them as routine and auto-approve,
 * except the URL-open containment escape above and the high-stakes backstops below.
 */
const READ_LEVEL_PROMPT: ReadonlySet<string> = new Set([
  SITE_ACCESS,
  "open_item",
  "finder_open_selection",
  "files_move",
  "add_reminder",
  "add_calendar_event",
  "create_note",
  "draft_email",
  "show_notification",
  "music_control",
  "run_command",
]);

function promptsAtReadLevel(name: string): boolean {
  return READ_LEVEL_PROMPT.has(name);
}

const LEVELS: readonly AccessLevel[] = ["ask", "read", "full", "autopilot"];

export function isAccessLevel(value: unknown): value is AccessLevel {
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value);
}

function readLevel(data: Json): AccessLevel | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const value = (data as { level?: unknown }).level;
  return isAccessLevel(value) ? value : undefined;
}

function stringValue(data: Json, key: string): string | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const value = (data as { readonly [key: string]: Json | undefined })[key];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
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

export function preapprovedRecipeScopeOfSession(events: readonly SessionEvent[]): PreapprovedRecipeScope | null {
  let current: PreapprovedRecipeScope | null = null;
  for (const event of events) {
    if (event.kind !== "goal_run") continue;
    const recipeId = stringValue(event.data, "recipeId");
    const recipeName = stringValue(event.data, "recipeName");
    const preapprovedAt = stringValue(event.data, "recipePreapprovedAt");
    if (recipeId === null || preapprovedAt === null) continue;
    current = {
      recipeId,
      recipeName: recipeName ?? "Pre-approved recipe",
      preapprovedAt,
    };
  }
  return current;
}

/** Whether a tool of a given risk is offered to the model at this level. Read-only sees only safe
 * tools (so it cannot even attempt a write or a web action); ask and full see everything. */
export function toolAllowed(level: AccessLevel, risk: Risk): boolean {
  return level === "read" ? risk === "safe" : true;
}

/**
 * Wrap the base consent function with the level's policy. `full` and `autopilot` auto-approve routine
 * actions: the user has granted the conversation enough autonomy for ordinary work, so those calls do not
 * prompt (the structural sandbox still applies - a dedicated browser profile, path confinement, the
 * loopback-only daemon, the AGENT_SHELL kill switch). High-stakes calls still route to the real consent
 * gate, and opening a web URL with open_item still prompts even under full (it hands the address to the
 * real browser, escaping the contained-Chrome egress allowlist). `read` allows only safe tools and denies
 * in-sandbox writes, but still defers opening a website to the base approver so a read conversation can be
 * widened with a prompt. `ask` (the default) defers every decision to the base approver.
 */
export function approverFor(
  level: AccessLevel,
  base: (call: ToolCall, risk: Risk) => boolean | Promise<boolean>,
  scope: ApprovalPolicyScope = {},
): (call: ToolCall, risk: Risk) => boolean | Promise<boolean> {
  if (level === "full" || level === "autopilot") {
    return (call, risk) => {
      if (openEscapesContainmentUnderFull(call)) return base(call, risk);
      if (highStakesHumanLoopReason(call) === null) return true;
      if (
        level === "autopilot" &&
        scope.preapprovedRecipe !== undefined &&
        scope.preapprovedRecipe !== null &&
        preapprovedRecipeAutoApprovalReason(call) !== null
      ) {
        return true;
      }
      return base(call, risk);
    };
  }
  if (level === "read") return (call, risk) => (promptsAtReadLevel(call.name) ? base(call, risk) : false);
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
      "This conversation has full access: routine work can proceed under session-level approval. " +
      "You can open and read any public website without asking - web navigation and reading are free. " +
      "The structural sandbox still applies (a dedicated browser profile, path confinement, the local-only " +
      "daemon), and internal or loopback addresses are always refused. The user chose this, so move " +
      "efficiently; still confirm in plain language before anything genuinely high-stakes or hard to undo. " +
      `${FULL_ACCESS_HUMAN_LOOP_NOTE}`
    );
  }
  if (level === "autopilot") {
    return (
      "This conversation was started by Autopilot from a standing goal or trigger. Work proactively " +
      "within the standing goal, keep receipts, and stop cleanly when blocked. Reading public websites is " +
      "free, and routine actions may proceed under the configured autonomy policy, but high-stakes, private, " +
      `irreversible, or outside-scope actions must wait for review. ${FULL_ACCESS_HUMAN_LOOP_NOTE}`
    );
  }
  return null;
}
