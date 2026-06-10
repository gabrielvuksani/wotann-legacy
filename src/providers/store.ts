import { readFileSync } from "node:fs";
import { chmod, mkdir, rename } from "node:fs/promises";
import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

import type { ProviderConfig } from "./factory";

/**
 * The multi-provider store at `AGENT_HOME/provider.json` (owner-only): every provider the user has
 * configured, keyed by kind, plus which one is ACTIVE. Switching providers updates `active` and
 * never discards another provider's saved key - the v1 single-choice file did, which made trying
 * a local model destructive. v1 files (one choice, or `kind: "plan"`) migrate on read.
 */
const subscriptionEntrySchema = z.object({ kind: z.literal("chatgpt-subscription") }).strict();
const keyedEntrySchema = z
  .object({
    kind: z.enum(["openai-compatible", "gemini", "nvidia"]),
    apiKey: z.string().min(1),
    model: z.string().min(1),
    baseUrl: z.string().min(1).optional(),
  })
  .strict();
const localEntrySchema = z
  .object({
    kind: z.enum(["lmstudio", "ollama"]),
    model: z.string().min(1),
    apiKey: z.string().min(1).optional(),
    baseUrl: z.string().min(1).optional(),
  })
  .strict();
const entrySchema = z.union([subscriptionEntrySchema, keyedEntrySchema, localEntrySchema]);

const storeSchema = z
  .object({
    version: z.literal(2),
    active: z.string().min(1),
    providers: z.record(z.string(), entrySchema),
  })
  .strict();

// The v1 shapes this file used to hold, accepted on read so an upgrade never loses the choice.
const legacySchema = z.union([z.object({ kind: z.literal("plan") }).strict(), keyedEntrySchema, localEntrySchema]);

export type ProviderEntry = z.infer<typeof entrySchema>;
export type ProviderStore = z.infer<typeof storeSchema>;

export const PLAN_KIND = "chatgpt-subscription";

function migrated(legacy: z.infer<typeof legacySchema>): ProviderStore {
  if (legacy.kind === "plan") {
    return { version: 2, active: PLAN_KIND, providers: { [PLAN_KIND]: { kind: PLAN_KIND } } };
  }
  return { version: 2, active: legacy.kind, providers: { [legacy.kind]: legacy } };
}

/** Sync because provider resolution runs at boot. Missing or unreadable reads as no store - a
 * corrupt file must not stop the daemon; the user just re-picks in Settings. */
export function readProviderStoreSync(path: string): ProviderStore | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
  const v2 = storeSchema.safeParse(parsed);
  if (v2.success) return v2.data;
  const v1 = legacySchema.safeParse(parsed);
  if (v1.success) return migrated(v1.data);
  return null;
}

/** Add or replace one provider's entry and make it the active one. Pure. */
export function upsertProvider(store: ProviderStore | null, entry: ProviderEntry): ProviderStore {
  const base = store ?? { version: 2 as const, active: entry.kind, providers: {} };
  return { version: 2, active: entry.kind, providers: { ...base.providers, [entry.kind]: entry } };
}

/** Switch the active provider to an already-configured one. The plan is always switchable (its
 * credentials live in the codex auth file, not here). Null when the kind is not configured. */
export function setActiveProvider(store: ProviderStore | null, kind: string): ProviderStore | null {
  if (kind === PLAN_KIND) {
    const base = store ?? { version: 2 as const, active: PLAN_KIND, providers: {} };
    return { version: 2, active: PLAN_KIND, providers: { ...base.providers, [PLAN_KIND]: { kind: PLAN_KIND } } };
  }
  if (store === null || store.providers[kind] === undefined) return null;
  return { ...store, active: kind };
}

/** Forget one configured provider (and its key). When it was active, the plan becomes active. */
export function removeProvider(store: ProviderStore, kind: string): ProviderStore {
  const providers = Object.fromEntries(Object.entries(store.providers).filter(([k]) => k !== kind));
  const active = store.active === kind ? PLAN_KIND : store.active;
  return { version: 2, active, providers };
}

/** The non-secret view for the app: which providers are configured and which serves turns. Keys
 * never leave the daemon. */
/**
 * A stored entry as a runnable provider config. The one conversion site - resolveProvider uses it
 * for the active entry and the router uses it for per-conversation pins, so they can never drift.
 * The plan entry returns null: it resolves through the codex credentials, not the store.
 */
export function configFromEntry(entry: ProviderEntry): ProviderConfig | null {
  if (entry.kind === "openai-compatible" || entry.kind === "gemini" || entry.kind === "nvidia") {
    return {
      kind: entry.kind,
      apiKey: entry.apiKey,
      model: entry.model,
      ...(entry.baseUrl !== undefined ? { baseUrl: entry.baseUrl } : {}),
    };
  }
  if (entry.kind === "lmstudio" || entry.kind === "ollama") {
    return {
      kind: entry.kind,
      model: entry.model,
      ...(entry.apiKey !== undefined ? { apiKey: entry.apiKey } : {}),
      ...(entry.baseUrl !== undefined ? { baseUrl: entry.baseUrl } : {}),
    };
  }
  return null;
}

export function describeProviders(store: ProviderStore | null): readonly {
  kind: string;
  model: string | null;
  baseUrl: string | null;
  active: boolean;
}[] {
  if (store === null) return [];
  return Object.values(store.providers).map((entry) => ({
    kind: entry.kind,
    model: entry.kind === PLAN_KIND ? null : entry.model,
    baseUrl: entry.kind === PLAN_KIND ? null : (entry.baseUrl ?? null),
    active: entry.kind === store.active,
  }));
}

export async function writeProviderStore(path: string, store: ProviderStore): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`; // unique per writer: parallel processes must not clobber each other's staging file
  await writeFile(tmp, JSON.stringify(storeSchema.parse(store), null, 2) + "\n", { mode: 0o600 });
  await rename(tmp, path);
  await chmod(path, 0o600).catch(() => undefined); // tighten pre-existing files too
}
