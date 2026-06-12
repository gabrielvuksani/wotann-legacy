import type { z } from "zod";
import type { Json } from "../shared/json";
import type { RegisteredTool, ToolContext, ToolResult, ToolSpec } from "./types";

function structuredErrorData(err: unknown): Json | undefined {
  if (!(err instanceof Error) || !("toolData" in err)) return undefined;
  return (err as Error & { readonly toolData?: Json }).toolData;
}

/**
 * Wrap a tool spec into a uniform `RegisteredTool`. The returned `invoke`:
 *  1. validates raw arguments against the schema (boundary validation),
 *  2. runs the tool, and
 *  3. converts any thrown error into `{ ok: false, content }`.
 * It therefore never throws - failures are values the model can read and react to.
 */
export function defineTool<A>(spec: ToolSpec<A>): RegisteredTool {
  return {
    name: spec.name,
    description: spec.description,
    risk: spec.risk,
    parallelizable: spec.parallelizable === true,
    schema: spec.schema as z.ZodType<unknown>,
    async invoke(rawArgs: Json, ctx: ToolContext): Promise<ToolResult> {
      const parsed = spec.schema.safeParse(rawArgs);
      if (!parsed.success) {
        return {
          ok: false,
          content: `invalid arguments for ${spec.name}: ${parsed.error.message}`,
        };
      }
      try {
        return await spec.run(parsed.data, ctx);
      } catch (err) {
        const data = structuredErrorData(err);
        return {
          ok: false,
          content: `${spec.name} failed: ${err instanceof Error ? err.message : String(err)}`,
          ...(data !== undefined ? { data } : {}),
        };
      }
    },
  };
}
