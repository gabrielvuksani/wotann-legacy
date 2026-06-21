import { z } from "zod";
import { defineMethod } from "../method";
import type { RegisteredTool } from "../../tools/types";
import type { Json } from "../../shared/json";
import { desktopAvailable } from "../../tools/macos/computer-use";

/**
 * tools.list - enumerate the agent's abilities for a paired client (a "what can Wotann do" / onboarding
 * surface). It reads the SAME registry the model uses (ctx.services.registry), so the catalog is exactly
 * what the agent can actually run on this machine: the file verbs, the web verbs (when the browser is on),
 * the macOS app and screen verbs (on a Mac), durable memory, the shell, and the Canvas tools. The raw
 * tool name and its risk come from the registry; the label and the one-line description are written here
 * in the same plain-language voice as the consent cards, so a non-technical person reads "Search your
 * files", not "files_search". desktop_* report `available` from the cheap is-the-helper-installed check
 * (so the surface can grey them out until the user sets up computer-use); everything else is available.
 */

/** A plain-language tier: the labels group naturally by what part of the world they touch. */
export type ToolCategory = "files" | "browser" | "desktop" | "memory" | "system" | "other";

/** One ability, in consumer-friendly terms. `risk`/`name` come from the registry; the rest is authored. */
export interface ToolInfo {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly risk: "safe" | "caution";
  readonly category: ToolCategory;
  readonly available: boolean;
}

/** The authored, plain-language voice for a tool: a short name and a one-sentence description. */
interface ToolCopy {
  readonly label: string;
  readonly description: string;
}

/**
 * Plain-language copy for every tool the registry can hold, keyed by its registry name. Derived from
 * each tool's purpose and the consent copy in config.ts - consumer-friendly, never the raw verb. A tool
 * absent from this table still appears (with a humanized fallback), so a newly added verb is never hidden.
 */
