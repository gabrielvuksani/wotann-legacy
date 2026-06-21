import type { Risk, ToolCall } from "../core/types";
import type { Json } from "../shared/json";
import { targetIsWebUrl } from "./open-target";

export type ToolHumanLoopClass =
  | "read"
  | "local_memory"
  | "local_artifact"
  | "workspace_write"
  | "browser_action"
  | "desktop_observe"
  | "desktop_control"
  | "personal_app_write"
  | "shell_escape"
  | "conversation";

export type HumanLoopRequirement = "none" | "per_action" | "session_preapproved" | "not_available";

const TOOL_CLASSES: Readonly<Record<string, ToolHumanLoopClass>> = {
  add_calendar_event: "personal_app_write",
  add_reminder: "personal_app_write",
  ask_question: "conversation",
  ask_subagents: "conversation",
  browse_back: "browser_action",
  browse_blocked_requests: "read",
  browse_click: "browser_action",
  browse_download_file: "browser_action",
  browse_execute: "browser_action",
  browse_extract: "read",
  browse_find_text: "read",
  browse_fill_credentials: "browser_action",
  browse_fill_form: "browser_action",
  browse_get_text: "read",
  browse_hover: "browser_action",
  browse_press: "browser_action",
  browse_read: "read",
  browse_screenshot: "read",
  browse_select: "browser_action",
  browse_scroll: "browser_action",
  browse_switch_tab: "read",
  browse_tabs: "read",
  browse_type: "browser_action",
  browse_undo: "browser_action",
  browse_upload_file: "browser_action",
  browse_wait_for: "read",
  clipboard_read: "desktop_observe",
  clipboard_write: "desktop_control",
  create_note: "personal_app_write",
  desktop_context: "desktop_observe",
  desktop_click: "desktop_control",
  desktop_click_point: "desktop_control",
  desktop_close_window: "desktop_control",
  desktop_double_click_point: "desktop_control",
  desktop_execute: "desktop_control",
  desktop_focus_window: "desktop_control",
  desktop_right_click_point: "desktop_control",
  desktop_drag_point: "desktop_control",
  desktop_key: "desktop_control",
  desktop_list_controls: "desktop_observe",
  desktop_list_windows: "desktop_observe",
  desktop_read: "desktop_observe",
  desktop_scroll: "desktop_control",
  desktop_set_value: "desktop_control",
  desktop_shortcut: "desktop_control",
  desktop_screenshot: "desktop_observe",
  desktop_type: "desktop_control",
  desktop_wait_for: "desktop_observe",
  draft_email: "personal_app_write",
  files_list: "read",
  files_move: "workspace_write",
  files_read: "read",
  files_read_many: "read",
  files_restore: "workspace_write",
  files_search: "read",
  files_write: "workspace_write",
  finder_open_selection: "desktop_control",
  finder_selection: "desktop_observe",
  forget: "local_memory",
  make_admin_case: "local_artifact",
  make_comparison: "local_artifact",
  mcp_server_read: "read",
  mcp_server_tool_call: "shell_escape",
  mcp_server_tools_probe: "shell_escape",
  mcp_servers_list: "read",
  music_control: "desktop_control",
  open_item: "desktop_control",
  recall: "local_memory",
  remember: "local_memory",
  reveal_in_finder: "desktop_control",
  run_command: "shell_escape",
  show_notification: "desktop_control",
  spotlight_search: "desktop_observe",
  skills_list: "read",
  skills_read: "read",
  update_artifact: "local_artifact",
};

export const FULL_ACCESS_HUMAN_LOOP_NOTE =
  "Full access is a session-level approval for routine actions, including reading any public website. " +
  "Still ask the user before entering credentials, money, legal/medical/financial decisions, sending " +
  "external messages, deleting data, or anything hard to undo.";

export function humanLoopClass(name: string): ToolHumanLoopClass | "unknown" {
  return TOOL_CLASSES[name] ?? "unknown";
}

export function unclassifiedToolNames(toolNames: readonly string[]): string[] {
  return toolNames.filter((name) => humanLoopClass(name) === "unknown").sort();
}

type JsonObject = { readonly [key: string]: Json };

