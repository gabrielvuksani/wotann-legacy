import type { Risk, ToolCall } from "../core/types";
import type { Json } from "../shared/json";
import type { ModelProvider } from "../providers/types";
import type { ProviderInfo } from "../providers/status";
import type { AuthSession } from "../providers/auth-session";
import type { ProviderRouter } from "../providers/router";
import type { ToolRegistry } from "../tools/registry";
import type { MemoryStore } from "../memory/types";
import type { MemoryPrivacySettings } from "../memory/privacy";
import type { CapturedMemory, MemoryExtractionInput } from "../memory/capture";
import type { BrowserSession } from "../browser/session";
import type { BridgeManager } from "../bridge/manager";
import type { CredentialStore } from "../secrets";

/**
 * Everything the driver needs, injected. Nothing here names a provider brand;
 * `provider` is already a chosen `ModelProvider`. `approve` is how the driver
 * obtains consent for non-safe actions - defaulting to deny when omitted.
 */
export interface RuntimeServices {
  readonly provider: ModelProvider;
  /**
   * A non-secret description of the configured provider (kind + model), or undefined when the
   * daemon is running but not signed in. The `auth.status` method turns this into what the app
   * shows; the driver never reads it (the provider speaks for itself).
   */
  readonly providerInfo?: ProviderInfo;
  /**
   * The live sign-in capability (daemon only; absent on the CLI). The `auth.login`/`auth.installCli`
   * methods drive it, and when present the daemon backs `provider`/`providerInfo` with getters over it
   * so a fresh sign-in is adopted without a restart. The driver never reads this - the provider speaks.
   */
  readonly auth?: AuthSession;
  /** JSON document for the user's explicit provider choice (owner-only; holds the API key). */
  readonly providerChoicePath?: string;
  /**
   * Resolves any CONFIGURED provider by kind (daemon only). The driver routes a conversation's
   * provider pin through it, and `models.list` serves the grouped multi-provider menu from it.
   * Absent on the CLI, where there is one provider and pins are not offered.
   */
  readonly providerRouter?: ProviderRouter;
  readonly registry: ToolRegistry;
  /** Names of RPC methods exposed by this daemon build, for live health/adoption checks. */
  readonly rpcMethodNames?: readonly string[];
  readonly sessionsDir: string;
  readonly workspaceRoot: string;
  /** JSON document of the user's projects. Set on the daemon; absent for the single-session CLI. */
  readonly projectsPath?: string;
  /** JSON document of the user's artifacts (retained, editable Canvas documents). Daemon only. */
  readonly artifactsPath?: string;
  /** JSON document of captured recipes. Daemon only. */
  readonly recipesPath?: string;
  /** JSON document of local autonomy state. Daemon only. */
  readonly autonomyPath?: string;
  /** Daemon-owned phone bridge manager. Daemon only; absent when the bridge is not configured. */
  readonly bridge?: BridgeManager;
  /**
   * The owner-only credential vault (a local 0o600 file in the daemon home). The `credentials.*` RPC
   * methods read/write it (add/list-redacted/remove), and the driver exposes its origin-scoped
   * `resolveForOrigin` to the browser fill tool via `ToolContext.resolveCredential`. The secret only
   * ever leaves this store inside the daemon (to type a login server-side); it never crosses to the
   * model, a log, or egress. Daemon only; absent leaves the credentials methods/fill tool inert.
   */
  readonly credentialStore?: CredentialStore;
  /** JSON document of persona overrides. Daemon only. */
  readonly personaPath?: string;
  /**
   * Load the title + content of the artifact the user has open in the Canvas this turn, so the driver
   * can show it to the model and let it be revised. Injected (not a direct store import) so the driver
   * stays decoupled + testable. Daemon only; a turn with no open document never calls it.
   */
  readonly loadArtifact?: (id: string) => Promise<{ title: string; content: string } | null>;
  /**
   * Persist a revision the agent made to the open artifact, recording the prior content as a version.
   * Returns the saved title + total version count, or null if the artifact was not found. The
   * `update_artifact` tool calls this through `ToolContext.updateArtifact`. Daemon only.
   */
  readonly saveArtifact?: (id: string, content: string) => Promise<{ id: string; title: string; versionCount: number } | null>;
  /**
   * Create a new artifact for a session (e.g. a comparison the agent built). The driver passes the
   * session + project; the `make_comparison` tool reaches this through `ToolContext.createArtifact`.
   * Returns the new id, or null if it could not be created. Daemon only.
   */
  readonly createArtifact?: (input: {
    readonly type: string;
    readonly title: string;
    readonly content: string;
    readonly sessionId: string;
    readonly projectId: string | null;
  }) => Promise<{ id: string } | null>;
  /**
   * The project-instruction block for a given project id, or undefined when it has none. The
   * driver derives the session's project from its log, then asks this to compose the project's
   * standing guidance into the turn's system prompt. Injected (not a direct store import) so the
   * driver stays testable and the prompt seam is one clean function.
   */
  readonly projectInstructionsFor?: (projectId: string) => string | undefined | Promise<string | undefined>;
  /**
   * The folder a project is rooted at (a code project, like Codex / T3 Code / Claude Code), or null
   * when it has none. The driver derives the session's project from its log; if that project has a
   * folder, the file tools are rooted there for the turn - so the chat reads and edits that codebase -
   * with path confinement unchanged (the agent cannot escape the chosen root). A loose chat or a plain
   * context project keeps the workspace root.
   */
  readonly projectFolderFor?: (projectId: string) => string | null | Promise<string | null>;
  /** Static system prompt. Used only when `composeSystemPrompt` is absent. */
  readonly systemPrompt?: string;
  /** Bound the replayed conversation to the most recent N characters (token cost + context-overflow
   * guard for long-running chats). Absent = replay the whole transcript. */
  readonly historyMaxChars?: number;
  /**
   * Build the system prompt for each turn from the user's message - persona +
   * operational instructions + recalled memory. Takes precedence over `systemPrompt`.
   */
  readonly composeSystemPrompt?: (
    userText: string,
    queryWordVectors?: ReadonlyMap<string, Float32Array>,
  ) => string | Promise<string>;
  /** Durable memory, when enabled. Handed to memory-aware tools via `ToolContext`. */
  readonly memory?: MemoryStore;
  /** Durable memory privacy policy. Default is local-only learning on when absent. */
  readonly memoryPrivacy?: () => MemoryPrivacySettings | Promise<MemoryPrivacySettings>;
  /** JSON document for durable-memory privacy policy. Daemon only. */
  readonly memoryPrivacyPath?: string;
  /**
   * Deterministically extract durable facts from a finished turn's user message - a
   * backstop for when the model does not call `remember`. Pure (no I/O); the driver
   * writes the results to `memory` and logs them. No-op unless `memory` is also set.
   */
  readonly captureMemory?: (userText: string) => readonly CapturedMemory[];
  /**
   * Model-assisted memory extraction for ordinary turns that did not explicitly
   * say "remember ...". The driver calls it only after a completed turn, only
   * when durable memory exists, and only when privacy allows capture. In review
   * mode, candidates are queued for approval instead of written as durable memory.
   * The driver passes the turn's provider so a conversation pinned to a local
   * model never sends its transcript to the cloud one for extraction.
   */
  readonly extractMemory?: (
    input: MemoryExtractionInput,
    provider?: ModelProvider,
  ) => Promise<readonly CapturedMemory[]>;
  /** A single shared browser (the CLI uses this, keeping one logged-in profile across runs). */
  readonly browser?: BrowserSession;
  /** A per-session browser resolver (the daemon uses this so parallel sessions browse in isolation). */
  readonly browserFor?: (sessionId: string) => BrowserSession | undefined;
  /** Shut down whichever browsers are open (the single one or the whole pool). */
  readonly closeBrowsers?: () => Promise<void>;
  /** The default-deny site allowlist the browser tools enforce before navigating. */
  readonly browserAllowlist?: readonly string[];
  /** Config/env-provided browser hosts that cannot be removed from the user-managed list. */
  readonly browserDefaultAllowlist?: readonly string[];
  /** JSON document of user-managed extra browser hosts. Daemon only. */
  readonly browserAllowlistPath?: string;
  /** Replace live browser-session allowed hosts after the user updates browser Settings. */
  readonly setBrowserAllowlist?: (hosts: readonly string[]) => void;
  readonly approve?: (call: ToolCall, risk: Risk) => boolean | Promise<boolean>;
  /**
   * Ask the user a question mid-turn and wait for their answer (the `ask_question` tool reaches this
   * through `ToolContext.askUser`). Provided per-turn by the daemon's turn hub; absent on the CLI,
   * where the tool reports it cannot ask. Resolves to the answer text, or null if unanswered.
   */
  readonly askUser?: (question: string, options: readonly string[]) => Promise<string | null>;
  /** A same-message retry (e.g. after re-auth): the first attempt already logged user_message. */
  readonly reuseLoggedUserMessage?: boolean;
  /** Which client surface submitted this turn, used for cross-device pickup context. */
  readonly client?: {
    readonly surface: "macos" | "ios" | "cli" | "web" | "other";
    readonly deviceName?: string;
  };
  /**
   * When true, a second model call verifies the final answer against what the agent
   * actually did (anti-silent-failure), surfacing a confidence verdict. Runs only on
   * turns that used tools. Off by default (and forced off in scripted/demo runs).
   */
  readonly verify?: boolean;
  /** Budget on model round-trips (the scarce resource); cheap tool calls don't count. */
  readonly maxModelCalls?: number;
  /**
   * Stay-available control (#172): a caffeinate-backed sleep-prevention assertion so the
   * paired phone can reach this Mac. Absent on builds without power control wired.
   */
  readonly power?: import("../power/stay-available").PowerController;
  /**
   * A shared CROSS-TURN model-call allowance. Per-turn caps reset every turn, so a batch of
   * background runs (an autopilot tick's goals) was bounded only by the scheduler's counts;
   * sharing one budget across every turn in the batch makes the runtime itself hold the line.
   * Counts the loop's model calls and subagent fan-outs; the per-turn verification and memory
   * extraction calls (bounded constants) are not charged.
   */
  readonly modelCallBudget?: ModelCallBudget;
  /** Called after each step is logged - lets a UI stream progress live. */
  readonly onEvent?: (kind: string, data: Json) => void;
  /** Called as answer text streams in from the model - for live, token-by-token output. */
  readonly onDelta?: (text: string) => void;
  /**
   * The kill switch. When this aborts, the driver stops cleanly between steps (and cancels
   * an in-flight model call), returning a partial result so the shell can clean up - instead
   * of being hard-killed mid-action (which would orphan the browser).
   */
  readonly signal?: AbortSignal;
}

/** A shared pool of model calls that several turns draw down together (see modelCallBudget). */
export interface ModelCallBudget {
  /** Calls still allowed across every turn sharing this budget (never negative). */
  remaining(): number;
  /** Record calls actually spent. */
  spend(calls: number): void;
}

export function createModelCallBudget(limit: number): ModelCallBudget {
  let used = 0;
  return {
    remaining: () => Math.max(0, limit - used),
    spend: (calls) => {
      used += Math.max(0, calls);
    },
  };
}
