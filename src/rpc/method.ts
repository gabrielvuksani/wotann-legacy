import type { z } from "zod";
import type { Json } from "../shared/json";
import type { RuntimeServices } from "../runtime/services";
import type { TurnHub } from "./turns";
import { RpcInvalidParams } from "./errors";

/** What a method handler is given: the wired runtime services and the streaming turn hub. */
export interface RpcContext {
  readonly services: RuntimeServices;
  /**
   * The per-session event hub. `chat.send` begins a turn here and streams its progress to
   * subscribers; `chat.approve`/`chat.cancel` settle and abort it. Transport-neutral: the
   * daemon backs it with SSE, but nothing in `rpc/` knows that.
   */
  readonly turns: TurnHub;
}

/**
 * A method after registration: parameter typing is erased to a uniform
 * `invoke(rawParams, ctx)` that validates then runs - so the dispatcher holds a
 * homogeneous list and routing stays trivial.
 */
export interface RegisteredMethod {
  readonly name: string;
  invoke(rawParams: Json, ctx: RpcContext): Promise<Json>;
}

export interface MethodSpec<P> {
  readonly name: string;
  readonly params: z.ZodType<P>;
  handle(params: P, ctx: RpcContext): Json | Promise<Json>;
}

export function defineMethod<P>(spec: MethodSpec<P>): RegisteredMethod {
  return {
    name: spec.name,
    async invoke(rawParams: Json, ctx: RpcContext): Promise<Json> {
      const parsed = spec.params.safeParse(rawParams);
      if (!parsed.success) {
        throw new RpcInvalidParams(`invalid params for ${spec.name}: ${parsed.error.message}`);
      }
      return await spec.handle(parsed.data, ctx);
    },
  };
}
