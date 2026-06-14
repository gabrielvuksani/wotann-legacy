import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { buildServices } from "../../src/index";
import { loadConfig } from "../../src/config/config";
import { runTurn } from "../../src/runtime/driver";
import { appendEvent } from "../../src/sessions/store";
import { createRegistry } from "../../src/tools/registry";
import type { Risk, ToolCall } from "../../src/core/types";
import type { Json } from "../../src/shared/json";

const APP = "osascript";
const TITLE_PREFIX = "Wotann Model Native Plan Dogfood";
const FIELD_LABEL = "Dogfood query";
const BUTTON_LABEL = "Submit";
const APP_HOME = "/Users/gabrielvuksani/Library/Application Support/Wotann";
const ALLOWED_TOOLS = new Set([
  "desktop_list_controls",
  "desktop_execute",
  "desktop_read",
  "desktop_wait_for",
  "desktop_set_value",
  "desktop_click",
  "desktop_key",
  "desktop_focus_window",
  "desktop_screenshot",
]);

type JsonObject = { readonly [key: string]: Json };

function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function jsonString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function jsonArray(value: unknown): readonly Json[] {
  return Array.isArray(value) ? value as readonly Json[] : [];
}

function dialogScript(title: string): string {
  return `display dialog "${FIELD_LABEL}" default answer "" buttons {"${BUTTON_LABEL}"} default button "${BUTTON_LABEL}" with title "${title}"`;
}

async function streamText(stream: ReadableStream<Uint8Array> | null): Promise<string> {
  if (stream === null) return "";
  return (await new Response(stream).text()).trim();
}

function readableStream(value: unknown): ReadableStream<Uint8Array> | null {
  return value instanceof ReadableStream ? value : null;
}

function appTarget(value: unknown): boolean {
  return value === undefined || value === APP;
}

function titleIsSubmit(value: unknown): boolean {
  return value === undefined || value === BUTTON_LABEL;
}

function roleLooksEditable(value: unknown): boolean {
  return value === undefined || value === "AXTextField" || value === "AXTextArea";
}

function stepIsAllowed(step: Json, expectedValue: string): boolean {
  if (!isJsonObject(step)) return false;
  const action = jsonString(step["action"]);
  if (step["sensitive"] === true) return false;
  switch (action) {
    case "focus":
    case "read":
      return appTarget(step["app"]);
    case "wait":
    case "assert":
      return appTarget(step["app"]);
    case "set_value":
      return appTarget(step["app"]) && roleLooksEditable(step["role"]) && step["value"] === expectedValue;
    case "click":
      return appTarget(step["app"]) && titleIsSubmit(step["title"]);
    case "key":
      return step["key"] === "return" || step["key"] === "enter";
    default:
      return false;
  }
}

function callIsAllowed(call: ToolCall, expectedValue: string): boolean {
  if (!ALLOWED_TOOLS.has(call.name)) return false;
  const args = isJsonObject(call.arguments) ? call.arguments : {};
  if (!appTarget(args["app"])) return false;

  switch (call.name) {
    case "desktop_list_controls":
    case "desktop_read":
    case "desktop_focus_window":
    case "desktop_screenshot":
      return true;
    case "desktop_wait_for":
      return true;
    case "desktop_execute":
      return jsonArray(args["steps"]).every((step) => stepIsAllowed(step, expectedValue));
    case "desktop_set_value":
      return roleLooksEditable(args["role"]) && args["value"] === expectedValue && args["sensitive"] !== true;
    case "desktop_click":
      return titleIsSubmit(args["title"]);
    case "desktop_key":
      return args["key"] === "return" || args["key"] === "enter";
    default:
      return false;
  }
}

function eventSummary(kind: string, data: Json): Json {
  if (!isJsonObject(data)) return data;
  if (kind === "model_response") {
    const toolCalls: readonly Json[] = jsonArray(data["toolCalls"]).map((entry) => {
      if (!isJsonObject(entry)) return entry;
      return {
        name: entry["name"] ?? null,
        arguments: entry["arguments"] ?? null,
      };
    });
    return {
      contentChars: jsonString(data["content"]).length,
      toolCalls,
    };
  }
  if (kind === "tool_result") {
    return {
      name: data["name"] ?? null,
      ok: data["ok"] ?? null,
      content: jsonString(data["content"]).slice(0, 500),
    };
  }
  if (kind === "stage") {
    return {
      kind: data["kind"] ?? null,
      title: data["title"] ?? null,
      detail: data["detail"] ?? null,
    };
  }
  return data;
}

function modelToolCalls(events: readonly { readonly kind: string; readonly data: Json }[]): readonly JsonObject[] {
  return events
    .filter((event) => event.kind === "model_response" && isJsonObject(event.data))
    .flatMap((event) => jsonArray((event.data as JsonObject)["toolCalls"]))
    .filter(isJsonObject);
}

function executeCallIncludesWait(call: JsonObject): boolean {
  if (jsonString(call["name"]) !== "desktop_execute") return false;
  const args = isJsonObject(call["arguments"]) ? call["arguments"] : {};
  return jsonArray(args["steps"]).some((step) => isJsonObject(step) && jsonString(step["action"]) === "wait");
}

function usedFollowThroughWait(events: readonly { readonly kind: string; readonly data: Json }[]): boolean {
  return modelToolCalls(events).some((call) => jsonString(call["name"]) === "desktop_wait_for" || executeCallIncludesWait(call));
}

