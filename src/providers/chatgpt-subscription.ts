import { randomUUID } from "node:crypto";
import type { CompletionRequest, ModelProvider } from "./types";
import type { CodexCredentials } from "./codex-auth";
import { defaultCodexAuthPath, loadCredentials } from "./codex-auth";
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
      parallel_tool_calls: false,
      store: false,
      stream: true,
      include: [],
    };
  }

  async function send(request: CompletionRequest, force: boolean): Promise<Response> {
    const creds = await loadCredentials({ authPath, fetchImpl: doFetch, now: config.now, force });
    return doFetch(`${BASE_URL}/responses`, {
      method: "POST",
      headers: authHeaders(creds),
      body: JSON.stringify(buildBody(request)),
    });
  }

  return {
    id: "chatgpt-subscription",
    async complete(request) {
      let res = await send(request, false);
      if (res.status === 401) {
        res = await send(request, true); // reactive refresh + retry once
      }
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 500);
        throw new Error(`subscription request failed: ${res.status} ${res.statusText} ${detail}`.trim());
      }
      return parseResponsesStream(await res.text());
    },
  };
}
