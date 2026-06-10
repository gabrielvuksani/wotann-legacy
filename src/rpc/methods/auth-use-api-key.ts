import { z } from "zod";

import { catalogForProvider, defaultModel } from "../../providers/catalog";
import { listLiveModelIds } from "../../providers/list-models";
import { readProviderStoreSync, upsertProvider, writeProviderStore, type ProviderEntry } from "../../providers/store";
import { LMSTUDIO_DEFAULT_BASE_URL, OLLAMA_DEFAULT_BASE_URL } from "../../providers/local";
import { describeAuth } from "../../providers/status";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

const LOCAL_KINDS = new Set(["lmstudio", "ollama"]);

/**
 * Switch the daemon to a provider the user picked in Settings: a pasted API key for the hosted
 * ones, or a keyless local server (LM Studio, Ollama). Persists the explicit choice owner-only at
 * provider.json - it beats the subscription default until auth.usePlan reverts - and adopts it
 * live, no restart. For a local server with no model given, the server's own listing picks the
 * default RIGHT NOW, so an unreachable server fails honestly here instead of on the first turn.
 */
export const method = defineMethod({
  name: "auth.useApiKey",
  params: z
    .object({
      provider: z.enum(["openai-compatible", "gemini", "nvidia", "lmstudio", "ollama"]),
      apiKey: z.string().trim().min(8).max(4000).optional(),
      model: z.string().trim().min(1).max(120).optional(),
      baseUrl: z.string().trim().url().max(500).optional(),
    })
    .superRefine((value, issue) => {
      if (!LOCAL_KINDS.has(value.provider) && value.apiKey === undefined) {
        issue.addIssue({ code: z.ZodIssueCode.custom, path: ["apiKey"], message: "an API key is required for this provider" });
      }
    }),
  async handle(params, ctx) {
    const path = ctx.services.providerChoicePath;
    const auth = ctx.services.auth;
    if (path === undefined || auth === undefined) {
      throw new RpcInvalidParams("provider choice is not available on this daemon");
    }
    let entry: ProviderEntry;
    if (params.provider === "lmstudio" || params.provider === "ollama") {
      const name = params.provider === "lmstudio" ? "LM Studio" : "Ollama";
      const base = params.baseUrl ?? (params.provider === "lmstudio" ? LMSTUDIO_DEFAULT_BASE_URL : OLLAMA_DEFAULT_BASE_URL);
      let model = params.model;
      if (model === undefined) {
        const ids = await listLiveModelIds({
          kind: params.provider,
          model: "",
          ...(params.apiKey !== undefined ? { apiKey: params.apiKey } : {}),
          ...(params.baseUrl !== undefined ? { baseUrl: params.baseUrl } : {}),
        });
        if (ids === null || ids.length === 0) {
          throw new RpcInvalidParams(`${name} isn't reachable at ${base}. Open ${name}, load a model, and try again.`);
        }
        model = ids[0]!;
      }
      entry = {
        kind: params.provider,
        model,
        ...(params.apiKey !== undefined ? { apiKey: params.apiKey } : {}),
        ...(params.baseUrl !== undefined ? { baseUrl: params.baseUrl } : {}),
      };
    } else {
      entry = {
        kind: params.provider,
        apiKey: params.apiKey!, // the refine above guarantees it for hosted providers
        // The provider's catalog default, so this RPC and models.list can never drift apart.
        model: params.model ?? defaultModel(catalogForProvider(params.provider)).id,
        ...(params.baseUrl !== undefined ? { baseUrl: params.baseUrl } : {}),
      };
    }
    // Upsert into the multi-provider store: this becomes active, every other saved provider stays.
    await writeProviderStore(path, upsertProvider(readProviderStoreSync(path), entry));
    auth.refresh();
    return { ...describeAuth(auth.current().info ?? null) }; // fresh, not a boot snapshot
  },
});
