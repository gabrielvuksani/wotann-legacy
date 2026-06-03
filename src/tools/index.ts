import { createRegistry } from "./registry";
import type { ToolRegistry } from "./registry";
import { filesSearch } from "./builtins/files-search";
import { filesRead } from "./builtins/files-read";
import { filesReadMany } from "./builtins/files-read-many";
import { filesList } from "./builtins/files-list";

export { createRegistry } from "./registry";
export { defineTool } from "./define";
export type { ToolRegistry } from "./registry";
export type { RegisteredTool, ToolContext, ToolResult, ToolSpec } from "./types";

/** The default toolset for v0: the read-only find-and-summarize verbs. */
export function defaultRegistry(): ToolRegistry {
  return createRegistry([filesSearch, filesRead, filesReadMany, filesList]);
}
