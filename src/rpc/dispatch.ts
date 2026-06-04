import { methods } from "./dispatcher.generated";
import { RpcError } from "./errors";
import type { RegisteredMethod, RpcContext } from "./method";
import type { RpcRequest, RpcResponse } from "./types";

const registry = new Map<string, RegisteredMethod>(
  methods.map((m) => [m.name, m] as [string, RegisteredMethod]),
);

/** The method names this router can serve. */
export function methodNames(): readonly string[] {
  return [...registry.keys()].sort();
}

/**
 * Route one request to its method. Always resolves to an `RpcResponse` - unknown
 * methods and thrown errors become structured failures, never crashes.
 */
export async function dispatch(request: RpcRequest, ctx: RpcContext): Promise<RpcResponse> {
  const method = registry.get(request.method);
  if (!method) {
    return {
      id: request.id,
      ok: false,
      error: { code: "method_not_found", message: `unknown method: ${request.method}` },
    };
  }
  try {
    const result = await method.invoke(request.params, ctx);
    return { id: request.id, ok: true, result };
  } catch (err) {
    const code = err instanceof RpcError ? err.code : "internal_error";
    const message = err instanceof Error ? err.message : String(err);
    return { id: request.id, ok: false, error: { code, message } };
  }
}
