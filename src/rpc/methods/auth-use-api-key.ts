import { z } from "zod";

import { writeProviderChoice } from "../../providers/choice";
import { describeAuth } from "../../providers/status";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

const DEFAULT_MODELS: Record<string, string> = {
  "openai-compatible": "gpt-5.5",
  anthropic: "claude-sonnet-4-6",
  gemini: "gemini-3.5-flash",
};

/**
 * Switch the daemon to a raw API key the user pasted in Settings (the advanced path; signing in
 * with a plan stays the default). Persists the explicit choice owner-only at provider.json - it
 * beats the subscription default until auth.usePlan reverts - and adopts it live, no restart.
 */
export const method = defineMethod({
  name: "auth.useApiKey",
  params: z.object({
    provider: z.enum(["openai-compatible", "anthropic", "gemini"]),
    apiKey: z.string().trim().min(8).max(4000),
    model: z.string().trim().min(1).max(120).optional(),
    baseUrl: z.string().trim().url().max(500).optional(),
  }),
  async handle(params, ctx) {
    const path = ctx.services.providerChoicePath;
    const auth = ctx.services.auth;
    if (path === undefined || auth === undefined) {
      throw new RpcInvalidParams("provider choice is not available on this daemon");
    }
    await writeProviderChoice(path, {
      kind: params.provider,
      apiKey: params.apiKey,
      model: params.model ?? DEFAULT_MODELS[params.provider] ?? "",
      ...(params.baseUrl !== undefined ? { baseUrl: params.baseUrl } : {}),
    });
    auth.refresh();
    return { ...describeAuth(auth.current().info ?? null) }; // fresh, not a boot snapshot
  },
});
