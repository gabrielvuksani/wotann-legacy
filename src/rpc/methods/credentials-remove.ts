import { z } from "zod";

import type { Json } from "../../shared/json";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";

/**
 * `credentials.remove` - delete a stored login by id. Returns whether anything was removed. No secret is
 * ever involved in the request or the response.
 */
export const method = defineMethod({
  name: "credentials.remove",
  params: z.object({ id: z.string().min(1) }),
  async handle(params, ctx): Promise<Json> {
    const store = ctx.services.credentialStore;
    if (store === undefined) throw new RpcInvalidParams("the credential vault is not available on this daemon");
    return await store.remove(params.id);
  },
});