const TOOL_COPY: Readonly<Record<string, ToolCopy>> = {
  // Files - read and change things in the working folder.
  files_search: { label: "Search your files", description: "Find files in the working folder by name or by what is inside them." },
  files_read: { label: "Read a file", description: "Open and read a text file from the working folder." },
  files_read_many: { label: "Read several files", description: "Read a batch of text files from the working folder at once." },
  files_list: { label: "Browse your files", description: "List the files in the working folder, biggest first." },
  files_write: { label: "Write a file", description: "Create or change a file in the working folder, with a one-step undo." },
  files_restore: { label: "Undo a file change", description: "Put a file back to how it was before the last change." },
  files_move: { label: "Move or rename a file", description: "Move or rename a file in the working folder without overwriting anything." },

  // Browser - read and operate the web in the agent's own browser.
  browse_read: { label: "Read a web page", description: "Open a web page and read what is on it." },
  browse_get_text: { label: "Read page text", description: "Read just the visible text from the web page that is open." },
  browse_find_text: { label: "Find page text", description: "Find text on the open page, show snippets and action targets, and optionally scroll to a match." },
  browse_wait_for: { label: "Wait for a page", description: "Wait for text, URL changes, or a control to appear or disappear on the current page." },
  browse_extract: { label: "Extract page items", description: "Pull links, headings, buttons, fields, forms, tables, or lists from the current page, with suggested actions for links, buttons, fields, fillable forms, and complex form controls." },
  browse_tabs: { label: "List browser tabs", description: "Show the tabs open in the agent's browser." },
  browse_switch_tab: { label: "Switch browser tabs", description: "Move the agent's browser back to another open tab." },
  browse_blocked_requests: { label: "Show blocked web requests", description: "Explain which off-list sites the browser blocked." },
  browse_screenshot: { label: "See page image", description: "Capture the browser viewport or a zoomed page region as an image with review metadata." },
  browse_hover: { label: "Hover on a page", description: "Move over a page control to reveal menus, tooltips, previews, or hover-only actions from the current page state." },
  browse_click: { label: "Click on a page", description: "Click a button or link on the current page state." },
  browse_type: { label: "Type on a page", description: "Type into or replace text in a field; private fields need explicit sensitive approval." },
  browse_select: { label: "Choose a page option", description: "Select an option in a native web dropdown from the current page state." },
  browse_upload_file: { label: "Upload a page file", description: "Attach files from the working folder to a web file picker on the current page state." },
  browse_download_file: { label: "Download a page file", description: "Click a page control, wait for the browser download to finish, and save the file into the working folder." },
  browse_fill_form: { label: "Fill a web form", description: "Fill several fields in one confirmed step; private fields stay hidden and require explicit approval." },
  browse_fill_credentials: { label: "Fill a saved login", description: "Fill one of your saved logins into the matching site's form. The secret is never shown to the agent and only fills on the exact site it was saved for, over https." },
  browse_execute: { label: "Run a web plan", description: "Run confirmed page actions, wait for content or redirects, extract/check page evidence, return step and blocked-site receipts, verify the result, roll back on failure, and require explicit approval for private fields." },
  browse_press: { label: "Press a key on a page", description: "Press a key, like Enter, on the current page state." },
  browse_scroll: { label: "Scroll a page", description: "Scroll the open page to load or reveal more content." },
  browse_back: { label: "Go back a page", description: "Return to the previous web page." },
  browse_undo: { label: "Return web page state", description: "Go back to the page URL from before the last browser action; this does not delete server-side changes." },

  // Desktop - act on the wider machine and other apps' screens (macOS).
  open_item: { label: "Open something", description: "Open a file, folder, app, or web address on your computer. A web address always asks first; opening an app, file, or folder follows the conversation's access level." },
  desktop_list_windows: { label: "List app windows", description: "Show running Mac apps and windows so Wotann can pick the right desktop target." },
  desktop_context: { label: "Check current Mac context", description: "Show the frontmost Mac app, focused window, and nearby open apps before choosing what to do." },
  desktop_focus_window: { label: "Focus an app window", description: "Bring a running Mac app or one of its windows forward before acting on it." },
  desktop_list_controls: { label: "List screen controls", description: "Show actionable Mac app controls with suggested click, field, or draft plan arguments before using pixels." },
  desktop_read: { label: "Look at the screen", description: "Read what is on the screen in a Mac app to decide what to do." },
  desktop_screenshot: { label: "See the screen image", description: "Capture the screen or a single app window as an image when visual fallback is needed." },
  desktop_wait_for: { label: "Wait for the screen", description: "Wait for text or a control to appear or disappear in a Mac app." },
  desktop_close_window: { label: "Close a window", description: "Ask a Mac app window to close with its native close button; save or discard sheets still require review." },
  desktop_click: { label: "Click on the screen", description: "Click a button or control in a Mac app on the screen." },
  desktop_click_point: { label: "Click a screen point", description: "Click a point chosen from the latest screen image, including app-window geometry when provided." },
  desktop_double_click_point: { label: "Double-click a screen point", description: "Double-click a point chosen from the latest screen image to open or select a visual item." },
  desktop_right_click_point: { label: "Right-click a screen point", description: "Right-click a point chosen from the latest screen image to open a context menu." },
  desktop_drag_point: { label: "Drag on the screen", description: "Drag between two points chosen from the latest screen image, including app-window geometry when provided." },
  desktop_execute: { label: "Run a Mac app plan", description: "Run several confirmed Mac app actions as one audited task with focus, read, field, and check receipts, plus suggested next actions when a step misses." },
  desktop_type: { label: "Type on the screen", description: "Type into the focused Mac app field; private values require explicit sensitive approval." },
  desktop_set_value: { label: "Set a screen field", description: "Set a named Mac app text field directly by role or label; private values require explicit sensitive approval." },
  desktop_key: { label: "Press a key", description: "Press a single key on the screen, like Return or Tab." },
  desktop_shortcut: { label: "Press a shortcut", description: "Press a Mac keyboard shortcut, such as Command-F or Command-S, in the focused app." },
  desktop_scroll: { label: "Scroll the screen", description: "Scroll the frontmost Mac app to reveal more content." },
  clipboard_read: { label: "Read your clipboard", description: "Read the text you last copied to the clipboard." },
  clipboard_write: { label: "Copy to your clipboard", description: "Put text on your clipboard so you can paste it." },
  reveal_in_finder: { label: "Show a file in Finder", description: "Open a Finder window with a file or folder highlighted." },
  finder_selection: { label: "Read Finder selection", description: "Read the files and folders currently selected in Finder with exact reveal/open follow-up arguments, without opening them." },
  finder_open_selection: { label: "Open Finder selection", description: "Open the current Finder selection with the default Mac app; asks first unless the conversation has full access." },
  spotlight_search: { label: "Search your Mac", description: "Use Spotlight to find likely files in your Home folder or the working folder, with exact reveal/open follow-up arguments and without opening them." },
  show_notification: { label: "Show a notification", description: "Put a native notification on your Mac." },
  music_control: { label: "Control Music", description: "Play, pause, or skip tracks in the Music app." },

  // Apps - put things into the user's native Mac apps. These act on real personal data (desktop tier).
  add_reminder: { label: "Add a reminder", description: "Add a reminder to your Reminders app." },
  add_calendar_event: { label: "Add a calendar event", description: "Add an event to your Calendar." },
  create_note: { label: "Make a note", description: "Create a note in your Notes app." },
  draft_email: { label: "Draft an email", description: "Open a Mail draft for you to review and send yourself." },

  // Memory - the agent's durable knowledge of the user.
  remember: { label: "Remember something", description: "Save a lasting fact about you to recall in future chats." },
  recall: { label: "Recall something", description: "Look through what it already knows about you." },
  forget: { label: "Forget something", description: "Remove one thing it remembered about you, when you ask." },

  // System - the general-purpose escape hatch.
  run_command: { label: "Run a command", description: "Run a command on your computer when no other tool fits." },

  // Conversation + Canvas - abilities that cross no boundary (they bucket as other).
  ask_question: { label: "Ask you a question", description: "Ask you a short question when it needs a decision to continue." },
  ask_subagents: {
    label: "Ask specialist reviewers",
    description: "Ask several read-only specialist subagents for bounded perspectives, then synthesize their findings.",
  },
  skills_list: { label: "Find local skills", description: "List reusable workflow instructions from workspace and user SKILL.md folders." },
  skills_read: { label: "Read a local skill", description: "Read one reusable workspace or user workflow so Wotann can follow its instructions before acting." },
  mcp_servers_list: { label: "Find MCP servers", description: "List configured MCP servers from workspace and user config files with secrets redacted." },
  mcp_server_read: { label: "Read MCP config", description: "Review one configured MCP server entry safely, without starting it or exposing secret values." },
  mcp_server_tools_probe: { label: "Check MCP tools", description: "Connect to one approved MCP server briefly to list its advertised tools, then disconnect without calling them." },
  mcp_server_tool_call: { label: "Call an MCP tool", description: "With approval, connect to one MCP server, call one advertised tool once with JSON arguments, return bounded redacted output, then disconnect." },
  update_artifact: { label: "Edit the open document", description: "Rewrite the document you have open in the Canvas." },
  make_comparison: { label: "Build a comparison", description: "Make a side-by-side comparison table to review in the Canvas." },
  make_admin_case: {
    label: "Build an admin case",
    description: "Create a reviewable case file with evidence, draft text, a browser execution plan, and a submission plan for refunds, cancellations, disputes, billing issues, account support, or tickets.",
  },
};

