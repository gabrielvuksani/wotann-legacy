import type { Risk, ToolCall } from "../core/types";

/** Describe a consequential action in plain language for the confirmation prompt. */
function describeCall(call: ToolCall): string {
  const a = call.arguments as Record<string, unknown>;
  if (call.name === "files_write") return `write to "${String(a["path"])}"`;
  if (call.name === "files_restore") return `restore the previous version of "${String(a["path"])}"`;
  if (call.name === "files_move") return `move "${String(a["from"])}" to "${String(a["to"])}"`;
  if (call.name === "browse_click") return `click the ${String(a["role"])} "${String(a["name"])}" on the page`;
  if (call.name === "browse_type") {
    return `${a["replace"] === true ? "replace text in" : "type into"} the ${String(a["role"])} "${String(a["name"])}" on the page`;
  }
  if (call.name === "browse_press") return `press the ${String(a["key"])} key on the page`;
  if (call.name === "show_notification") return `show a notification titled "${String(a["title"])}"`;
  if (call.name === "music_control") return `control Music: ${String(a["action"])}`;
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
    if (lines.length > 12) console.log(`   │ ...(+${lines.length - 12} more lines)`);
    console.log("   └─");
  }
  const text = a["text"];
  if (call.name === "browse_type" && typeof text === "string") {
    const label = a["replace"] === true ? "replacement text" : "text to type";
    console.log(`   ┌─ ${label} ─\n   │ ${text.slice(0, 200)}\n   └─`);
  }
}

/**
 * Read one line from stdin (for consent prompts). Abortable: if `signal` fires - e.g. the user hits
 * Ctrl-C while the prompt is waiting - the pending read is cancelled and resolves to "", which every
 * caller treats as a deny. Without this, a Ctrl-C at the `[y/N]` prompt leaves the read blocked, the
 * turn can't unwind, and the process is signal-killed (exit 130) instead of stopping cleanly.
 */
function readLine(signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return Promise.resolve("");
  return new Promise<string>((resolve) => {
    const stdin = process.stdin;
    let settled = false;
    const finish = (value: string): void => {
      if (settled) return;
      settled = true;
      stdin.off("data", onData);
      signal?.removeEventListener("abort", onAbort);
      stdin.pause();
      resolve(value);
    };
    // Event-based, NOT a blocking read: on a real TTY a blocked `Bun.stdin` read won't unblock on
    // abort, so Ctrl-C would strand the turn (exit 130). A `data` listener detaches cleanly instead.
    const onData = (chunk: Buffer): void => finish(chunk.toString("utf8"));
    const onAbort = (): void => finish(""); // Ctrl-C while the prompt waits -> empty -> deny
    signal?.addEventListener("abort", onAbort);
    stdin.resume();
    stdin.once("data", onData);
  });
}

export async function confirmYesNo(question: string, signal?: AbortSignal): Promise<boolean> {
  process.stdout.write(`${question} [y/N] `);
  return (await readLine(signal)).trim().toLowerCase().startsWith("y");
}

/** The trust gate: preview a consequential action and ask the user to confirm it. Shared by the
 * in-process CLI and the remote client, so consent looks identical whether the turn runs here or in
 * the daemon. `signal` (Ctrl-C) makes a waiting prompt resolve to deny rather than hanging. */
export async function cliApprove(call: ToolCall, risk: Risk, signal?: AbortSignal): Promise<boolean> {
  console.log(`\n⚠  The agent wants to ${describeCall(call)}  (${risk}).`);
  previewCall(call);
  return confirmYesNo("Allow it?", signal);
}
