import { createProvider } from "./providers/factory";
import type { ProviderConfig } from "./providers/factory";
import type { ModelProvider } from "./providers/types";
import { createRegistry, defaultTools } from "./tools/index";
import { openMemoryStore, memoryTools, extractMemories } from "./memory";
import { createBrowserSession, browserTools } from "./browser";
import { loadPersona } from "./persona";
import { composeSystemPrompt } from "./runtime/brain";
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
 * The one site where the chosen provider, the toolset, durable memory, and the
 * persona come together. The core never sees any of it. Memory is on by default;
 * `AGENT_MEMORY=off` yields a persona-only prompt and the read-only toolset.
 */
export function buildServices(opts: BuildOptions): RuntimeServices {
  const { config } = opts;
  const persona = loadPersona(config.personaPath);
  const memory = config.memoryEnabled ? openMemoryStore(config.memoryPath) : undefined;
  const browser = config.browserEnabled
    ? createBrowserSession({
        userDataDir: config.browserProfileDir,
        headless: config.browserHeadless,
        allowlist: config.browserAllowlist,
        ...(config.chromePath !== undefined ? { chromePath: config.chromePath } : {}),
      })
    : undefined;
  const registry = createRegistry([
    ...defaultTools(),
    ...(memory ? memoryTools() : []),
    ...(browser ? browserTools() : []),
  ]);
  return {
    provider: opts.providerOverride ?? providerFrom(config.provider),
    registry,
    sessionsDir: config.sessionsDir,
    workspaceRoot: config.workspaceRoot,
    composeSystemPrompt: composeSystemPrompt(persona, config.systemPrompt, memory),
    memory,
    captureMemory: extractMemories,
    browser,
    browserAllowlist: config.browserAllowlist,
    approve: opts.approve,
    // Verify only with a real model — a scripted/demo provider can't judge an answer.
    verify: config.verifyEnabled && opts.providerOverride === undefined,
    maxModelCalls: config.maxModelCalls,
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
