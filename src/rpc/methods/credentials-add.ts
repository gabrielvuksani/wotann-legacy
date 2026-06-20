import { z } from "zod";

import type { Json } from "../../shared/json";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";

/**
 * `credentials.add` - store a login (domain + username + secret) in the owner-only vault. The secret
 * crosses only this local RPC into the daemon's 0o600 store; like `providers.awayCredentials`, the
 * daemon never logs it and never echoes it back. The response is the REDACTED credential (id + domain +
 * username only) so a UI can confirm the save without the secret ever leaving the daemon's trust boundary.
 */
export const method = defineMethod({
  name: "credentials.add",
  params: z.object({
    domain: z.string().min(1),
    username: z.string().min(1),
    secret: z.string().min(1),
  }),
  async handle(params, ctx): Promise<Json> {
    const store = ctx.services.credentialStore;
    if (store === undefined) throw new RpcInvalidParams("the credential vault is not available on this daemon");
    const result = await store.add({ domain: params.domain, username: params.username, secret: params.secret });
    if (!result.ok) {
      // Surface a validation reason WITHOUT ever including the secret in the message.
      const detail = result.reason === "invalid_domain" ? "the domain is not a valid web host" : result.reason.replace(/_/g, " ");
      throw new RpcInvalidParams(`could not save the login: ${detail}`);
    }
    const { id, domain, username } = result.credential;
    return { credential: { id, domain, username } };
  },
});
