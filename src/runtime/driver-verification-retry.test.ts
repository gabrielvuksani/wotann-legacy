import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import { scriptedProvider } from "../providers/scripted";
import type { ModelResponse } from "../core/types";
import type { Json } from "../shared/json";
import { defaultRegistry } from "../tools/index";
import { readEvents } from "../sessions/store";

function call(id: string, name: string, args: Json = {}): ModelResponse {
  return { content: "", toolCalls: [{ id, name, arguments: args }] };
}

describe("runtime/driver verification retry", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-verify-sess-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-verify-ws-"));
    await writeFile(join(ws, "notes.md"), "buy milk", "utf8");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ReturnType<typeof scriptedProvider>): RuntimeServices {
    return {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: ws,
      verify: true,
    };
  }

  test("reruns an inconclusive verifier once and uses the second verdict", async () => {
    const provider = scriptedProvider([
      call("c1", "files_search", { query: "notes" }),
      { content: "Found notes.", toolCalls: [] },
      { content: "VERDICT: unverified | CONFIDENCE: low | NOTE: thin evidence", toolCalls: [] },
      { content: "VERDICT: verified | CONFIDENCE: high | NOTE: enough evidence", toolCalls: [] },
    ]);

    const result = await runTurn(services(provider), "turnVerifyRetry", "find notes");

    expect(result.ok).toBe(true);
    expect(result.verdict).toEqual({ verdict: "verified", confidence: "high", note: "enough evidence" });
    expect(provider.calls).toHaveLength(4);

    const events = await readEvents(dir, "turnVerifyRetry");
    const verifications = events.filter((e) => e.kind === "verification");
    expect(verifications.map((e) => (e.data as { attempt?: unknown }).attempt)).toEqual([1, 2]);
    expect(verifications.map((e) => (e.data as { verdict?: unknown }).verdict)).toEqual(["unverified", "verified"]);
    expect(verifications.map((e) => (e.data as { evidenceGrade?: unknown }).evidenceGrade)).toEqual(["thin", "strong"]);
    expect(events.find((e) => e.kind === "verification_retry")?.data).toEqual({ reason: "unverified" });
  });

  test("does not rerun a hard contradiction, but does correct it once", async () => {
    const provider = scriptedProvider([
      call("c1", "files_search", { query: "notes" }),
      { content: "Done - found and saved your notes.", toolCalls: [] },
      { content: "VERDICT: contradicted | CONFIDENCE: high | NOTE: claimed success after failure", toolCalls: [] },
      { content: "I searched, but could not confirm the save - nothing was written. Want me to retry?", toolCalls: [] },
    ]);

    const result = await runTurn(services(provider), "turnVerifyContradicted", "find notes");

    expect(result.ok).toBe(true);
    expect(result.verdict).toEqual({
      verdict: "contradicted",
      confidence: "high",
      note: "claimed success after failure",
    });
    // The verifier ran ONCE (no rerun); the 4th call is the one-shot honesty correction, whose
    // rewrite - not the original overclaim - is what the user is shown.
    expect(provider.calls).toHaveLength(4);
    expect(result.reply).toBe("I searched, but could not confirm the save - nothing was written. Want me to retry?");
    expect(result.reply).not.toContain("Done -");

    const events = await readEvents(dir, "turnVerifyContradicted");
    expect(events.filter((e) => e.kind === "verification")).toHaveLength(1);
    expect((events.find((e) => e.kind === "verification")?.data as { evidenceGrade?: unknown })?.evidenceGrade).toBe("conflict");
    expect(events.some((e) => e.kind === "verification_retry")).toBe(false);
    expect(events.filter((e) => e.kind === "honesty_correction")).toHaveLength(1);
  });
});
