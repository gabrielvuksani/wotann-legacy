import { join } from "node:path";
import { parseArgs } from "./args";
import { loadConfig } from "../config/config";
import type { AppConfig } from "../config/config";
import { buildServices } from "../index";
import { runTurn } from "../runtime/driver";
import { scriptedProvider } from "../providers/scripted";
import { isCodexCliAvailable, runCodexLogin, installCodexCli } from "../providers/codex-login";
import { openMemoryStore } from "../memory";
import { readEvents, latestSessionId } from "../sessions/store";
import { formatActivity } from "../sessions/activity";
import type { ModelProvider } from "../providers/types";
import type { ModelResponse, Risk, ToolCall } from "../core/types";
import type { Json } from "../shared/json";

/** Describe a consequential action in plain language for the confirmation prompt. */
function describeCall(call: ToolCall): string {
  const a = call.arguments as Record<string, unknown>;
  if (call.name === "files_write") return `write to "${String(a["path"])}"`;
  if (call.name === "files_restore") return `restore the previous version of "${String(a["path"])}"`;
  if (call.name === "browse_click") return `click the ${String(a["role"])} "${String(a["name"])}" on the page`;
  if (call.name === "browse_type") return `type into the ${String(a["role"])} "${String(a["name"])}" on the page`;
  if (call.name === "browse_press") return `press the ${String(a["key"])} key on the page`;
  return `run ${call.name}`;
}

/** Show a short preview of what a consequential action will do (e.g. the content to write/type). */
function previewCall(call: ToolCall): void {
  const a = call.arguments as Record<string, unknown>;
  const content = a["content"];
  if (call.name === "files_write" && typeof content === "string") {
    const lines = content.split("\n");
    console.log("   ┌─ preview ─");
    for (const line of lines.slice(0, 12)) console.log(`   │ ${line.slice(0, 100)}`);
    if (lines.length > 12) console.log(`   │ …(+${lines.length - 12} more lines)`);
    console.log("   └─");
  }
  const text = a["text"];
  if (call.name === "browse_type" && typeof text === "string") {
    console.log(`   ┌─ text to type ─\n   │ ${text.slice(0, 200)}\n   └─`);
  }
}

