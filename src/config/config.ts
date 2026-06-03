import { join } from "node:path";
import type { ProviderConfig } from "../providers/factory";
import { defaultCodexAuthPath, hasCodexSubscription } from "../providers/codex-auth";

/** Environment source (e.g. process.env). Read by key; only known keys are used. */
export type Env = Record<string, string | undefined>;

export interface AppConfig {
  /** null when no model is configured (the CLI can still run a labeled --demo). */
  readonly provider: ProviderConfig | null;
  readonly workspaceRoot: string;
  readonly sessionsDir: string;
  readonly tokenPath: string;
  readonly systemPrompt: string;
  readonly port: number;
  readonly allowedOrigins: readonly string[];
  /** Safety backstop on model round-trips (NOT tool calls). High by default; env-overridable. */
  readonly maxModelCalls?: number;
}

export const DEFAULT_SYSTEM_PROMPT =
  "You are a personal assistant that lives on the user's computer and helps with everyday tasks. " +
  "You can find and read files in the user's workspace using the provided tools. Gather facts with " +
  "tools before answering, cite the files you used, and never claim you did something you did not do. " +
  "When you need several files, read them together in one files_read_many call instead of many separate reads.";

/**
 * Provider selection lives here, not in core — this file may name providers.
 * Subscription-first: prefer the user's ChatGPT plan (via the Codex login) when
 * present, then a raw API key, then nothing.
 */
function resolveProvider(env: Env): ProviderConfig | null {
  const codexAuthPath = env["AGENT_CODEX_AUTH"] ?? defaultCodexAuthPath();
  if (hasCodexSubscription(codexAuthPath)) {
    return {
      kind: "chatgpt-subscription",
      model: env["AGENT_MODEL"] ?? env["OPENAI_MODEL"] ?? "gpt-5.5",
      authPath: codexAuthPath,
    };
  }

  const apiKey = env["OPENAI_API_KEY"];
  if (apiKey !== undefined && apiKey.length > 0) {
    const baseUrl = env["OPENAI_BASE_URL"];
    return {
      kind: "openai-compatible",
      apiKey,
      model: env["OPENAI_MODEL"] ?? "gpt-4o-mini",
      ...(baseUrl ? { baseUrl } : {}),
    };
  }

  return null;
}

export function loadConfig(env: Env, cwd: string): AppConfig {
  const workspaceRoot = env["AGENT_WORKSPACE"] ?? cwd;
  const home = env["AGENT_HOME"] ?? join(workspaceRoot, ".agent");
  const port = env["AGENT_PORT"];
  const origins = env["AGENT_ALLOWED_ORIGINS"];
  const maxModelCalls = env["AGENT_MAX_MODEL_CALLS"];
  return {
    provider: resolveProvider(env),
    workspaceRoot,
    sessionsDir: join(home, "sessions"),
    tokenPath: join(home, "token"),
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    port: port ? Number(port) : 7777,
    allowedOrigins: origins ? origins.split(",") : [],
    ...(maxModelCalls ? { maxModelCalls: Number(maxModelCalls) } : {}),
  };
}
