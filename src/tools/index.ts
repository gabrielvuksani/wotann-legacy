import { createRegistry } from "./registry";
import type { ToolRegistry } from "./registry";
import type { RegisteredTool } from "./types";
import { filesSearch } from "./builtins/files-search";
import { filesRead } from "./builtins/files-read";
import { filesReadMany } from "./builtins/files-read-many";
import { filesList } from "./builtins/files-list";

export { createRegistry } from "./registry";
export { defineTool } from "./define";
export type { ToolRegistry } from "./registry";
export type { RegisteredTool, ToolContext, ToolResult, ToolSpec } from "./types";

/** The read-only find-and-summarize verbs available by default. */
export function defaultTools(): readonly RegisteredTool[] {
  return [filesSearch, filesRead, filesReadMany, filesList];
}

/** A registry of just the default toolset (no memory tools). */
export function defaultRegistry(): ToolRegistry {
  return createRegistry(defaultTools());
}
