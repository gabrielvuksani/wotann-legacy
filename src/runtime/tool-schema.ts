import { zodToJsonSchema } from "zod-to-json-schema";
import type { Json } from "../shared/json";
import type { ToolSchema } from "../providers/types";
import type { RegisteredTool } from "../tools/types";

/**
 * Present the registry's tools to a model as JSON-Schema function definitions.
 * Each tool declares its arguments once, in zod; this derives the wire schema -
 * a single source of truth, converted at the boundary.
 */
export function toToolSchemas(tools: readonly RegisteredTool[]): ToolSchema[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: zodToJsonSchema(tool.schema, { $refStrategy: "none" }) as unknown as Json,
  }));
}
