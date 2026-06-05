import { randomUUID } from "node:crypto";
import * as os from "node:os";
import type { CompletionOptions, CompletionRequest, ModelProvider } from "./types";
import type { CodexCredentials } from "./codex-auth";
import { defaultCodexAuthPath, loadCredentials } from "./codex-auth";
import { codexClientVersion } from "./codex-login";
import { ProviderAuthError } from "./errors";
import { consumeResponsesStream, toResponsesInput, toResponsesTool } from "./responses-wire";
import { timeoutSignal, CONNECT_TIMEOUT_MS } from "./request-timeout";

const BASE_URL = "https://chatgpt.com/backend-api/codex";

export interface ChatgptSubscriptionConfig {
  readonly model: string;
  /** Defaults to ~/.codex/auth.json. */
  readonly authPath?: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  /** Reported client version; defaults to the installed Codex CLI's actual version. */
  readonly clientVersion?: string;
}

// Present as the legitimate Codex client so requests aren't fingerprinted as
// foreign - same header shape, User-Agent, and version the real CLI sends.
function authHeaders(
  creds: CodexCredentials,
  ids: { sessionId: string; threadId: string; version: string },
): Record<string, string> {
  return {
    authorization: `Bearer ${creds.accessToken}`,
    "chatgpt-account-id": creds.accountId,
    "openai-beta": "responses=experimental",
    originator: "codex_cli_rs",
    version: ids.version,
    "user-agent": `codex_cli_rs/${ids.version} (${os.type()} ${os.release()}; ${os.arch()})`,
    "session-id": ids.sessionId,
    "thread-id": ids.threadId,
    "content-type": "application/json",
    accept: "text/event-stream",
  };
}

/**
 * Provider that bills model calls to the user's ChatGPT subscription, reusing the
 * Codex CLI's cached token. Presents as the Codex client, speaks the Responses
 * API (forced SSE), and assembles a non-streaming ModelResponse. Refreshes the
 * token proactively near expiry; a 401 means the token was rejected (revoked) and
 * surfaces as a ProviderAuthError. Just another `ModelProvider`.
 */
export function chatgptSubscriptionProvider(config: ChatgptSubscriptionConfig): ModelProvider {
  const authPath = config.authPath ?? defaultCodexAuthPath();
  const doFetch = config.fetchImpl ?? fetch;
  // Stable per-conversation identifiers, like a real Codex session.
  const sessionId = randomUUID();
  const threadId = randomUUID();
  const version = config.clientVersion ?? codexClientVersion();

  function buildBody(request: CompletionRequest, opts?: CompletionOptions): Record<string, unknown> {
    const { instructions, input } = toResponsesInput(request.messages);
    const hasTools = request.tools.length > 0;
    return {
      // A per-call model (the conversation's selection) overrides the configured default.
      model: opts?.model ?? config.model,
      ...(instructions.length > 0 ? { instructions } : {}),
      input,
      // Reasoning effort, when the conversation chose one (the Responses param this used to omit).
      ...(opts?.effort ? { reasoning: { effort: opts.effort } } : {}),
      ...(hasTools ? { tools: request.tools.map(toResponsesTool), tool_choice: "auto" } : {}),
      parallel_tool_calls: false,
      store: false,
      stream: true,
      include: [],
      prompt_cache_key: threadId,
    };
  }

  async function send(request: CompletionRequest, opts?: CompletionOptions): Promise<Response> {
    // loadCredentials refreshes proactively when the token is near expiry - that
    // is the only legitimate refresh point. A 401 here is NOT an expiry signal.
    const creds = await loadCredentials({ authPath, fetchImpl: doFetch, now: config.now });
    // A connect timeout: abort if the response does not START within the window (a stalled connection),
    // then clear it the moment headers arrive so the stream that follows is bounded only by the model
    // and the kill switch, never cut by this timer. The kill switch stays live on the stream because the
    // combined signal still carries opts.signal after the timer is cleared.
    const { signal, clear } = timeoutSignal(opts?.signal, CONNECT_TIMEOUT_MS);
    try {
      return await doFetch(`${BASE_URL}/responses`, {
        method: "POST",
        headers: authHeaders(creds, { sessionId, threadId, version }),
        body: JSON.stringify(buildBody(request, opts)),
        signal, // the kill switch and the connect timeout, combined
      });
    } finally {
      clear();
    }
  }

  return {
    id: "chatgpt-subscription",
    async complete(request: CompletionRequest, opts?: CompletionOptions) {
      const res = await send(request, opts);
      if (res.ok) return consumeResponsesStream(res, opts?.onDelta);

      const detail = (await res.text().catch(() => "")).slice(0, 800);
      if (res.status === 401) {
        // The token was rejected despite being structurally valid (revoked /
        // replaced / blocked). Refreshing won't help - re-auth is the only fix.
        throw new ProviderAuthError(
          `ChatGPT auth rejected (401 - ${serverError(detail)}). Your Codex login was revoked or replaced; ` +
            `run \`codex login\` to re-authenticate.`,
        );
      }
      throw new Error(`subscription request failed: ${res.status} ${res.statusText} ${detail}`.trim());
    },
  };
}

/** Pull a concise "code: message" from an OpenAI-style JSON error body. */
function serverError(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; code?: string } };
    const code = parsed.error?.code ?? "";
    const message = parsed.error?.message ?? "";
    const combined = [code, message].filter((s) => s.length > 0).join(": ");
    return combined.length > 0 ? combined : body.slice(0, 200);
  } catch {
    return body.slice(0, 200);
  }
}
