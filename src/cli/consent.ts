import type { Risk, ToolCall } from "../core/types";
import { browserTextPreview } from "../browser/sensitive";

/** Describe a consequential action in plain language for the confirmation prompt. */
function describeCall(call: ToolCall): string {
  const a = call.arguments as Record<string, unknown>;
  if (call.name === "files_write") return `write to "${String(a["path"])}"`;
  if (call.name === "files_restore") return `restore the previous version of "${String(a["path"])}"`;
  if (call.name === "files_move") return `move "${String(a["from"])}" to "${String(a["to"])}"`;
  if (call.name === "browse_hover") return `hover over the ${String(a["role"])} "${String(a["name"])}" on the page`;
  if (call.name === "browse_click") return `click the ${String(a["role"])} "${String(a["name"])}" on the page`;
  if (call.name === "browse_type") {
    return `${a["replace"] === true ? "replace text in" : "type into"} the ${String(a["role"])} "${String(a["name"])}" on the page`;
  }
  if (call.name === "browse_select") return `select "${String(a["option"])}" in the ${String(a["role"])} "${String(a["name"])}" on the page`;
  if (call.name === "browse_upload_file") {
    const paths = Array.isArray(a["paths"]) ? a["paths"] : [];
    return `upload ${paths.length} ${paths.length === 1 ? "file" : "files"} to the ${String(a["role"])} "${String(a["name"])}" on the page`;
  }
  if (call.name === "browse_download_file") {
    const dest = typeof a["path"] === "string" ? ` to "${a["path"]}"` : "";
    return `download a file from the ${String(a["role"])} "${String(a["name"])}" on the page${dest}`;
  }
  if (call.name === "browse_fill_form") {
    const fields = Array.isArray(a["fields"]) ? a["fields"] : [];
    return `fill ${fields.length} ${fields.length === 1 ? "field" : "fields"} on the page`;
  }
  if (call.name === "browse_execute") return `run and verify a browser plan: ${String(a["intent"] ?? "untitled plan")}`;
  if (call.name === "browse_press") return `press the ${String(a["key"])} key on the page`;
  if (call.name === "desktop_double_click_point") return `double-click a visual screen point (${String(a["x"])}, ${String(a["y"])})`;
  if (call.name === "desktop_right_click_point") return `right-click a visual screen point (${String(a["x"])}, ${String(a["y"])})`;
  if (call.name === "desktop_drag_point") return `drag a visual screen point from (${String(a["fromX"])}, ${String(a["fromY"])}) to (${String(a["toX"])}, ${String(a["toY"])})`;
  if (call.name === "desktop_close_window") {
    const title = typeof a["title"] === "string" ? ` window "${a["title"]}"` : " window";
    return `close ${(a["app"] as string | undefined) ?? "the frontmost app"}${title}`;
  }
  if (call.name === "desktop_execute") return `run a Mac app plan: ${String(a["intent"] ?? "untitled plan")}`;
  if (call.name === "desktop_type") return a["sensitive"] === true ? "type sensitive text on the screen" : "type text on the screen";
  if (call.name === "desktop_set_value") {
    const field = String(a["title"] ?? a["role"] ?? "a field");
    return a["sensitive"] === true ? `set sensitive text in "${field}" on the screen` : `set "${field}" on the screen`;
  }
  if (call.name === "desktop_shortcut") {
    const modifiers = Array.isArray(a["modifiers"]) ? a["modifiers"].join("-") : "";
    return `press the ${modifiers}-${String(a["key"])} shortcut`;
  }
  if (call.name === "mcp_server_tools_probe") return `connect to MCP server "${String(a["id"])}" briefly to list its tools`;
  if (call.name === "mcp_server_tool_call") return `call MCP tool "${String(a["toolName"])}" on server "${String(a["id"])}"`;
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
    const preview = browserTextPreview({
      role: typeof a["role"] === "string" ? a["role"] : undefined,
      name: typeof a["name"] === "string" ? a["name"] : undefined,
      text,
      sensitive: a["sensitive"] === true,
    });
    console.log(`   ┌─ ${label} ─\n   │ ${preview}\n   └─`);
  }
  if (call.name === "browse_select" && typeof a["option"] === "string") {
    console.log(`   ┌─ option ─\n   │ ${a["option"].slice(0, 120)}\n   └─`);
  }
  if (call.name === "desktop_type" && typeof text === "string") {
    const preview = browserTextPreview({ text, sensitive: a["sensitive"] === true }, 120);
    console.log(`   ┌─ text to type ─\n   │ ${preview}\n   └─`);
  }
  if (call.name === "desktop_set_value" && typeof a["value"] === "string") {
    const preview = browserTextPreview({ text: a["value"], sensitive: a["sensitive"] === true }, 120);
    console.log(`   ┌─ value to set ─\n   │ ${preview}\n   └─`);
  }
  if (call.name === "browse_upload_file" && Array.isArray(a["paths"])) {
    console.log("   ┌─ files ─");
    for (const path of a["paths"].slice(0, 8)) console.log(`   │ ${String(path).slice(0, 120)}`);
    if (a["paths"].length > 8) console.log(`   │ ...(+${a["paths"].length - 8} more files)`);
    console.log("   └─");
  }
  if (call.name === "browse_download_file" && typeof a["path"] === "string") {
    console.log(`   ┌─ save as ─\n   │ ${a["path"].slice(0, 120)}\n   └─`);
  }
  if (call.name === "mcp_server_tools_probe" && typeof a["purpose"] === "string") {
    console.log(`   ┌─ purpose ─\n   │ ${a["purpose"].slice(0, 160)}\n   └─`);
  }
  if (call.name === "mcp_server_tool_call") {
    if (typeof a["purpose"] === "string") {
      console.log(`   ┌─ purpose ─\n   │ ${a["purpose"].slice(0, 160)}\n   └─`);
    }
    if (typeof a["expectedOutcome"] === "string") {
      console.log(`   ┌─ expected ─\n   │ ${a["expectedOutcome"].slice(0, 160)}\n   └─`);
    }
    const mcpArgs = typeof a["arguments"] === "object" && a["arguments"] !== null && !Array.isArray(a["arguments"])
      ? Object.keys(a["arguments"] as Record<string, unknown>).sort()
      : [];
    const sensitive = Array.isArray(a["sensitiveArgumentKeys"]) ? a["sensitiveArgumentKeys"].map(String).sort() : [];
    if (mcpArgs.length > 0 || sensitive.length > 0) {
      console.log("   ┌─ MCP arguments ─");
      if (mcpArgs.length > 0) console.log(`   │ keys: ${mcpArgs.slice(0, 20).join(", ")}`);
      if (sensitive.length > 0) console.log(`   │ sensitive keys: ${sensitive.slice(0, 20).join(", ")}`);
      console.log("   └─");
    }
  }
  if (call.name === "browse_fill_form" && Array.isArray(a["fields"])) {
    console.log("   ┌─ fields ─");
    for (const field of a["fields"].slice(0, 8)) {
      if (typeof field !== "object" || field === null) continue;
      const rec = field as Record<string, unknown>;
      const name = String(rec["name"] ?? "field");
      const rawValue = String(rec["text"] ?? "");
      const value = browserTextPreview({
        role: typeof rec["role"] === "string" ? rec["role"] : undefined,
        name,
        text: rawValue,
        sensitive: rec["sensitive"] === true,
      }, 120);
      console.log(`   │ ${name}: ${value.slice(0, 120)}`);
    }
    if (a["fields"].length > 8) console.log(`   │ ...(+${a["fields"].length - 8} more fields)`);
    console.log("   └─");
  }
  if (call.name === "browse_execute" && Array.isArray(a["steps"])) {
    console.log("   ┌─ browser plan ─");
    for (const step of a["steps"].slice(0, 8)) {
      if (typeof step !== "object" || step === null) continue;
      const rec = step as Record<string, unknown>;
      const action = String(rec["action"] ?? "step");
      const name = rec["name"] !== undefined ? ` ${String(rec["name"]).slice(0, 80)}` : "";
      const option = rec["option"] !== undefined ? ` -> ${String(rec["option"]).slice(0, 80)}` : "";
      const text =
        rec["text"] !== undefined
          ? `: ${browserTextPreview({
              role: typeof rec["role"] === "string" ? rec["role"] : undefined,
              name: typeof rec["name"] === "string" ? rec["name"] : undefined,
              text: String(rec["text"]),
              sensitive: rec["sensitive"] === true,
            }, 120)}`
          : "";
      const fields = Array.isArray(rec["fields"]) ? ` (${rec["fields"].length} fields)` : "";
      const kind = rec["kind"] !== undefined ? ` ${String(rec["kind"]).slice(0, 40)}` : "";
      const assertExpect = rec["expect"];
      let check = "";
      if (typeof assertExpect === "object" && assertExpect !== null) {
        const expectRec = assertExpect as Record<string, unknown>;
        const checks = ["text", "urlIncludes", "role", "name"].flatMap((key) => (expectRec[key] === undefined ? [] : [`${key}: ${String(expectRec[key]).slice(0, 60)}`]));
        check = checks.length > 0 ? ` (${checks.join("; ")})` : "";
      }
      console.log(`   │ ${action}${name}${option}${kind}${fields}${text}${check}`);
    }
    const expect = a["expect"];
    if (typeof expect === "object" && expect !== null) {
      const rec = expect as Record<string, unknown>;
      const checks = ["text", "urlIncludes", "role", "name"].flatMap((key) => (rec[key] === undefined ? [] : [`${key}: ${String(rec[key]).slice(0, 80)}`]));
      if (checks.length > 0) console.log(`   │ verify ${checks.join("; ")}`);
    }
    console.log("   │ rollback if verification fails");
    console.log("   └─");
  }
  if (call.name === "desktop_execute" && Array.isArray(a["steps"])) {
    console.log("   ┌─ desktop plan ─");
    for (const step of a["steps"].slice(0, 8)) {
      if (typeof step !== "object" || step === null) continue;
      const rec = step as Record<string, unknown>;
      const action = String(rec["action"] ?? "step");
      const target = rec["title"] ?? rec["role"] ?? rec["app"];
      const targetText = target !== undefined ? ` ${String(target).slice(0, 80)}` : "";
      let valueText = "";
      if (action === "type" && rec["text"] !== undefined) {
        valueText = `: ${browserTextPreview({ text: String(rec["text"]), sensitive: rec["sensitive"] === true }, 120)}`;
      } else if (action === "set_value" && rec["value"] !== undefined) {
        valueText = `: ${browserTextPreview({ text: String(rec["value"]), sensitive: rec["sensitive"] === true }, 120)}`;
      } else if (action === "key" && rec["key"] !== undefined) {
        valueText = ` ${String(rec["key"]).slice(0, 40)}`;
      } else if (action === "shortcut" && rec["key"] !== undefined) {
        const modifiers = Array.isArray(rec["modifiers"]) ? `${rec["modifiers"].map(String).join("-")}-` : "";
        valueText = ` ${modifiers}${String(rec["key"]).slice(0, 40)}`;
      } else if (action === "scroll" && rec["direction"] !== undefined) {
        valueText = ` ${String(rec["direction"]).slice(0, 40)}`;
      } else if (action === "assert") {
        const checks = ["text", "title", "role"].flatMap((key) => (rec[key] === undefined ? [] : [`${key}: ${String(rec[key]).slice(0, 60)}`]));
        valueText = checks.length > 0 ? ` (${checks.join("; ")}${rec["absent"] === true ? "; absent" : ""})` : "";
      }
      console.log(`   │ ${action}${targetText}${valueText}`);
    }
    if (a["steps"].length > 8) console.log(`   │ ...(+${a["steps"].length - 8} more steps)`);
    console.log("   │ no generic rollback; stops on first failed step");
    console.log("   └─");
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

/** Ask the agent's mid-turn question at the terminal. Options answer by number or text; an empty
 * or aborted read returns null so the caller leaves the question parked instead of sending "". */
export async function cliAskQuestion(
  question: string,
  options: readonly string[],
  signal?: AbortSignal,
): Promise<string | null> {
  console.log(`\n?  ${question}`);
  options.forEach((option, i) => console.log(`   ${i + 1}. ${option}`));
  process.stdout.write(options.length > 0 ? "Answer (number or text): " : "Answer: ");
  const raw = (await readLine(signal)).trim();
  if (raw === "") return null;
  const pick = Number.parseInt(raw, 10);
  if (Number.isInteger(pick) && pick >= 1 && pick <= options.length) return options[pick - 1] ?? raw;
  return raw;
}

/** The trust gate: preview a consequential action and ask the user to confirm it. Shared by the
 * in-process CLI and the remote client, so consent looks identical whether the turn runs here or in
 * the daemon. `signal` (Ctrl-C) makes a waiting prompt resolve to deny rather than hanging. */
export async function cliApprove(call: ToolCall, risk: Risk, signal?: AbortSignal): Promise<boolean> {
  console.log(`\n⚠  The agent wants to ${describeCall(call)}  (${risk}).`);
  previewCall(call);
  return confirmYesNo("Allow it?", signal);
}
