import { parseArgs } from "./args";
import { loadConfig } from "../config/config";
import { loadOrCreateToken } from "../daemon/token";
import { createDaemonClient } from "./daemon-client";
import type { SseFrame } from "./daemon-client";
import { printStep, PRINTED_STEP_KINDS } from "./render";
import { cliApprove, cliAskQuestion } from "./consent";
import { runRepl } from "./repl";
import type { Risk, ToolCall } from "../core/types";
import type { Json } from "../shared/json";

/**
 * The remote CLI client: a thin control surface that drives the agent over the daemon's RPC + SSE
 * channel instead of running the turn in-process. It reuses the in-process CLI's exact rendering
 * (`printStep`) and consent prompt (`cliApprove`), so a turn looks identical whether it runs here
 * or on a phone. This is the reference client the iOS/desktop app mirrors.
 *
 *   Terminal 1:  bun run daemon
 *   Terminal 2:  bun run cli:remote "what's in my notes?"
 */
async function runRemoteMessage(
  client: ReturnType<typeof createDaemonClient>,
  baseUrl: string,
  sessionId: string,
  message: string,
): Promise<void> {
  // Streaming-render state, mirroring src/cli/chat.ts so the on-screen experience is identical.
  let eventCount = 0;
  let streamedChars = 0;
  let midLine = false; // true when streamed answer text left the cursor mid-line

  // Ctrl-C is the kill switch - it unblocks a waiting consent prompt (-> deny) AND travels to the
  // daemon as chat.cancel (the turn runs there, not here). The turn then unwinds and the channel
  // delivers `done`, so this client exits 0 cleanly rather than being signal-killed. Press again to force-quit.
  const approvalAborter = new AbortController();
  let interrupts = 0;
  const onSigint = (): void => {
    interrupts += 1;
    if (interrupts === 1) {
      console.log("\n\n⏹  Stopping... (press Ctrl-C again to force-quit)");
      approvalAborter.abort();
      void client.cancel(sessionId).catch(() => {});
    } else {
      process.exit(130);
    }
  };
  process.on("SIGINT", onSigint);

  // The turn is done when the channel delivers `done` or `error`; that closes the channel.
  const channel = new AbortController();
  let finish: () => void = () => {};
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });

  // One session's channel carries ALL its turns; we render only ours, matched by turnId.
  let myTurnId = "";

  const onFrame = async (f: SseFrame): Promise<void> => {
    const turnId = (f.data as { turnId?: string }).turnId;
    switch (f.event) {
      case "ready": {
        // The channel is live and subscribed - only now is it safe to send (so no event is missed).
        const res = await client.send(sessionId, message);
        myTurnId = res.turnId ?? "";
        if (res.accepted === false) {
          console.log(`\n${res.reason ?? "The agent couldn't accept the message."}`);
          finish();
        } else if (res.queued) {
          console.log("\n⏳ Queued - the agent is busy; this runs after the current turn finishes...");
        }
        return;
      }
      case "event": {
        if (turnId !== myTurnId) return; // another turn on this session - not ours
        const d = f.data as { kind?: string; data?: Json };
        const kind = d.kind ?? "";
        eventCount += 1;
        if (midLine && PRINTED_STEP_KINDS.has(kind)) {
          process.stdout.write("\n");
          midLine = false;
        }
        printStep(kind, d.data ?? null);
        return;
      }
      case "delta": {
        if (turnId !== myTurnId) return;
        const text = String((f.data as { text?: string }).text ?? "");
        if (streamedChars === 0) process.stdout.write("\n");
        streamedChars += text.length;
        process.stdout.write(text);
        midLine = !text.endsWith("\n");
        return;
      }
      case "approval_request": {
        if (turnId !== myTurnId) return;
        const d = f.data as { callId?: string; name?: string; risk?: Risk; arguments?: Json };
        if (midLine) {
          process.stdout.write("\n");
          midLine = false;
        }
        const call: ToolCall = { id: d.callId ?? "", name: d.name ?? "", arguments: d.arguments ?? {} };
        const ok = await cliApprove(call, d.risk ?? "caution", approvalAborter.signal);
        await client.approve(d.callId ?? "", ok);
        return;
      }
      case "question_request": {
        if (turnId !== myTurnId) return;
        const d = f.data as { callId?: string; question?: string; options?: string[] };
        if (midLine) {
          process.stdout.write("\n");
          midLine = false;
        }
        const answer = await cliAskQuestion(d.question ?? "", d.options ?? [], approvalAborter.signal);
        if (answer !== null) await client.answer(d.callId ?? "", answer);
        return;
      }
      case "done": {
        if (turnId !== myTurnId) return;
        const r = f.data as { reply?: string; stopped?: boolean };
        if (r.stopped) console.log("\n⏹  Stopped. The agent halted between steps.");
        else if (streamedChars > 0) process.stdout.write("\n");
        else console.log(`\n${r.reply || "(no reply)"}`);
        console.log(`\n· ${eventCount} events · session ${sessionId}`);
        finish();
        return;
      }
      case "error": {
        if (turnId !== myTurnId) return;
        console.error(`\n! ${String((f.data as { message?: string }).message ?? "error")}`);
        finish();
        return;
      }
      default:
        return;
    }
  };

  const watching = client.watch(sessionId, onFrame, channel.signal).catch((err: unknown) => {
    console.error(
      `\nCouldn't reach the agent at ${baseUrl}. Is the daemon running?  Start it with:  bun run daemon\n` +
        `(${err instanceof Error ? err.message : String(err)})`,
    );
    process.exit(1);
  });

  await finished;
  channel.abort(); // close the event channel now that the turn is done
  await watching;
  process.off("SIGINT", onSigint);
}

function usage(): string {
  return (
    'usage: bun run cli:remote [--session <id>] "your message"\n' +
    "       bun run cli:remote [--repl] [--session <id>]\n" +
    "       (start the daemon first: bun run daemon)"
  );
}

async function main(): Promise<void> {
  const { message, repl, sessionArg } = parseArgs(process.argv.slice(2));
  const wantsRepl = repl === true || message.length === 0;
  if (wantsRepl && process.stdin.isTTY !== true) {
    console.error(usage());
    process.exit(1);
  }

  const config = loadConfig(process.env, process.cwd());
  const token = await loadOrCreateToken(config.tokenPath);
  const baseUrl = `http://127.0.0.1:${config.port}`;
  const client = createDaemonClient(baseUrl, token);
  const sessionId = sessionArg ?? `remote-${Date.now()}`;

  if (wantsRepl) {
    await runRepl({
      banner: `Wotann remote REPL - session ${sessionId}`,
      prompt: "wotann:remote> ",
      run: (line) => runRemoteMessage(client, baseUrl, sessionId, line),
    });
    return;
  }

  await runRemoteMessage(client, baseUrl, sessionId, message);
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
