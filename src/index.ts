import { createProvider } from "./providers/factory";
import type { ProviderConfig } from "./providers/factory";
import type { ModelProvider } from "./providers/types";
import { defaultRegistry } from "./tools/index";
import type { RuntimeServices } from "./runtime/services";
import type { AppConfig } from "./config/config";

export interface BuildOptions {
  readonly config: AppConfig;
  /** Override the configured provider (e.g. the CLI's scripted --demo). */
  readonly providerOverride?: ModelProvider;
  readonly approve?: RuntimeServices["approve"];
}

function providerFrom(config: ProviderConfig | null): ModelProvider {
  if (config === null) {
    throw new Error("no model provider configured — set OPENAI_API_KEY or run the CLI with --demo");
  }
  return createProvider(config);
}

/**
 * The composition root: assemble the wired runtime services from configuration.
 * This is the one site where the chosen provider, the default toolset, and the
 * workspace/session locations come together. The core never sees any of it.
 */
export function buildServices(opts: BuildOptions): RuntimeServices {
  return {
    provider: opts.providerOverride ?? providerFrom(opts.config.provider),
    registry: defaultRegistry(),
    sessionsDir: opts.config.sessionsDir,
    workspaceRoot: opts.config.workspaceRoot,
    systemPrompt: opts.config.systemPrompt,
    approve: opts.approve,
    maxModelCalls: opts.config.maxModelCalls,
  };
}

// Public surface — also the wiring that keeps every entry leaf reachable.
export { runTurn } from "./runtime/driver";
export { dispatch } from "./rpc/dispatch";
export { startDaemon } from "./daemon/server";
export { loadOrCreateToken } from "./daemon/token";
export { loadConfig } from "./config/config";
export { createProvider } from "./providers/factory";
export { defaultRegistry } from "./tools/index";
