import { createProvider } from "./providers/factory";
import type { ProviderConfig } from "./providers/factory";
import type { ModelProvider } from "./providers/types";
import { unconfiguredProvider } from "./providers/unconfigured";
import { providerInfoOf } from "./providers/status";
import type { AuthSession } from "./providers/auth-session";
import type { ProviderRouter } from "./providers/router";
import { createRegistry, defaultTools } from "./tools/index";
import {
  openMemoryStore,
  memoryTools,
  extractMemories,
  extractMemoriesWithModel,
  pruneMemoryForPrivacy,
  readMemoryPrivacy,
} from "./memory";
import { createBrowserSession, browserTools, createBrowserPool } from "./browser";
import type { BrowserSession } from "./browser";
import { createCredentialStore } from "./secrets";
import { mergeAllowlists, readBrowserAllowlistSync } from "./browser/allowlist-store";
import { loadPersona } from "./persona";
import { createPowerController } from "./power/stay-available";
import { readProjects } from "./projects/store";
import { projectById, renderProjectContext } from "./projects/model";
import { randomUUID } from "node:crypto";
import { readArtifacts, mutateArtifacts } from "./artifacts/store";
import { artifactById, applyPatch, addArtifact, makeArtifact } from "./artifacts/model";
import { updateArtifact } from "./tools/builtins/artifact-update";
import { makeComparison } from "./tools/builtins/artifact-comparison";
import { makeAdminCase } from "./tools/builtins/admin-case";
import { runCommand } from "./tools/builtins/run-command";
import { composeSystemPrompt } from "./runtime/brain";
import type { RuntimeServices } from "./runtime/services";
import type { MemoryExtractionInput } from "./memory";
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
  /**
   * A live sign-in session (the daemon passes this). When present, `provider` and `providerInfo`
   * are read through it, so a fresh sign-in is adopted without a restart. The CLI omits it.
   */
  readonly authSession?: AuthSession;
  /**
   * Resolves any configured provider by kind (the daemon passes this), so a conversation can pin
   * its own provider and the model menu can serve every configured provider. The CLI omits it.
   */
  readonly providerRouter?: ProviderRouter;
}

