/**
 * Thrown by a provider when the model rejected our credentials (e.g. a revoked or
 * invalid token) - as opposed to a transient network or model error. The driver
 * tags the turn with `errorKind: "auth"` so a client can trigger re-authentication.
 */
export class ProviderAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderAuthError";
  }
}