/** The trust gate: preview a consequential action and ask the user to confirm it. */
async function cliApprove(call: ToolCall, risk: Risk): Promise<boolean> {
  console.log(`\n⚠  The agent wants to ${describeCall(call)}  (${risk}).`);
  previewCall(call);
  return confirmYesNo("Allow it?");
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

/** The event kinds printStep actually renders — so the caller knows when to break a streamed line. */
const PRINTED_STEP_KINDS: ReadonlySet<string> = new Set([
  "tool_call",
  "tool_result",
  "memory_captured",
  "retry",
  "error",
  "verification",
]);

/** Print one step to the terminal as it happens, so long turns show live progress. */
function printStep(kind: string, data: Json): void {
  if (kind === "tool_call") {
    const d = data as { name?: string; arguments?: unknown };
    console.log(`  → ${d.name ?? "?"}(${JSON.stringify(d.arguments ?? {})})`);
  } else if (kind === "tool_result") {
    const d = data as { ok?: boolean; content?: string };
    const head = (d.content ?? "").split("\n")[0] ?? "";
    console.log(`    ${d.ok ? "ok" : "x"} ${head.slice(0, 100)}`);
  } else if (kind === "memory_captured") {
    const d = data as { text?: string };
    console.log(`  ✎ remembered: ${d.text ?? ""}`);
  } else if (kind === "retry") {
    const d = data as { attempt?: number; of?: number; message?: string };
    console.log(`  ↻ transient error — retrying (${d.attempt ?? 1}/${d.of ?? 1}): ${(d.message ?? "").slice(0, 80)}`);
  } else if (kind === "error") {
    const d = data as { message?: string };
    console.log(`  ! ${d.message ?? "error"}`);
  } else if (kind === "verification") {
    const d = data as { verdict?: string; confidence?: string; note?: string };
    const mark = d.verdict === "verified" ? "✓" : d.verdict === "contradicted" ? "✗" : "⚠";
    console.log(`  ${mark} ${d.verdict ?? "?"} (${d.confidence ?? "?"} confidence)${d.note ? ` — ${d.note}` : ""}`);
  }
}

/** `--memories`: show the user exactly what the agent has stored about them, then exit. */
function printMemories(memoryPath: string): void {
  const store = openMemoryStore(memoryPath);
  try {
    const all = store.all();
    if (all.length === 0) {
      console.log("I don't have any memories about you yet.");
      return;
    }
    console.log(`Here's what I remember about you (${all.length}):\n`);
    for (const m of all) console.log(`  • [${m.kind}] ${m.text}`);
  } finally {
    store.close();
  }
}

/** `--activity`: show what the agent did in a session (named via --session, else the latest), then exit. */
async function printActivity(sessionsDir: string, sessionArg: string | undefined): Promise<void> {
  const id = sessionArg ?? (await latestSessionId(sessionsDir));
  if (id === null) {
    console.log("No sessions yet — nothing to show.");
    return;
  }
  const events = await readEvents(sessionsDir, id);
  if (events.length === 0) {
    console.log(`Session ${id} has no recorded activity.`);
    return;
  }
  console.log(`Activity for session ${id}:\n`);
  console.log(formatActivity(events));
}

/** Read one line from stdin (for consent prompts). */
async function readLine(): Promise<string> {
  const reader = Bun.stdin.stream().getReader();
  try {
    const { value } = await reader.read();
    return value ? new TextDecoder().decode(value) : "";
  } finally {
    reader.releaseLock();
  }
}

async function confirmYesNo(question: string): Promise<boolean> {
  process.stdout.write(`${question} [y/N] `);
  return (await readLine()).trim().toLowerCase().startsWith("y");
}

/** No model configured: install the Codex CLI (with consent) if needed, then sign in. */
async function signInOrExit(): Promise<AppConfig> {
  if (!isCodexCliAvailable()) {
    const consent = await confirmYesNo(
      "To sign in with your ChatGPT plan, the Codex CLI needs to be installed. Install it now?",
    );
    if (!consent) {
      console.error("Okay — install it yourself (`brew install codex` / `npm i -g @openai/codex`), set OPENAI_API_KEY, or use --demo.");
      process.exit(1);
    }
    console.log("Installing the Codex CLI...\n");
    let installed = false;
    try {
      installed = await installCodexCli();
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
    if (!installed) {
      console.error("Install didn't complete. Try manually: https://github.com/openai/codex");
      process.exit(1);
    }
    console.log("Installed.\n");
  }

  console.log("Opening ChatGPT sign-in in your browser...\n");
  const ok = await runCodexLogin();
  if (!ok) {
    console.error("Sign-in didn't complete. Try `codex login` directly, or set OPENAI_API_KEY.");
    process.exit(1);
  }
  const next = loadConfig(process.env, process.cwd());
  if (next.provider === null) {
    console.error("Still not signed in. Please try again, or set OPENAI_API_KEY.");
    process.exit(1);
  }
  console.log("Signed in. Continuing...\n");
  return next;
}

async function main(): Promise<void> {
  const { demo, memories, activity, sessionArg, message } = parseArgs(process.argv.slice(2));
  let config = loadConfig(process.env, process.cwd());

  if (memories) {
    printMemories(config.memoryPath);
    return;
  }

  if (activity) {
    await printActivity(config.sessionsDir, sessionArg);
    return;
  }

  if (message.length === 0) {
    console.error(
      'usage: bun run cli [--demo] [--session <id>] "your message"   |   bun run cli --memories   |   bun run cli --activity [--session <id>]',
    );
    process.exit(1);
  }

  const sessionId = sessionArg ?? `cli-${Date.now()}`;

  let providerOverride: ModelProvider | undefined;
  if (demo) {
    providerOverride = demoProvider(message, config.workspaceRoot);
  } else if (config.provider === null) {
    config = await signInOrExit(); // we log you in
  }

  let eventCount = 0;
  let streamedChars = 0;
  let midLine = false; // true when streamed answer text left the cursor mid-line
  const onEvent = (kind: string, data: Json): void => {
    eventCount += 1;
    // Don't let a step trace collide with answer text the model streamed before acting.
    if (midLine && PRINTED_STEP_KINDS.has(kind)) {
      process.stdout.write("\n");
      midLine = false;
    }
    printStep(kind, data);
  };
  const onDelta = (text: string): void => {
    if (streamedChars === 0) process.stdout.write("\n"); // separate the answer from the step trace
    streamedChars += text.length;
    process.stdout.write(text);
    midLine = !text.endsWith("\n");
  };

  // The kill switch: Ctrl-C once stops the agent gracefully (it halts between steps and the
  // browser is cleaned up below); Ctrl-C again force-quits. Without this, Ctrl-C would hard-kill
  // mid-action and could orphan the Chrome subprocess.
  const aborter = new AbortController();
  let interrupts = 0;
  const onSigint = (): void => {
    interrupts += 1;
    if (interrupts === 1) {
      console.log("\n\n⏹  Stopping… (press Ctrl-C again to force-quit)");
      aborter.abort();
    } else {
      process.exit(130);
    }
  };
  process.on("SIGINT", onSigint);

  let services = buildServices({ config, providerOverride, approve: cliApprove });
  try {
    let result = await runTurn({ ...services, onEvent, onDelta, signal: aborter.signal }, sessionId, message);

    // Reactive re-login: if the subscription token was revoked mid-turn, re-auth and retry once.
    if (!demo && !result.stopped && result.errorKind === "auth") {
      console.log("\nYour ChatGPT login was revoked or replaced. Let's sign in again...\n");
      if (await runCodexLogin()) {
        await services.browser?.close();
        config = loadConfig(process.env, process.cwd());
        services = buildServices({ config, approve: cliApprove });
        result = await runTurn({ ...services, onEvent, onDelta, signal: aborter.signal }, sessionId, message);
      }
    }

    if (result.stopped) {
      console.log("\n⏹  Stopped. The agent halted between steps; cleaning up.");
    } else if (streamedChars > 0) {
      // The answer streamed live — it's already on screen; just close the line.
      process.stdout.write("\n");
    } else {
      console.log(`\n${result.reply || "(no reply)"}`);
    }
    console.log(`\n· ${eventCount} events · ${join(config.sessionsDir, `${sessionId}.session.jsonl`)}`);
  } finally {
    process.off("SIGINT", onSigint);
    await services.browser?.close(); // stop Chrome (no-op if it never launched)
  }
}

main()
  .then(() => process.exit(0)) // one-shot: exit cleanly once the turn + browser cleanup are done
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
