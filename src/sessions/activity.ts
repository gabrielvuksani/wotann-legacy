import type { SessionEvent } from "./types";

/** Tools that change state on the machine or the web - the ones a user most wants to audit. */
const CONSEQUENTIAL: ReadonlySet<string> = new Set([
  "files_write",
  "files_restore",
  "files_move",
  "browse_click",
  "browse_hover",
  "browse_type",
  "browse_select",
  "browse_upload_file",
  "browse_download_file",
  "browse_fill_form",
  "browse_execute",
  "browse_press",
  "add_reminder",
  "add_calendar_event",
  "create_note",
  "draft_email",
  "show_notification",
  "music_control",
  "finder_open_selection",
  "run_command",
  // Deep computer-use: clicking, typing, and key presses act on the real screen; reading the clipboard
  // exposes private data and writing it changes it. All worth an audit mark.
  "desktop_click",
  "desktop_click_point",
  "desktop_close_window",
  "desktop_double_click_point",
  "desktop_right_click_point",
  "desktop_drag_point",
  "desktop_execute",
  "desktop_focus_window",
  "desktop_type",
  "desktop_set_value",
  "desktop_key",
  "desktop_scroll",
  "desktop_shortcut",
  "clipboard_read",
  "clipboard_write",
  "finder_open_selection",
]);

/** Deep computer-use verbs that act on the user's actual screen - tallied as machine actions. */
const SCREEN_ACTIONS: ReadonlySet<string> = new Set([
  "desktop_click",
  "desktop_click_point",
  "desktop_close_window",
  "desktop_double_click_point",
  "desktop_right_click_point",
  "desktop_drag_point",
  "desktop_execute",
  "desktop_focus_window",
  "desktop_type",
  "desktop_set_value",
  "desktop_key",
  "desktop_scroll",
  "desktop_shortcut",
  "clipboard_write",
  "finder_open_selection",
]);

/** The native-app automation verbs - acting on the user's real apps/personal data, tallied together. */
const NATIVE_APP_ACTIONS: ReadonlySet<string> = new Set([
  "add_reminder",
  "add_calendar_event",
  "create_note",
  "draft_email",
  "show_notification",
  "music_control",
]);

/** Browser verbs that act on a page (vs. just reading it). */
const WEB_ACTIONS: ReadonlySet<string> = new Set([
  "browse_click",
  "browse_hover",
  "browse_type",
  "browse_select",
  "browse_upload_file",
  "browse_download_file",
  "browse_fill_form",
  "browse_execute",
  "browse_press",
  "browse_scroll",
  "browse_back",
]);

/** Browser verbs that read or inspect page state without changing it. */
const BROWSER_READS: ReadonlySet<string> = new Set([
  "browse_read",
  "browse_get_text",
  "browse_find_text",
  "browse_wait_for",
  "browse_extract",
  "browse_tabs",
  "browse_switch_tab",
  "browse_blocked_requests",
  "browse_screenshot",
]);

function rec(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
}