/** Turn a raw tool name into a readable label when it is missing from the copy table (fallback only). */
function humanizeName(name: string): string {
  const words = name.replace(/_/g, " ").trim();
  return words.length > 0 ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

/**
 * Bucket a tool into a plain-language tier by its name. Pure. Mirrors how the toolset is grouped:
 * files_* -> files; the web verbs -> browser; the screen/app/clipboard/open verbs -> desktop;
 * the memory verbs -> memory; the shell -> system; everything else (the Canvas tools) -> other.
 */
export function categoryOf(name: string): ToolCategory {
  if (name.startsWith("files_")) return "files";
  if (name.startsWith("browse_")) return "browser"; // open_website is a pseudo-tool, never registered
  if (
    name.startsWith("desktop_") ||
    name.startsWith("clipboard_") ||
    name === "open_item" ||
    name === "reveal_in_finder" ||
    name === "finder_selection" ||
    name === "finder_open_selection" ||
    name === "spotlight_search" ||
    name === "add_reminder" ||
    name === "add_calendar_event" ||
    name === "create_note" ||
    name === "draft_email" ||
    name === "show_notification" ||
    name === "music_control"
  ) {
    return "desktop";
  }
  if (name === "remember" || name === "recall" || name === "forget") return "memory";
  if (name === "run_command") return "system";
  return "other";
}

/**
 * Project one registered tool into its consumer-facing descriptor (the `ToolInfo` shape, as plain JSON
 * so it can cross the RPC boundary). `risk` is narrowed to the two values the default toolset actually
 * uses (safe / caution); a registry that somehow held a destructive tool would surface it as caution
 * (ask-first), which is the honest, fail-safe reading for this surface. `available` is computed once and
 * passed in, so the registry mapping stays a pure transform.
 */
function describeTool(tool: RegisteredTool, desktopReady: boolean): Json {
  const copy = TOOL_COPY[tool.name] ?? { label: humanizeName(tool.name), description: humanizeName(tool.name) };
  const risk: ToolInfo["risk"] = tool.risk === "safe" ? "safe" : "caution";
  const category = categoryOf(tool.name);
  // Only the screen verbs depend on the computer-use sidecar being installed; everything else is ready.
  const available = category === "desktop" && tool.name.startsWith("desktop_") ? desktopReady : true;
  return { name: tool.name, label: copy.label, description: copy.description, risk, category, available };
}

export const method = defineMethod({
  name: "tools.list",
  params: z.object({}).optional(),
  handle(_params, ctx) {
    const desktopReady = desktopAvailable();
    const tools = ctx.services.registry.list().map((tool) => describeTool(tool, desktopReady));
    return { tools };
  },
});
