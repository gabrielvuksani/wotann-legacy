import { randomUUID } from "node:crypto";
import type { CompletionRequest, ModelProvider } from "./types";
import type { CodexCredentials } from "./codex-auth";
import { defaultCodexAuthPath, loadCredentials } from "./codex-auth";
import { ProviderAuthError } from "./errors";
import { parseResponsesStream, toResponsesInput, toResponsesTool } from "./responses-wire";

const BASE_URL = "https://chatgpt.com/backend-api/codex";

export interface ChatgptSubscriptionConfig {
  readonly model: string;
  /** Defaults to ~/.codex/auth.json. */
  readonly authPath?: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
}

function authHeaders(creds: CodexCredentials): Record<string, string> {
  return {
    authorization: `Bearer ${creds.accessToken}`,
    "chatgpt-account-id": creds.accountId,
    "openai-beta": "responses=experimental",
    originator: "codex_cli_rs",
    "content-type": "application/json",
    accept: "text/event-stream",
    "user-agent": "codex_cli_rs/0.131.0",
    "session-id": randomUUID(),
  };
}

/**
 * Provider that bills model calls to the user's ChatGPT subscription, reusing the
 * Codex CLI's cached token. Speaks the Responses API (forced SSE), maps the
 * neutral request, and assembles a non-streaming ModelResponse. On a 401 it
 * forces a token refresh and retries once. Just another `ModelProvider` —
 * nothing upstream knows the difference.
 */
export function chatgptSubscriptionProvider(config: ChatgptSubscriptionConfig): ModelProvider {
  const authPath = config.authPath ?? defaultCodexAuthPath();
  const doFetch = config.fetchImpl ?? fetch;

  function buildBody(request: CompletionRequest): Record<string, unknown> {
    const { instructions, input } = toResponsesInput(request.messages);
    const hasTools = request.tools.length > 0;
    return {
      model: config.model,
      ...(instructions.length > 0 ? { instructions } : {}),
      input,
      ...(hasTools ? { tools: request.tools.map(toResponsesTool), tool_choice: "auto" } : {}),
      parallel_tool_calls: true,
      store: false,
      stream: true,
      include: [],
    };
  }

  async function send(request: CompletionRequest): Promise<Response> {
    // loadCredentials refreshes proactively when the token is near expiry — that
    // is the only legitimate refresh point. A 401 here is NOT an expiry signal.
    const creds = await loadCredentials({ authPath, fetchImpl: doFetch, now: config.now });
    return doFetch(`${BASE_URL}/responses`, {
      method: "POST",
      headers: authHeaders(creds),
      body: JSON.stringify(buildBody(request)),
    });
  }

  return {
    id: "chatgpt-subscription",
    async complete(request) {
      const res = await send(request);
      if (res.ok) return parseResponsesStream(await res.text());

      const detail = (await res.text().catch(() => "")).slice(0, 800);
      if (res.status === 401) {
        // The token was rejected despite being structurally valid (revoked /
        // replaced / blocked). Refreshing won't help — re-auth is the only fix.
        throw new ProviderAuthError(
          `ChatGPT auth rejected (401 — ${serverError(detail)}). Your Codex login was revoked or replaced; ` +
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
