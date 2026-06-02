import { z } from "zod";
import type { Json } from "../shared/json";

/** A request to invoke a named method with structured params. */
export interface RpcRequest {
  readonly id: string | number | null;
  readonly method: string;
  readonly params: Json;
}

export interface RpcErrorBody {
  readonly code: string;
  readonly message: string;
}

/** A response envelope: either a result or a structured error, echoing the id. */
export type RpcResponse =
  | { readonly id: string | number | null; readonly ok: true; readonly result: Json }
  | { readonly id: string | number | null; readonly ok: false; readonly error: RpcErrorBody };

const requestSchema = z.object({
  id: z.union([z.string(), z.number(), z.null()]).default(null),
  method: z.string().min(1),
  params: z.unknown().default({}),
});

/** Validate an incoming request (e.g. parsed from an HTTP body) into an RpcRequest. */
export function parseRpcRequest(raw: unknown): RpcRequest {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`invalid rpc request: ${parsed.error.message}`);
  }
  return {
    id: parsed.data.id,
    method: parsed.data.method,
    params: (parsed.data.params ?? {}) as Json,
  };
}