function providerFrom(config: ProviderConfig | null, allowUnconfigured: boolean): ModelProvider {
  if (config === null) {
    if (allowUnconfigured) return unconfiguredProvider();
    throw new Error("no model provider configured - set OPENAI_API_KEY or run the CLI with --demo");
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
  const memory = config.memoryEnabled ? openMemoryStore(config.memoryPath) : undefined;
  const memoryPrivacy = () => readMemoryPrivacy(config.memoryPrivacyPath);
  let browserAllowlist = mergeAllowlists(config.browserAllowlist, readBrowserAllowlistSync(config.browserAllowlistPath).hosts);
  // A single shared browser for the CLI (one persistent profile across runs), or a per-session pool
  // for the daemon (parallel sessions browse in isolation). Both are lazy: Chrome starts on first use.
  const browserBase = config.browserEnabled
    ? {
        headless: config.browserHeadless,
        allowlist: browserAllowlist,
        ...(config.chromePath !== undefined ? { chromePath: config.chromePath } : {}),
      }
    : null;
  let browser: BrowserSession | undefined;
  let browserFor: ((sessionId: string) => BrowserSession) | undefined;
  let setBrowserAllowlist: ((hosts: readonly string[]) => void) | undefined;
  let closeBrowsers: (() => Promise<void>) | undefined;
  if (browserBase) {
    if (opts.perSessionBrowser) {
      const pool = createBrowserPool({ ...browserBase, baseDir: config.browserProfileDir });
      browserFor = pool.get;
      setBrowserAllowlist = (hosts) => {
        browserAllowlist = mergeAllowlists(hosts);
        pool.setAllowlist(browserAllowlist);
      };
      closeBrowsers = pool.closeAll;
    } else {
      const single = createBrowserSession({ ...browserBase, userDataDir: config.browserProfileDir });
      browser = single;
      setBrowserAllowlist = (hosts) => {
        browserAllowlist = mergeAllowlists(hosts);
        single.setAllowlist(browserAllowlist);
      };
      closeBrowsers = () => single.close();
    }
  }

  const registry = createRegistry([
    ...defaultTools(),
    ...(memory ? memoryTools() : []),
    ...(browserBase ? browserTools() : []),
    // The Canvas revise tool exists only where artifacts do (the daemon). The driver still gates it to
    // turns with an open document, so it never appears unless the user is actually looking at one.
    ...(config.artifactsPath ? [updateArtifact, makeComparison, makeAdminCase] : []),
    // The general shell verb - the most powerful tool. It asks every time at ask/read; at full/autopilot
    // routine commands are session-preapproved while hard-to-undo, secret-env, and outbound-upload
    // commands still ask (see access/human-loop). Removable entirely with AGENT_SHELL=off.
    ...(config.shellEnabled ? [runCommand] : []),
  ]);
  const rest = {
    registry,
    sessionsDir: config.sessionsDir,
    workspaceRoot: config.workspaceRoot,
    projectsPath: config.projectsPath,
    artifactsPath: config.artifactsPath,
    recipesPath: config.recipesPath,
    autonomyPath: config.autonomyPath,
    power: createPowerController({ statePath: config.powerPath }),
    memoryPrivacyPath: config.memoryPrivacyPath,
    providerChoicePath: config.providerChoicePath,
    // The owner-only credential vault: the credentials.* RPC methods read/write it, and the driver
    // exposes its origin-scoped resolveForOrigin to the browser fill tool. Lazy (no I/O until called).
    credentialStore: createCredentialStore(config.credentialsPath),
    personaPath: config.personaPath,
    // Read the open document's current content for the prompt, and persist the agent's revision (which
    // records a version automatically via applyPatch). The driver only calls these when a document is
    // open this turn; a loose chat never touches the artifact store.
    loadArtifact: async (id: string) => {
      const artifact = artifactById(await readArtifacts(config.artifactsPath), id);
      return artifact ? { title: artifact.title, content: artifact.content } : null;
    },
    saveArtifact: async (id: string, content: string) => {
      const now = new Date().toISOString();
      await mutateArtifacts(config.artifactsPath, (list) => applyPatch(list, id, { content }, now));
      const artifact = artifactById(await readArtifacts(config.artifactsPath), id);
      return artifact ? { id: artifact.id, title: artifact.title, versionCount: artifact.versions.length } : null;
    },
    // Create a new artifact the agent built (e.g. a comparison). The driver passes the session + project.
    createArtifact: async (input: {
      type: string;
      title: string;
      content: string;
      sessionId: string;
      projectId: string | null;
    }) => {
      const now = new Date().toISOString();
      const id = randomUUID();
      await mutateArtifacts(config.artifactsPath, (list) =>
        addArtifact(list, makeArtifact({
          title: input.title,
          content: input.content,
          type: input.type,
          sessionId: input.sessionId,
          projectId: input.projectId,
        }, id, now)),
      );
      return { id };
    },
    composeSystemPrompt: async (userText: string) => {
      const privacy = await memoryPrivacy();
      pruneMemoryForPrivacy(memory, privacy);
      // Read the persona fresh each turn (like projectInstructionsFor below). Self-improve and
      // persona.revertLatest rewrite persona.json in-process, so a persona captured once at boot would
      // leave those edits dead until the daemon restarts.
      const persona = loadPersona(config.personaPath);
      return composeSystemPrompt(persona, config.systemPrompt, memory, { memoryLearning: privacy.learning })(userText);
    },
    historyMaxChars: config.historyMaxChars,
    // For a chat filed under a project, resolve that project's standing instructions so the driver
    // can compose them into the turn. Reads the store fresh each turn (it is tiny and may change).
    projectInstructionsFor: async (projectId: string) => {
      const project = projectById(await readProjects(config.projectsPath), projectId);
      return project ? (renderProjectContext(project) ?? undefined) : undefined;
    },
    // A code project roots the file tools at its folder, so a chat in it reads and edits that
    // codebase (like Codex / T3 Code / Claude Code). Read fresh each turn; null for a context project.
    projectFolderFor: async (projectId: string) => {
      const project = projectById(await readProjects(config.projectsPath), projectId);
      return project?.folder ?? null;
    },
    memory,
    memoryPrivacy,
    captureMemory: extractMemories,
    browser,
    browserFor,
    closeBrowsers,
    browserAllowlist,
    browserDefaultAllowlist: config.browserAllowlist,
    browserAllowlistPath: config.browserAllowlistPath,
    setBrowserAllowlist,
    approve: opts.approve,
    // Verify only with a real model - a scripted/demo provider can't judge an answer.
    verify: config.verifyEnabled && opts.providerOverride === undefined,
    maxModelCalls: config.maxModelCalls,
    ...(opts.providerRouter !== undefined ? { providerRouter: opts.providerRouter } : {}),
  };

  // The daemon hands in a live sign-in session, so `provider` and `providerInfo` are read through it
  // each turn - a fresh `codex login` is adopted with no restart. Other callers keep a static provider.
  if (opts.authSession) {
    const auth = opts.authSession;
    return {
      ...rest,
      auth,
      ...(memory
        ? {
            // The driver passes the turn's provider when the conversation pins one, so extraction
            // never sends a local-model chat's transcript to the cloud provider.
            extractMemory: (input: MemoryExtractionInput, turnProvider?: ModelProvider) =>
              extractMemoriesWithModel(turnProvider ?? auth.current().provider, input),
          }
        : {}),
      get provider() {
        return auth.current().provider;
      },
      get providerInfo() {
        return auth.current().info;
      },
    };
  }
  const provider = opts.providerOverride ?? providerFrom(config.provider, opts.allowUnconfigured ?? false);
  return {
    ...rest,
    provider,
    providerInfo: providerInfoOf(config.provider),
    ...(memory && opts.providerOverride === undefined
      ? {
          extractMemory: (input: MemoryExtractionInput, turnProvider?: ModelProvider) =>
            extractMemoriesWithModel(turnProvider ?? provider, input),
        }
      : {}),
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
export {
  TRACKED_UPSTREAM_REPOS,
  fetchTrackedRepoRows,
  renderRepoMonitorMarkdown,
} from "./upstreams/repo-monitor";
