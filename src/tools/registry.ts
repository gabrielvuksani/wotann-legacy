import type { Risk } from "../core/types";
import type { RegisteredTool } from "./types";

/** An immutable lookup over a fixed set of tools. No tools are added after creation. */
export interface ToolRegistry {
  list(): readonly RegisteredTool[];
  get(name: string): RegisteredTool | undefined;
  has(name: string): boolean;
  /** Risk of a named tool; unknown tools are treated as `destructive` (fail safe). */
  riskOf(name: string): Risk;
}

// Provider function-name constraint (OpenAI Responses + chat/completions): no dots.
const TOOL_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function createRegistry(tools: readonly RegisteredTool[]): ToolRegistry {
  const map = new Map<string, RegisteredTool>();
  for (const tool of tools) {
    if (!TOOL_NAME_RE.test(tool.name)) {
      throw new Error(
        `invalid tool name ${JSON.stringify(tool.name)} — must match ${String(TOOL_NAME_RE)} (provider constraint: no dots)`,
      );
    }
    if (map.has(tool.name)) {
      throw new Error(`duplicate tool name: ${tool.name}`);
    }
    map.set(tool.name, tool);
  }
  const all: readonly RegisteredTool[] = [...map.values()];
  return {
    list: () => all,
    get: (name) => map.get(name),
    has: (name) => map.has(name),
    riskOf: (name) => map.get(name)?.risk ?? "destructive",
  };
}
