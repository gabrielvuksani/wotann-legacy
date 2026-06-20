import type { CredentialStore } from "../secrets";
import type { ToolContext } from "../tools/types";

type ResolveCredential = NonNullable<ToolContext["resolveCredential"]>;

/**
 * Adapt the credential vault's origin-scoped resolution into the narrow capability the browser fill
 * tool receives (`ToolContext.resolveCredential`). The store does the security work: it enforces https
 * plus exact-or-subdomain against the LIVE page origin and fails closed on a corrupt vault. This adapter
 * only flattens the `{ ok, record }` result into the tool's flat shape and returns the secret so the
 * fill can type it server-side - the secret is never logged here and never returned to the model.
 * Returns undefined when no vault is wired (CLI / tests without a store), leaving the fill tool inert.
 */
export function credentialResolver(store: CredentialStore | undefined): ResolveCredential | undefined {
  if (store === undefined) return undefined;
  const resolve: ResolveCredential = async (input) => {
    const resolved = await store.resolveForOrigin(input.originUrl, {
      ...(input.id !== undefined ? { id: input.id } : {}),
      ...(input.domain !== undefined ? { domain: input.domain } : {}),
    });
    return resolved.ok
      ? {
          ok: true,
          id: resolved.record.id,
          domain: resolved.record.domain,
          username: resolved.record.username,
          secret: resolved.record.secret,
        }
      : { ok: false, reason: resolved.reason };
  };
  return resolve;
}
