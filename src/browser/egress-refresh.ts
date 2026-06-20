import { CdpClient } from "./cdp";
import { egressAllowlistAssignmentScript, egressGuardScript } from "./egress-guard";

export type GuardScriptMap = Map<string, string>;

async function send<T = unknown>(
  c: CdpClient,
  method: string,
  params: Record<string, unknown>,
  sessionId: string,
): Promise<T | undefined> {
  try {
    return await c.send<T>(method, params, sessionId);
  } catch {
    return undefined;
  }
}

export async function installEgressGuard(
  c: CdpClient,
  sessionId: string,
  allowlist: readonly string[],
  guardScripts: GuardScriptMap,
  freeEgress = false,
): Promise<void> {
  const guard = await send<{ identifier?: string }>(
    c,
    "Page.addScriptToEvaluateOnNewDocument",
    { source: egressGuardScript(allowlist, freeEgress) },
    sessionId,
  );
  if (typeof guard?.identifier === "string") guardScripts.set(sessionId, guard.identifier);
}

export async function refreshEgressGuards(
  c: CdpClient,
  sessionIds: readonly string[],
  allowlist: readonly string[],
  guardScripts: GuardScriptMap,
  freeEgress = false,
): Promise<void> {
  // Reinstall the document-start wrapper (new allowlist + free-egress baked into NEXT loads) AND push the
  // live state onto the CURRENT document, so a mid-session allowlist or access-level change takes effect now.
  const assignment = egressAllowlistAssignmentScript(allowlist, freeEgress);
  for (const sessionId of sessionIds) {
    const existing = guardScripts.get(sessionId);
    if (existing !== undefined) {
      await send(c, "Page.removeScriptToEvaluateOnNewDocument", { identifier: existing }, sessionId);
      guardScripts.delete(sessionId);
    }
    await installEgressGuard(c, sessionId, allowlist, guardScripts, freeEgress);
    await send(c, "Runtime.evaluate", { expression: assignment }, sessionId);
  }
}
