import type { z } from "zod";
import type { Json } from "../shared/json";
import type { ImageInput, Risk } from "../core/types";
import type { MemoryStore } from "../memory/types";
import type { MemoryPrivacySettings } from "../memory/privacy";
import type { BrowserSession } from "../browser/session";
import type { StageFrame } from "../stage/frame";

/** The outcome of running a tool. `content` is the text fed back to the model. */
export interface ToolResult {
  readonly ok: boolean;
  readonly content: string;
  /** Optional images to feed into the next model call as visual evidence for this tool result. */
  readonly images?: readonly ImageInput[];
  /** Optional structured payload for provenance / the activity log. */
  readonly data?: Json;
}

export interface SubagentSpec {
  readonly name: string;
  readonly focus: string;
}

export interface RunSubagentsInput {
  readonly task: string;
  readonly context?: string;
  readonly agents: readonly SubagentSpec[];
}

export interface SubagentResult extends SubagentSpec {
  readonly ok: boolean;
  readonly content: string;
}

/** Ambient capabilities a tool is allowed to use. Filesystem tools are confined to `root`. */
export interface ToolContext {
  readonly root: string;
  /** Durable memory, when wired - the `remember`/`recall` tools use it. */
  readonly memory?: MemoryStore;
  /** Durable-memory policy. The remember tool refuses writes when learning is off. */
  readonly memoryPrivacy?: MemoryPrivacySettings;
  /** The current session id, for memory provenance (which conversation taught a fact). */
  readonly sessionId?: string;
  /** The browser capability, when wired - the `browse_read` tool uses it. */
  readonly browser?: BrowserSession;
  /** The default-deny site allowlist the browser tools enforce before navigating. */
  readonly allowlist?: readonly string[];
  /**
   * Ask the user to allow a site the agent wants to open but isn't cleared for yet.
   * Resolves to whether they consented. Absent (or a no) keeps the default-deny wall.
   */
  readonly confirmSiteAccess?: (host: string) => Promise<boolean>;
  /**
   * Rewrite the document the user has open in the Canvas, set only when one is open this turn. The
   * `update_artifact` tool calls this; the driver binds it to the active artifact and records a
   * version. Returns the saved title + version count, or null if it could not be saved.
   */
  readonly updateArtifact?: (content: string) => Promise<{ id: string; title: string; versionCount: number } | null>;
  /**
   * Create a new artifact for this conversation (e.g. a comparison table). The `make_comparison` tool
   * calls this; the driver binds the session + project. Returns the new id, or null if unavailable.
   */
  readonly createArtifact?: (input: { type: string; title: string; content: string }) => Promise<{ id: string } | null>;
  /**
   * Stream a Stage frame (the agent's current perception + the action it is taking) to watching
   * clients - the iOS Work Stage re-renders it. Set by the driver; telemetry only, never persisted
   * (the frame is regenerable from the page). The browser tools call it after each action.
   */
  readonly onStage?: (frame: StageFrame) => void;
  /**
   * Ask the user a question and wait for their answer (the `ask_question` tool uses this). Set by the
   * driver from the turn hub; the daemon shows the question as a card and resumes the turn with the
   * reply. Resolves to the answer text, or null if the user did not answer (timed out, dismissed, or
   * the turn was cancelled). Absent off the daemon (the CLI), where the tool reports it cannot ask.
   */
  readonly askUser?: (question: string, options: readonly string[]) => Promise<string | null>;
  /**
   * Ask several no-tool, read-only specialist model workers for bounded perspectives. The
   * `ask_subagents` tool uses this; the driver owns the provider calls and budget accounting so tools
   * cannot secretly gain filesystem, browser, desktop, memory, or approval powers.
   */
  readonly runSubagents?: (input: RunSubagentsInput) => Promise<readonly SubagentResult[]>;
  /**
   * Resolve a stored login for the LIVE page origin - daemon-internal, used ONLY by
   * `browse_fill_credentials`. The driver binds it to the credential vault. It returns the secret so the
   * tool can type it server-side; the secret MUST NOT be placed in any tool result, log, activity row,
   * or other model-visible surface. `originUrl` is the browser-authoritative current origin (never a
   * model claim); `id`/`domain` are optional disambiguators that can only NARROW, never override, the
   * origin match. Absent off the daemon or when the vault is unwired, so the tool reports it cannot fill.
   */
  readonly resolveCredential?: (input: {
    readonly originUrl: string;
    readonly id?: string;
    readonly domain?: string;
  }) => Promise<
    | { readonly ok: true; readonly id: string; readonly domain: string; readonly username: string; readonly secret: string }
    | { readonly ok: false; readonly reason: string }
  >;
}

/** What an author provides to define a tool. `schema` validates the model's arguments. */
export interface ToolSpec<A> {
  readonly name: string;
  readonly description: string;
  readonly risk: Risk;
  /**
   * Opt-in: this tool's run is order-independent with every other parallelizable tool - a
   * pure read of stable state (the workspace, a database), never a shared live surface (the
   * browser page, the desktop), never turn-parking (ask_question) or model-call spend
   * (subagents). The driver may overlap a consecutive run of such calls; their results still
   * enter the model's context in call order. `risk: "safe"` alone is NOT enough - safe means
   * "needs no approval", not "order does not matter".
   */
  readonly parallelizable?: boolean;
  readonly schema: z.ZodType<A>;
  run(args: A, ctx: ToolContext): Promise<ToolResult>;
}

/**
 * A tool after registration: argument typing is erased to a uniform
 * `invoke(rawArgs, ctx)` that validates, runs, and converts any failure into a
 * `ToolResult` - so the driver can call any tool the same way and a tool can
 * never throw across the boundary.
 */
export interface RegisteredTool {
  readonly name: string;
  readonly description: string;
  readonly risk: Risk;
  /** See ToolSpec.parallelizable - whether the driver may overlap this call with its neighbors. */
  readonly parallelizable: boolean;
  readonly schema: z.ZodType<unknown>;
  invoke(rawArgs: Json, ctx: ToolContext): Promise<ToolResult>;
}
