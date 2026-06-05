import { createProvider } from "./providers/factory";
import type { ProviderConfig } from "./providers/factory";
import type { ModelProvider } from "./providers/types";
import { unconfiguredProvider } from "./providers/unconfigured";
import type { ProviderInfo } from "./providers/status";
import { createRegistry, defaultTools } from "./tools/index";
import { openMemoryStore, memoryTools, extractMemories } from "./memory";
import { createBrowserSession, browserTools, createBrowserPool } from "./browser";
import type { BrowserSession } from "./browser";
import { loadPersona } from "./persona";
import { readProjects } from "./projects/store";
import { projectById, renderProjectContext } from "./projects/model";
import { composeSystemPrompt } from "./runtime/brain";
import type { RuntimeServices } from "./runtime/services";
import type { AppConfig } from "./config/config";

export interface BuildOptions {
  readonly config: AppConfig;
  /** Override the configured provider (e.g. the CLI's scripted --demo). */
  readonly providerOverride?: ModelProvider;
  readonly approve?: RuntimeServices["approve"];
  /** Give each session its own browser (the daemon does this so parallel sessions browse in isolation). */
  readonly perSessionBrowser?: boolean;
  /**
   * Let the daemon start even when no provider is configured (not signed in yet), so the app can
   * load and run onboarding. A turn then fails honestly with an auth error until the user signs in.
   * The CLI leaves this off and fails fast with guidance instead.
   */
  readonly allowUnconfigured?: boolean;
}

function providerFrom(config: ProviderConfig | null, allowUnconfigured: boolean): ModelProvider {
  if (config === null) {
    if (allowUnconfigured) return unconfiguredProvider();
    throw new Error("no model provider configured - set OPENAI_API_KEY or run the CLI with --demo");
  }
  return createProvider(config);
}

/** A non-secret description of the configured provider (kind + model) for the `auth.status` surface. */
function providerInfoOf(config: ProviderConfig | null): ProviderInfo | undefined {
  if (config === null) return undefined;
  return { kind: config.kind, model: config.kind === "scripted" ? null : config.model };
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
  // A single shared browser for the CLI (one persistent profile across runs), or a per-session pool
  // for the daemon (parallel sessions browse in isolation). Both are lazy: Chrome starts on first use.
  const browserBase = config.browserEnabled
    ? {
        headless: config.browserHeadless,
        allowlist: config.browserAllowlist,
        ...(config.chromePath !== undefined ? { chromePath: config.chromePath } : {}),
      }
    : null;
  let browser: BrowserSession | undefined;
  let browserFor: ((sessionId: string) => BrowserSession) | undefined;
  let closeBrowsers: (() => Promise<void>) | undefined;
  if (browserBase) {
    if (opts.perSessionBrowser) {
      const pool = createBrowserPool({ ...browserBase, baseDir: config.browserProfileDir });
      browserFor = pool.get;
      closeBrowsers = pool.closeAll;
    } else {
      const single = createBrowserSession({ ...browserBase, userDataDir: config.browserProfileDir });
      browser = single;
      closeBrowsers = () => single.close();
    }
  }

  const registry = createRegistry([
    ...defaultTools(),
    ...(memory ? memoryTools() : []),
    ...(browserBase ? browserTools() : []),
  ]);
  return {
    provider: opts.providerOverride ?? providerFrom(config.provider, opts.allowUnconfigured ?? false),
    providerInfo: providerInfoOf(config.provider),
    registry,
    sessionsDir: config.sessionsDir,
    workspaceRoot: config.workspaceRoot,
    projectsPath: config.projectsPath,
    composeSystemPrompt: composeSystemPrompt(persona, config.systemPrompt, memory),
    // For a chat filed under a project, resolve that project's standing instructions so the driver
    // can compose them into the turn. Reads the store fresh each turn (it is tiny and may change).
    projectInstructionsFor: async (projectId) => {
      const project = projectById(await readProjects(config.projectsPath), projectId);
      return project ? (renderProjectContext(project) ?? undefined) : undefined;
    },
    // A code project roots the file tools at its folder, so a chat in it reads and edits that
    // codebase (like Codex / T3 Code / Claude Code). Read fresh each turn; null for a context project.
    projectFolderFor: async (projectId) => {
      const project = projectById(await readProjects(config.projectsPath), projectId);
      return project?.folder ?? null;
    },
    memory,
    captureMemory: extractMemories,
    browser,
    browserFor,
    closeBrowsers,
    browserAllowlist: config.browserAllowlist,
    approve: opts.approve,
    // Verify only with a real model - a scripted/demo provider can't judge an answer.
    verify: config.verifyEnabled && opts.providerOverride === undefined,
    maxModelCalls: config.maxModelCalls,
  };
}

// Public surface - also the wiring that keeps every entry leaf reachable.
export { runTurn } from "./runtime/driver";
export { dispatch } from "./rpc/dispatch";
export { startDaemon } from "./daemon/server";
export { loadOrCreateToken } from "./daemon/token";
export { loadConfig } from "./config/config";
export { createProvider } from "./providers/factory";
export { defaultRegistry } from "./tools/index";
