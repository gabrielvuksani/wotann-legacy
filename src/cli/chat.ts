import { join } from "node:path";
import { parseArgs } from "./args";
import { loadConfig } from "../config/config";
import { buildServices } from "../index";
import { runTurn } from "../runtime/driver";
import { scriptedProvider } from "../providers/scripted";
import { readEvents } from "../sessions/store";
import type { ModelProvider } from "../providers/types";
import type { ModelResponse, Risk, ToolCall } from "../core/types";
import type { SessionEvent } from "../sessions/types";

/** Skeleton CLI consent: deny non-safe actions by default (the v0 verbs are all safe). */
function cliApprove(call: ToolCall, risk: Risk): boolean {
  console.log(`[approval] ${call.name} (${risk}) needs confirmation — denied by default in the skeleton CLI.`);
  return false;
}

/** A scripted, query-aware demo: runs a real tool call, with an honestly-canned summary. */
function demoProvider(message: string, workspace: string): ModelProvider {
  const firstWord = message.split(/\s+/)[0] ?? "the";
  const plan: ModelResponse[] = [
    { content: "", toolCalls: [{ id: "d1", name: "files_search", arguments: { query: firstWord } }] },
    {
      content:
        `[scripted demo] I ran a real tool call — files_search for "${firstWord}" in ${workspace} — and logged ` +
        `each step to the session. No model is connected, so this summary is canned: set OPENAI_API_KEY and drop ` +
        `--demo to use a real model.`,
      toolCalls: [],
    },
  ];
  return scriptedProvider(plan);
}

function printActivity(events: readonly SessionEvent[]): void {
  for (const e of events) {
    if (e.kind === "tool_call") {
      const d = e.data as { name?: string; arguments?: unknown };
      console.log(`  → ${d.name ?? "?"}(${JSON.stringify(d.arguments ?? {})})`);
    } else if (e.kind === "tool_result") {
      const d = e.data as { ok?: boolean; content?: string };
      const head = (d.content ?? "").split("\n")[0] ?? "";
      console.log(`    ${d.ok ? "ok" : "x"} ${head.slice(0, 100)}`);
    }
  }
}

async function main(): Promise<void> {
  const { demo, sessionArg, message } = parseArgs(process.argv.slice(2));
  if (message.length === 0) {
    console.error('usage: bun run cli [--demo] [--session <id>] "your message"');
    process.exit(1);
  }

  const config = loadConfig(process.env, process.cwd());
  // Fresh session per run by default — each invocation is its own clean audit
  // trail. Pass --session <id> to reuse/inspect a specific one.
  const sessionId = sessionArg ?? `cli-${Date.now()}`;

  let providerOverride: ModelProvider | undefined;
  if (demo) {
    providerOverride = demoProvider(message, config.workspaceRoot);
  } else if (config.provider === null) {
    console.error(
      `No model configured. Sign in with your ChatGPT plan (\`codex login\`), set OPENAI_API_KEY, or try:\n` +
        `  bun run cli --demo ${JSON.stringify(message)}`,
    );
    process.exit(1);
  }

  const services = buildServices({ config, providerOverride, approve: cliApprove });
  const result = await runTurn(services, sessionId, message);

  const events = await readEvents(config.sessionsDir, sessionId);
  printActivity(events);
  console.log(`\n${result.reply || "(no reply)"}`);
  console.log(`\n· ${events.length} events · ${join(config.sessionsDir, `${sessionId}.session.jsonl`)}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
