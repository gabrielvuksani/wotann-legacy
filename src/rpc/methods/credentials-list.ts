import { z } from "zod";

import type { Json } from "../../shared/json";
import { defineMethod } from "../method";

/**
 * `credentials.list` - list stored logins, REDACTED: id + domain + username ONLY, never the secret.
 * An unwired daemon returns an honestly empty list (the providers.awayCredentials pattern).
 */
export const method = defineMethod({
  name: "credentials.list",
  params: z.object({}).optional(),
  async handle(_params, ctx): Promise<Json> {
    const store = ctx.services.credentialStore;
    if (store === undefined) return { credentials: [] };
    // Map to plain Json objects; the redacted shape (id/domain/username) already carries no secret.
    return { credentials: (await store.list()).map(({ id, domain, username }) => ({ id, domain, username })) };
  },
});