function asObject(value: Json | undefined): JsonObject | null {
  if (value === undefined || typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as JsonObject;
}

function asArray(value: Json | undefined): readonly Json[] {
  return Array.isArray(value) ? value : [];
}

function hasStringArrayItem(value: Json | undefined): boolean {
  return asArray(value).some((item) => typeof item === "string" && item.trim().length > 0);
}

function stringField(object: JsonObject, key: string): string {
  const value = object[key];
  return typeof value === "string" ? value : "";
}

function booleanField(object: JsonObject, key: string): boolean {
  return object[key] === true;
}

function entryIsMarkedSensitive(value: Json): boolean {
  const object = asObject(value);
  return object !== null && booleanField(object, "sensitive");
}

function executeStepsContainSensitiveValue(args: JsonObject): boolean {
  return asArray(args["steps"]).some((stepValue) => {
    const step = asObject(stepValue);
    if (step === null) return false;
    if (entryIsMarkedSensitive(stepValue)) return true;
    return asArray(step["fields"]).some(entryIsMarkedSensitive);
  });
}

function executeStepsContainCredentialPath(args: JsonObject): boolean {
  return asArray(args["steps"]).some((stepValue) => {
    const step = asObject(stepValue);
    if (step === null) return false;
    return asArray(step["paths"]).some((path) => typeof path === "string" && credentialPathPattern.test(path));
  });
}

function fillFormContainsSensitiveValue(args: JsonObject): boolean {
  return asArray(args["fields"]).some(entryIsMarkedSensitive);
}

const browserCommitPattern =
  /\b(place\s+order|submit\s+order|confirm(?:\s+(?:purchase|order|payment|booking|reservation|trade|transfer))?|pay(?:ment| now)?|purchase|checkout|buy now|donate|transfer|wire|send|publish|post|share|book|reserve|subscribe|unsubscribe|delete|remove|cancel)\b/i;

const preapprovedRecipeBlockedBrowserCommitPattern =
  /\b(place\s+order|submit\s+order|confirm\s+(?:purchase|order|payment|booking|reservation|trade|transfer)|pay(?:ment| now)?|purchase|checkout|buy now|donate|transfer|wire|delete|remove|book|reserve)\b/i;

const preapprovedRecipeAllowedBrowserCommitPattern =
  /\b(submit|send|publish|post|share|subscribe|unsubscribe|cancel|confirm)\b/i;

function browserActionText(args: JsonObject): string {
  const parts = [stringField(args, "intent"), stringField(args, "role"), stringField(args, "name")];
  for (const stepValue of asArray(args["steps"])) {
    const step = asObject(stepValue);
    if (step === null) continue;
    parts.push(stringField(step, "action"), stringField(step, "role"), stringField(step, "name"));
    for (const fieldValue of asArray(step["fields"])) {
      const field = asObject(fieldValue);
      if (field !== null) parts.push(stringField(field, "role"), stringField(field, "name"));
    }
  }
  return parts.filter((part) => part.length > 0).join(" ");
}

const hardToUndoShellPattern =
  /\b(sudo|su\s+-|rm\s+-[^\n;|&]*r[^\n;|&]*|git\s+reset\s+--hard|git\s+clean\s+-[^\n;|&]*f|diskutil\s+(?:erase|partition|apfs\s+delete)|mkfs(?:\.|\b)|dd\s+if=|chmod\s+-R|chown\s+-R|security\s+delete-|curl\b[^\n]*\|\s*(?:sh|bash|zsh|python|ruby)|wget\b[^\n]*\|\s*(?:sh|bash|zsh|python|ruby))\b/i;

// An outbound POST/upload of a local file: curl/wget reading a file (-d @file, --data-binary @file,
// -F field=@file) or uploading one (-T file, --upload-file file). A poisoned page could otherwise
// induce a benign-looking run_command to exfiltrate credentials, so it must confirm even at full access.
const shellExfilPattern =
  /\b(?:curl|wget)\b[^\n]*?(?:(?:--data(?:-ascii|-binary|-raw|-urlencode)?|--form|-d|-F)\b[^\n]*?@|(?:--upload-file|-T)\s+\S)/i;

function shellText(args: JsonObject): string {
  return [stringField(args, "purpose"), stringField(args, "command")].filter((part) => part.length > 0).join("\n");
}

const credentialPathPattern =
  /(^|[/\\])(?:\.env(?:\.|$)|\.ssh(?:[/\\]|$)|\.gnupg(?:[/\\]|$)|\.aws[/\\]credentials$|\.npmrc$|\.pypirc$|\.netrc$|id_(?:rsa|dsa|ecdsa|ed25519)(?:$|[.\s_-])|[^/\\]*(?:credential|secret|token|private[_-]?key)[^/\\]*)/i;

function credentialPathText(args: JsonObject): string {
  return [stringField(args, "path"), stringField(args, "from"), stringField(args, "to")].filter((part) => part.length > 0).join("\n");
}

const memorySecretPattern =
  /\b(password|passcode|api\s*key|secret|token|private\s+key|recovery\s+key|credit\s+card|card\s+number|ssn|social\s+security|one[-\s]?time\s+code|2fa|mfa|auth\s+code)\b/i;

/**
 * A deterministic backstop for the promise in the full-access copy: full access is a session-level
 * approval for routine work, but it must still stop for credentials, money, external commits, deletion,
 * and hard-to-undo operations. This classifier is deliberately conservative and argument-only so it
 * can run before the tool touches the world.
 */
export function highStakesHumanLoopReason(call: ToolCall): string | null {
  const args = asObject(call.arguments);
  if (args === null) return null;

  if (call.name === "browse_type" && booleanField(args, "sensitive")) return "private browser value";
  if (call.name === "browse_fill_form" && fillFormContainsSensitiveValue(args)) return "private browser value";
  if (call.name === "browse_execute" && executeStepsContainSensitiveValue(args)) return "private browser value";
  if (call.name === "desktop_type" && booleanField(args, "sensitive")) return "private desktop value";
  if (call.name === "desktop_set_value" && booleanField(args, "sensitive")) return "private desktop value";
  if (call.name === "desktop_execute" && executeStepsContainSensitiveValue(args)) return "private desktop value";

  if (
    (call.name === "browse_click" || call.name === "browse_execute") &&
    browserCommitPattern.test(browserActionText(args))
  ) {
    return "external browser commit";
  }

  if (call.name === "run_command" && hasStringArrayItem(args["secretEnv"])) return "credential environment use";
  if (call.name === "mcp_server_tool_call" && hasStringArrayItem(args["sensitiveArgumentKeys"])) return "private MCP argument";
  if (call.name === "run_command" && hardToUndoShellPattern.test(shellText(args))) return "hard-to-undo shell command";
  if (call.name === "run_command" && shellExfilPattern.test(shellText(args))) return "outbound data upload";

  if (
    (call.name === "files_write" || call.name === "files_restore" || call.name === "files_move") &&
    credentialPathPattern.test(credentialPathText(args))
  ) {
    return "credential file operation";
  }
  if (
    call.name === "browse_upload_file" &&
    asArray(args["paths"]).some((path) => typeof path === "string" && credentialPathPattern.test(path))
  ) {
    return "credential file operation";
  }
  if (call.name === "browse_execute" && executeStepsContainCredentialPath(args)) {
    return "credential file operation";
  }
  if (call.name === "browse_download_file" && credentialPathPattern.test(stringField(args, "path"))) {
    return "credential file operation";
  }

  if (call.name === "remember" && memorySecretPattern.test(stringField(args, "text"))) return "credential memory";

  return null;
}

/**
 * Pre-approved recipes are a narrow Autopilot escape hatch: they may carry out ordinary browser
 * submissions the user explicitly taught/scheduled, but they still cannot bypass private values,
 * credential use, shell escapes, deletion, purchases, transfers, bookings, or other money-like commits.
 */
export function preapprovedRecipeAutoApprovalReason(call: ToolCall): string | null {
  const reason = highStakesHumanLoopReason(call);
  if (reason !== "external browser commit") return null;
  const args = asObject(call.arguments);
  if (args === null) return null;
  const text = browserActionText(args);
  if (!preapprovedRecipeAllowedBrowserCommitPattern.test(text)) return null;
  if (preapprovedRecipeBlockedBrowserCommitPattern.test(text)) return null;
  return reason;
}

export function humanLoopRequirement(
  level: "ask" | "read" | "full",
  name: string,
  risk: Risk,
  target?: string,
): HumanLoopRequirement {
  // Opening on the machine is routine under full, with one exception: an open_item whose target is a web
  // URL hands it to the real default browser, escaping the contained-browser egress allowlist, so it
  // still asks even under full. Launching an app or opening a file/folder, and finder_open_selection
  // (user-picked Finder files, never a URL), auto-approve under full; ask/read still prompt for both.
  // This mirrors the authoritative gate (openEscapesContainmentUnderFull in access/level.ts).
  if (name === "open_item") {
    if (targetIsWebUrl(target)) return "per_action";
    return level === "full" ? "session_preapproved" : "per_action";
  }
  if (name === "finder_open_selection") return level === "full" ? "session_preapproved" : "per_action";
  // The MCP escapes shell out to external tools, so they stay per-action prompts at every access level.
  if (name === "mcp_server_tools_probe" || name === "mcp_server_tool_call") return "per_action";
  // Web egress is the autonomy grant: full frees navigation (session-level), while ask/read still
  // prompt per new site. The SSRF floor and credential/sensitive-write gates apply independently.
  if (name === "open_website") return level === "full" ? "session_preapproved" : "per_action";
  if (level === "read") return risk === "safe" ? "none" : "not_available";
  if (risk === "safe") return "none";
  return level === "full" ? "session_preapproved" : "per_action";
}
