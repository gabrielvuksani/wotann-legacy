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

export function createRegistry(tools: readonly RegisteredTool[]): ToolRegistry {
  const map = new Map<string, RegisteredTool>();
  for (const tool of tools) {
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
