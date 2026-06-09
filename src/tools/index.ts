import { createRegistry } from "./registry";
import type { ToolRegistry } from "./registry";
import type { RegisteredTool } from "./types";
import { filesSearch } from "./builtins/files-search";
import { filesRead } from "./builtins/files-read";
import { filesReadMany } from "./builtins/files-read-many";
import { filesList } from "./builtins/files-list";
import { filesWrite, filesRestore } from "./builtins/files-write";
import { filesMove } from "./builtins/files-move";
import { systemOpen } from "./builtins/system-open";
import { askQuestion } from "./builtins/ask-question";
import { askSubagents } from "./builtins/subagents";
import { macosTools } from "./macos/index";
import { skillTools } from "../skills";
import { mcpTools } from "../mcp";

export { createRegistry } from "./registry";
export { defineTool } from "./define";
export type { ToolRegistry } from "./registry";
export type { RegisteredTool, ToolContext, ToolResult, ToolSpec } from "./types";

/**
 * The default toolset: the read-only find-and-summarize verbs, the first reversible *action* verbs
 * (write/restore, gated by confirmation), opening things on the machine (open_item, which always
 * asks), asking the user a structured question (ask_question, safe), and - on macOS - the native-app
 * automation verbs (add a reminder / calendar event / note, draft an email; macosTools() is empty off
 * darwin). The browser verbs are added separately when the browser is enabled.
 */
export function defaultTools(): readonly RegisteredTool[] {
  return [
    filesSearch,
    filesRead,
    filesReadMany,
    filesList,
    filesWrite,
    filesRestore,
    filesMove,
    systemOpen,
    askQuestion,
    askSubagents,
    ...skillTools(),
    ...mcpTools(),
    ...macosTools(),
  ];
}

/** A registry of just the default toolset (no memory tools). */
export function defaultRegistry(): ToolRegistry {
  return createRegistry(defaultTools());
}
