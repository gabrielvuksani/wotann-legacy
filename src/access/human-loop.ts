import type { Risk } from "../core/types";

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
  browse_back: "browser_action",
  browse_blocked_requests: "read",
  browse_click: "browser_action",
  browse_execute: "browser_action",
  browse_extract: "read",
  browse_fill_form: "browser_action",
  browse_get_text: "read",
  browse_press: "browser_action",
  browse_read: "read",
  browse_screenshot: "read",
  browse_scroll: "browser_action",
  browse_switch_tab: "read",
  browse_tabs: "read",
  browse_type: "browser_action",
  browse_undo: "browser_action",
  browse_wait_for: "read",
  clipboard_read: "desktop_observe",
  clipboard_write: "desktop_control",
  create_note: "personal_app_write",
  desktop_click: "desktop_control",
  desktop_click_point: "desktop_control",
  desktop_key: "desktop_control",
  desktop_read: "desktop_observe",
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
  forget: "local_memory",
  make_comparison: "local_artifact",
  music_control: "desktop_control",
  open_item: "desktop_control",
  recall: "local_memory",
  remember: "local_memory",
  reveal_in_finder: "desktop_control",
  run_command: "shell_escape",
  show_notification: "desktop_control",
  update_artifact: "local_artifact",
};

export const FULL_ACCESS_HUMAN_LOOP_NOTE =
  "Full access is a session-level approval for routine actions. Still ask the user before credentials, " +
  "money, legal/medical/financial decisions, sending external messages, deleting data, or anything hard to undo.";

export function humanLoopClass(name: string): ToolHumanLoopClass | "unknown" {
  return TOOL_CLASSES[name] ?? "unknown";
}

export function unclassifiedToolNames(toolNames: readonly string[]): string[] {
  return toolNames.filter((name) => humanLoopClass(name) === "unknown").sort();
}

export function humanLoopRequirement(level: "ask" | "read" | "full", name: string, risk: Risk): HumanLoopRequirement {
  if (level === "read") return risk === "safe" ? "none" : "not_available";
  if (risk === "safe") return "none";
  return level === "full" ? "session_preapproved" : "per_action";
}