function firstLine(s: string): string {
  return s.split("\n")[0] ?? "";
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}...` : s;
}

/** Whether a tool changes state on the machine or web (vs. just reading), so it can be marked. */
export function isConsequential(name: string): boolean {
  return CONSEQUENTIAL.has(name);
}

/** A short, past-tense description of what a tool call did, from its name + arguments. */
export function describeAction(name: string, args: Record<string, unknown>): string {
  const s = (k: string): string => String(args[k] ?? "");
  switch (name) {
    case "files_write":
      return `wrote ${s("path")}`;
    case "files_restore":
      return `restored ${s("path")}`;
    case "files_move":
      return `moved ${s("from")} to ${s("to")}`;
    case "files_read":
      return `read ${s("path")}`;
    case "files_read_many":
      return "read several files";
    case "files_search":
      return `searched for "${s("query")}"`;
    case "files_list":
      return "listed files";
    case "browse_read":
      return `read ${s("url")}`;
    case "browse_get_text":
      return "read the current page text";
    case "browse_find_text":
      return `found "${s("query")}" on the current page`;
    case "browse_wait_for":
      return args["text"] ? `waited for "${s("text")}"` : `waited for ${s("role") || "element"} "${s("name")}"`;
    case "browse_extract":
      return `extracted page ${s("kind")}`;
    case "browse_tabs":
      return "listed browser tabs";
    case "browse_switch_tab":
      return `switched to browser tab ${s("index")}`;
    case "browse_blocked_requests":
      return "checked blocked browser requests";
    case "browse_screenshot":
      return "captured the browser page image";
    case "browse_click":
      return `clicked ${s("role")} "${s("name")}"`;
    case "browse_hover":
      return `hovered ${s("role")} "${s("name")}"`;
    case "browse_type":
      return `${args["replace"] === true ? "replaced text in" : "typed into"} ${s("role")} "${s("name")}"`;
    case "browse_select":
      return `selected "${s("option")}" in ${s("role")} "${s("name")}"`;
    case "browse_fill_form": {
      const fields = Array.isArray(args["fields"]) ? args["fields"].length : 0;
      return `filled ${fields} form ${fields === 1 ? "field" : "fields"}`;
    }
    case "browse_upload_file": {
      const paths = Array.isArray(args["paths"]) ? args["paths"].length : 0;
      return `uploaded ${paths} browser ${paths === 1 ? "file" : "files"}`;
    }
    case "browse_download_file":
      return `downloaded browser file${args["path"] ? ` to ${s("path")}` : ""}`;
    case "browse_execute":
      return `ran browser plan: ${truncate(s("intent"), 80)}`;
    case "browse_press":
      return `pressed ${s("key")}`;
    case "browse_scroll":
      return `scrolled ${args["direction"] ?? "down"}`;
    case "browse_back":
      return "went back";
    case "browse_undo":
      return "undid the last action";
    case "remember":
      return "chose to remember a fact";
    case "recall":
      return "recalled a memory";
    case "forget":
      return "forgot a memory";
    case "add_reminder":
      return `added a reminder: ${truncate(s("text"), 60)}`;
    case "add_calendar_event":
      return `added a calendar event: ${truncate(s("title"), 60)}`;
    case "create_note":
      return "made a note";
    case "draft_email":
      return `drafted an email to ${s("to")}`;
    case "show_notification":
      return `showed a notification: ${truncate(s("title"), 60)}`;
    case "music_control":
      return `controlled Music: ${s("action")}`;
    case "run_command":
      // Anchor the audit line to the actual command, not the model-supplied purpose (which a hijacked
      // model controls and could make sound benign for a destructive command).
      return `ran: ${truncate(s("command"), 90)}`;
    case "mcp_servers_list":
      return "found MCP servers";
    case "mcp_server_read":
      return `read MCP config for ${s("id") || "server"}`;
    case "mcp_server_tools_probe":
      return `checked MCP tools for ${s("id") || "server"}`;
    case "mcp_server_tool_call":
      return `called MCP tool ${s("toolName") || "tool"} on ${s("id") || "server"}`;
    case "desktop_read":
      return `read the screen${args["app"] ? ` in ${s("app")}` : ""}`;
    case "desktop_list_controls":
      return `listed screen controls${args["app"] ? ` in ${s("app")}` : ""}`;
    case "desktop_list_windows":
      return "listed Mac app windows";
    case "desktop_screenshot":
      return "captured the screen image";
    case "desktop_wait_for":
      return args["text"] ? `waited for "${s("text")}" on screen` : `waited for ${s("title") || s("role") || "a control"} on screen`;
    case "desktop_click":
      return `clicked ${s("title") || s("role") || "an element"} on screen`;
    case "desktop_click_point":
      return `clicked point (${s("x")}, ${s("y")}) on screen`;
    case "desktop_close_window":
      return args["title"] ? `closed ${s("app") || "app"} window "${s("title")}"` : `closed ${s("app") || "the frontmost window"}`;
    case "desktop_double_click_point":
      return `double-clicked point (${s("x")}, ${s("y")}) on screen`;
    case "desktop_right_click_point":
      return `right-clicked point (${s("x")}, ${s("y")}) on screen`;
    case "desktop_drag_point":
      return `dragged point (${s("fromX")}, ${s("fromY")}) to (${s("toX")}, ${s("toY")}) on screen`;
    case "desktop_execute":
      return `ran desktop plan: ${truncate(s("intent"), 80)}`;
    case "desktop_focus_window":
      return args["title"] ? `focused ${s("app")} window "${s("title")}"` : `focused ${s("app")}`;
    case "desktop_type":
      return "typed on the screen";
    case "desktop_set_value":
      return `set ${s("title") || s("role") || "a field"} on screen`;
    case "desktop_key":
      return `pressed ${s("key")} on screen`;
    case "desktop_shortcut": {
      const modifiers = Array.isArray(args["modifiers"]) ? args["modifiers"].map(String).join("-") : "";
      return `pressed ${modifiers}-${s("key")} on screen`;
    }
    case "desktop_scroll":
      return `scrolled ${s("direction") || "down"} on screen`;
    case "clipboard_read":
      return "read the clipboard";
    case "clipboard_write":
      return "copied to the clipboard";
    case "reveal_in_finder":
      return `revealed ${s("path")} in Finder`;
    case "finder_open_selection":
      return "opened the Finder selection";
    case "make_comparison":
      return `built a comparison: ${truncate(s("title"), 60)}`;
    default:
      return name;
  }
}

export interface ActivitySummary {
  readonly filesChanged: number;
  readonly pagesRead: number;
  readonly webActions: number;
  readonly appActions: number;
  readonly memories: number;
}

/** Tally the consequential things that happened in a session, for a one-line summary. */
export function summarizeActivity(events: readonly SessionEvent[]): ActivitySummary {
  let filesChanged = 0;
  let pagesRead = 0;
  let webActions = 0;
  let appActions = 0;
  let memories = 0;
  for (const e of events) {
    if (e.kind === "memory_captured") {
      memories += 1;
      continue;
    }
    if (e.kind !== "tool_call") continue;
    const name = String(rec(e.data)["name"] ?? "");
    if (name === "files_write" || name === "files_restore" || name === "files_move") filesChanged += 1;
    else if (BROWSER_READS.has(name) || name === "desktop_read" || name === "desktop_list_controls" || name === "desktop_list_windows" || name === "desktop_screenshot" || name === "desktop_wait_for") pagesRead += 1;
    else if (WEB_ACTIONS.has(name)) webActions += 1;
    else if (NATIVE_APP_ACTIONS.has(name) || SCREEN_ACTIONS.has(name)) appActions += 1;
    else if (name === "remember") memories += 1;
  }
  return { filesChanged, pagesRead, webActions, appActions, memories };
}

/**
 * Render a session's append-only log into a human-readable record of what the agent DID -
 * the trust surface that lets a user audit actions on their machine. Pure: events in, text
 * out. Consequential (state-changing) actions are marked with `*`; each tool call shows its
 * outcome (ok / failed + why). Reads and searches are included but unmarked.
 */
export function formatActivity(events: readonly SessionEvent[]): string {
  const results = new Map<string, { ok: boolean; content: string }>();
  for (const e of events) {
    if (e.kind !== "tool_result") continue;
    const d = rec(e.data);
    results.set(String(d["id"] ?? ""), { ok: d["ok"] === true, content: String(d["content"] ?? "") });
  }

  const lines: string[] = [];
  for (const e of events) {
    const d = rec(e.data);
    if (e.kind === "user_message") {
      lines.push(`  you: ${truncate(String(d["text"] ?? ""), 100)}`);
    } else if (e.kind === "tool_call") {
      const name = String(d["name"] ?? "?");
      const action = describeAction(name, rec(d["arguments"]));
      const res = results.get(String(d["id"] ?? ""));
      const outcome =
        res === undefined ? "(no result)" : res.ok ? "ok" : `failed: ${truncate(firstLine(res.content), 80)}`;
      lines.push(`  ${CONSEQUENTIAL.has(name) ? "*" : " "} ${action} - ${outcome}`);
    } else if (e.kind === "memory_captured") {
      lines.push(`    ✎ remembered: ${truncate(String(d["text"] ?? ""), 100)}`);
    } else if (e.kind === "memory_recalled") {
      const count = Number(d["totalCount"] ?? 0);
      if (count > 0) lines.push(`    ↻ used ${count} remembered detail${count === 1 ? "" : "s"}`);
    } else if (e.kind === "error") {
      lines.push(`  ! error: ${truncate(String(d["message"] ?? ""), 100)}`);
    }
  }

  if (lines.length === 0) return "(no recorded activity)";
  const s = summarizeActivity(events);
  const summary =
    `Summary: ${s.filesChanged} file change(s) · ${s.pagesRead} page(s) read · ` +
    `${s.webActions} web action(s) · ${s.appActions} app action(s) · ${s.memories} memory(ies) saved`;
  return [...lines, "", summary].join("\n");
}