async function dialogExit(
  dialog: ReturnType<typeof Bun.spawn>,
  timeoutMs: number,
): Promise<{ readonly exitCode: number; readonly timedOut: boolean }> {
  const timeout = sleep(timeoutMs).then(() => "timeout" as const);
  const exit = dialog.exited.then((code) => ({ code }));
  const result = await Promise.race([exit, timeout]);
  if (result === "timeout") return { exitCode: -1, timedOut: true };
  return { exitCode: result.code, timedOut: false };
}

async function main(): Promise<void> {
  const runId = `${Date.now()}`;
  const title = `${TITLE_PREFIX} ${runId}`;
  const value = `wotann model native ${runId.slice(-6)}`;
  const sessionDir = await mkdtemp(join(tmpdir(), "wotann-model-desktop-dogfood-"));
  const sessionId = `desktop_model_${runId}`;
  const events: Array<{ readonly kind: string; readonly data: Json }> = [];
  let dialog: ReturnType<typeof Bun.spawn> | undefined;
  let dialogCompleted = false;

  try {
    const config = {
      ...loadConfig(
        {
          ...process.env,
          AGENT_HOME: APP_HOME,
          AGENT_BROWSER: "off",
          AGENT_MEMORY: "off",
          AGENT_SHELL: "off",
          AGENT_VERIFY: "off",
          AGENT_MAX_MODEL_CALLS: "6",
        },
        process.cwd(),
      ),
      sessionsDir: sessionDir,
      memoryEnabled: false,
      browserEnabled: false,
      shellEnabled: false,
      verifyEnabled: false,
      maxModelCalls: 6,
    };

    if (config.provider?.kind !== "nvidia") {
      throw new Error(`Expected configured provider kind nvidia, got ${config.provider?.kind ?? "none"}.`);
    }

    dialog = Bun.spawn(["/usr/bin/osascript", "-e", dialogScript(title)], {
      stdout: "pipe",
      stderr: "pipe",
    });
    await sleep(1_000);

    const services = buildServices({
      config,
      approve: (call: ToolCall, _risk: Risk) => callIsAllowed(call, value),
    });
    const restrictedServices = {
      ...services,
      registry: createRegistry(services.registry.list().filter((tool) => ALLOWED_TOOLS.has(tool.name))),
      onEvent: (kind: string, data: Json) => events.push({ kind, data: eventSummary(kind, data) }),
      client: { surface: "cli" as const, deviceName: "Codex desktop dogfood" },
    };

    await appendEvent(config.sessionsDir, sessionId, {
      kind: "access_set",
      data: { level: "ask" },
    });

    const result = await runTurn(
      restrictedServices,
      sessionId,
      [
        "Controlled native desktop dogfood.",
        `A macOS osascript dialog titled "${title}" is open.`,
        `Use native desktop tools only. First call desktop_list_controls for app "${APP}".`,
        "If it returns a suggested desktop_execute plan, reuse that plan shape, including any follow-through wait or assert steps.",
        `Fill the editable field with exactly "${value}", click "${BUTTON_LABEL}", then answer with a short success receipt.`,
        "Do not use shell, browser, files, clipboard, or any app except osascript.",
      ].join("\n"),
    );

    const dialogResult = await dialogExit(dialog, 8_000);
    if (dialogResult.timedOut) {
      throw new Error(`The model turn finished without submitting the native dialog.\n\nTurn: ${JSON.stringify(result, null, 2)}\n\nEvents: ${JSON.stringify(events, null, 2)}`);
    }
    dialogCompleted = true;
    const stdout = await streamText(readableStream(dialog.stdout));
    const stderr = await streamText(readableStream(dialog.stderr));
    if (dialogResult.exitCode !== 0) throw new Error(stderr || `osascript exited with code ${dialogResult.exitCode}`);
    if (!stdout.includes(value)) throw new Error(`The native dialog closed but did not return the typed value. Output: ${stdout}`);
    if (!result.ok) throw new Error(`The model turn failed even though the dialog completed: ${result.reply}`);

    const toolCalls = events
      .filter((event) => event.kind === "tool_call" && isJsonObject(event.data))
      .map((event) => jsonString((event.data as JsonObject)["name"]))
      .filter((name) => name.length > 0);
    const denied = events.filter((event) => event.kind === "approval" && isJsonObject(event.data) && (event.data as JsonObject)["decision"] === "deny");
    if (denied.length > 0) throw new Error(`A tool call was denied by the dogfood allowlist: ${JSON.stringify(denied, null, 2)}`);
    if (!usedFollowThroughWait(events)) {
      throw new Error(`The model completed without using a follow-through desktop wait.\n\nEvents: ${JSON.stringify(events, null, 2)}`);
    }

    console.log(JSON.stringify({
      ok: true,
      provider: {
        kind: config.provider.kind,
        model: config.provider.model,
      },
      sessionId,
      title,
      value,
      toolCalls,
      followThroughWait: true,
      stageFrames: events.filter((event) => event.kind === "stage").length,
      turnSteps: result.steps,
      reply: result.reply,
      dialogOutput: stdout,
    }, null, 2));
  } finally {
    if (!dialogCompleted && dialog !== undefined) dialog.kill();
    await rm(sessionDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
