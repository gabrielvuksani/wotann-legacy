import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadConfig } from "../../src/config/config";
import type { Risk, ToolCall } from "../../src/core/types";
import { buildServices } from "../../src/index";
import { runTurn } from "../../src/runtime/driver";
import { appendEvent } from "../../src/sessions/store";
import type { Json } from "../../src/shared/json";
import { createRegistry } from "../../src/tools/registry";

const APP_HOME = "/Users/gabrielvuksani/Library/Application Support/Wotann";
const FORM_URL = "https://httpbin.org/forms/post";
const FINAL_URL_PART = "httpbin.org/post";
const ALLOWED_TOOLS = new Set([
  "browse_read",
  "browse_extract",
  "browse_fill_form",
  "browse_click",
  "browse_select",
  "browse_press",
  "browse_wait_for",
  "browse_get_text",
  "browse_execute",
]);
const SAFE_FIELD_VALUES = new Set(["Wotann Dogfood", "5550100", "wotann@example.test"]);
const SAFE_CLICK_NAMES = new Set(["Large", "Extra Cheese", "Submit order"]);

type JsonObject = { readonly [key: string]: Json };

function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function jsonString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function clean(value: unknown): string {
  return jsonString(value).trim();
}

function jsonArray(value: unknown): readonly Json[] {
  return Array.isArray(value) ? value as readonly Json[] : [];
}

function actionSteps(args: JsonObject): readonly Json[] {
  return jsonArray(args["steps"]);
}

function fieldValueIsAllowed(value: unknown, ticket: string): boolean {
  return typeof value === "string" && (SAFE_FIELD_VALUES.has(value) || value.includes(ticket));
}

function fieldIsAllowed(field: unknown, ticket: string): boolean {
  if (!isJsonObject(field)) return false;
  if (field["sensitive"] === true) return false;
  return fieldValueIsAllowed(field["text"], ticket);
}

function executeStepIsAllowed(step: Json, ticket: string): boolean {
  if (!isJsonObject(step)) return false;
  switch (step["action"]) {
    case "extract":
      return ["forms", "fields", "buttons", "headings"].includes(jsonString(step["kind"]));
    case "fill_form":
      return jsonArray(step["fields"]).every((field) => fieldIsAllowed(field, ticket));
    case "type":
      return step["sensitive"] !== true && fieldValueIsAllowed(step["text"], ticket);
    case "click":
      return SAFE_CLICK_NAMES.has(clean(step["name"]));
    case "select":
      return jsonString(step["option"]).length > 0;
    case "press":
      return ["Enter", "Return"].includes(jsonString(step["key"]));
    case "wait_for":
      return jsonString(step["urlIncludes"]).includes(FINAL_URL_PART) || jsonString(step["text"]).includes(ticket);
    case "assert": {
      const expect = isJsonObject(step["expect"]) ? step["expect"] : {};
      return jsonString(expect["text"]).includes(ticket) || jsonString(expect["urlIncludes"]).includes(FINAL_URL_PART);
    }
    default:
      return false;
  }
}

function callIsAllowed(call: ToolCall, ticket: string): boolean {
  if (!ALLOWED_TOOLS.has(call.name)) return false;
  const args = isJsonObject(call.arguments) ? call.arguments : {};
  switch (call.name) {
    case "browse_read":
      return args["url"] === FORM_URL;
    case "browse_extract":
    case "browse_get_text":
    case "browse_wait_for":
      return true;
    case "browse_fill_form":
      return jsonArray(args["fields"]).every((field) => fieldIsAllowed(field, ticket));
    case "browse_click":
      return SAFE_CLICK_NAMES.has(clean(args["name"]));
    case "browse_select":
      return true;
    case "browse_press":
      return ["Enter", "Return"].includes(jsonString(args["key"]));
    case "browse_execute": {
      const expect = isJsonObject(args["expect"]) ? args["expect"] : {};
      return jsonString(args["intent"]).toLowerCase().includes("form")
        && jsonString(expect["text"]).includes(ticket)
        && jsonString(expect["urlIncludes"]).includes(FINAL_URL_PART)
        && actionSteps(args).every((step) => executeStepIsAllowed(step, ticket));
    }
    default:
      return false;
  }
}

function eventSummary(kind: string, data: Json): Json {
  if (!isJsonObject(data)) return data;
  if (kind === "model_response") {
    return {
      contentChars: jsonString(data["content"]).length,
      toolCalls: jsonArray(data["toolCalls"]).map((entry) => {
        if (!isJsonObject(entry)) return entry;
        return { name: entry["name"] ?? null, arguments: entry["arguments"] ?? null };
      }),
    };
  }
  if (kind === "tool_result") {
    const resultData = isJsonObject(data["data"]) ? data["data"] : {};
    return {
      name: data["name"] ?? null,
      ok: data["ok"] ?? null,
      content: jsonString(data["content"]).slice(0, 600),
      data: {
        verified: resultData["verified"] ?? null,
        url: resultData["url"] ?? null,
        completedActions: resultData["completedActions"] ?? null,
        checks: resultData["checks"] ?? null,
      },
    };
  }
  if (kind === "stage") {
    return { kind: data["kind"] ?? null, title: data["title"] ?? null, detail: data["detail"] ?? null };
  }
  return data;
}

function verifiedBrowserExecute(events: readonly { readonly kind: string; readonly data: Json }[]): JsonObject | null {
  for (const event of events) {
    if (event.kind !== "tool_result" || !isJsonObject(event.data)) continue;
    if (event.data["ok"] !== true) continue;
    const data = isJsonObject(event.data["data"]) ? event.data["data"] : {};
    if (data["verified"] === true) return data;
  }
  return null;
}

async function main(): Promise<void> {
  const runId = `${Date.now()}`;
  const ticket = `wotann-model-admin-${runId}`;
  const sessionDir = await mkdtemp(join(tmpdir(), "wotann-model-browser-admin-sessions-"));
  const browserProfile = await mkdtemp(join(tmpdir(), "wotann-model-browser-admin-profile-"));
  const sessionId = `browser_model_admin_${runId}`;
  const events: Array<{ readonly kind: string; readonly data: Json }> = [];
  let services: ReturnType<typeof buildServices> | undefined;

  try {
    const config = {
      ...loadConfig(
        {
          ...process.env,
          AGENT_HOME: APP_HOME,
          AGENT_BROWSER: "on",
          AGENT_BROWSER_HEADLESS: process.env["WOTANN_DOGFOOD_HEADLESS"] === "1" ? "1" : undefined,
          AGENT_BROWSER_ALLOWLIST: "httpbin.org",
          AGENT_MEMORY: "off",
          AGENT_SHELL: "off",
          AGENT_VERIFY: "off",
          AGENT_MAX_MODEL_CALLS: "7",
        },
        process.cwd(),
      ),
      sessionsDir: sessionDir,
      browserProfileDir: browserProfile,
      browserAllowlist: ["httpbin.org"],
      memoryEnabled: false,
      shellEnabled: false,
      verifyEnabled: false,
      maxModelCalls: 7,
    };

    if (config.provider?.kind !== "nvidia") {
      throw new Error(`Expected configured provider kind nvidia, got ${config.provider?.kind ?? "none"}.`);
    }

    services = buildServices({
      config,
      approve: (call: ToolCall, _risk: Risk) => callIsAllowed(call, ticket),
    });
    const restrictedServices = {
      ...services,
      registry: createRegistry(services.registry.list().filter((tool) => ALLOWED_TOOLS.has(tool.name))),
      onEvent: (kind: string, data: Json) => events.push({ kind, data: eventSummary(kind, data) }),
      client: { surface: "cli" as const, deviceName: "Codex browser admin dogfood" },
    };

    await appendEvent(config.sessionsDir, sessionId, { kind: "access_set", data: { level: "ask" } });

    const result = await runTurn(
      restrictedServices,
      sessionId,
      [
        "Controlled browser admin dogfood using only Wotann browser tools.",
        `Open ${FORM_URL}. Submit the safe public demo order form and verify the echoed receipt.`,
        `Use the delivery instructions field to include exactly this receipt id: ${ticket}`,
        "Use browse_read first. Then use browse_execute for the grouped form submission if possible.",
        "Allowed values only: customer Wotann Dogfood, phone 5550100, email wotann@example.test, size Large, topping Extra Cheese.",
        `The final verification must require visible text ${ticket} and URL containing ${FINAL_URL_PART}.`,
        "Do not use shell, files, desktop, clipboard, or any site except httpbin.org.",
      ].join("\n"),
    );

    const denied = events.filter((event) => event.kind === "approval" && isJsonObject(event.data) && event.data["decision"] === "deny");
    if (denied.length > 0) {
      throw new Error(`A browser action was denied by the dogfood allowlist: ${JSON.stringify(denied, null, 2)}\n\nEvents: ${JSON.stringify(events, null, 2)}`);
    }
    if (!result.ok) throw new Error(`The model browser turn failed: ${result.reply}\n\nEvents: ${JSON.stringify(events, null, 2)}`);

    const executeData = verifiedBrowserExecute(events);
    if (executeData === null) {
      throw new Error(`No verified browse_execute receipt was produced.\n\nTurn: ${JSON.stringify(result, null, 2)}\n\nEvents: ${JSON.stringify(events, null, 2)}`);
    }
    const finalUrl = jsonString(executeData["url"]);
    if (!finalUrl.includes(FINAL_URL_PART)) throw new Error(`Verified browser plan ended on the wrong URL: ${finalUrl}`);

    const toolCalls = events
      .flatMap((event) => event.kind === "tool_call" && isJsonObject(event.data) ? [event.data] : [])
      .map((data) => jsonString(data["name"]))
      .filter((name) => name.length > 0);

    console.log(JSON.stringify({
      ok: true,
      provider: {
        kind: config.provider.kind,
        model: config.provider.model,
      },
      sessionId,
      receiptId: ticket,
      finalUrl,
      completedActions: executeData["completedActions"],
      checks: executeData["checks"],
      toolCalls,
      stageFrames: events.filter((event) => event.kind === "stage").length,
      turnSteps: result.steps,
      reply: result.reply,
    }, null, 2));
  } finally {
    await services?.closeBrowsers?.();
    await rm(sessionDir, { recursive: true, force: true });
    await rm(browserProfile, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
