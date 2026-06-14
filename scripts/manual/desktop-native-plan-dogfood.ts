import { setTimeout as sleep } from "node:timers/promises";

import type { Json } from "../../src/shared/json";
import type { StageFrame } from "../../src/stage/frame";
import { requestDesktopPermission } from "../../src/tools/macos/computer-use";
import { desktopListControls } from "../../src/tools/macos/desktop-controls";
import { desktopExecute } from "../../src/tools/macos/desktop-execute";

const APP = "osascript";
const TITLE_PREFIX = "Wotann Native Plan Dogfood";
const FIELD_LABEL = "Dogfood query";
const BUTTON_LABEL = "Submit";

type JsonObject = { readonly [key: string]: Json };

function isJsonObject(value: Json | undefined): value is JsonObject {
  return value !== undefined && value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireObject(value: Json | undefined, label: string): JsonObject {
  if (!isJsonObject(value)) throw new Error(`${label} was not an object.`);
  return value;
}

function jsonArray(value: Json | undefined): readonly Json[] {
  return Array.isArray(value) ? value : [];
}

function jsonString(value: Json | undefined): string {
  return typeof value === "string" ? value : "";
}

function sourceNames(plan: JsonObject): readonly string[] {
  return jsonArray(plan["sourceControls"])
    .map((entry) => (isJsonObject(entry) ? jsonString(entry["name"]) : ""))
    .filter((name) => name.length > 0);
}

function planText(plan: JsonObject): string {
  return [
    jsonString(plan["title"]),
    jsonString(plan["intent"]),
    ...sourceNames(plan),
  ].join(" ");
}

function findDogfoodPlan(data: JsonObject): JsonObject {
  const plans = jsonArray(data["suggestedPlans"])
    .map((entry) => (isJsonObject(entry) ? entry : undefined))
    .filter((entry): entry is JsonObject => entry !== undefined);

  const dogfoodPlan = plans.find((plan) => {
    if (jsonString(plan["tool"]) !== "desktop_execute") return false;
    const text = planText(plan);
    return text.includes(BUTTON_LABEL);
  });

  if (dogfoodPlan === undefined) {
    throw new Error(`No editable-field -> ${BUTTON_LABEL} desktop_execute plan was suggested.\n\n${JSON.stringify(data, null, 2)}`);
  }

  return dogfoodPlan;
}

function fillMissingValue(step: Json, value: string): Json {
  const obj = requireObject(step, "desktop_execute step");
  if (jsonString(obj["action"]) !== "set_value") return step;
  return {
    ...obj,
    value,
  };
}

function stepAction(step: Json): string {
  return isJsonObject(step) ? jsonString(step["action"]) : "";
}

function dialogScript(pageTitle: string): string {
  return `display dialog "${FIELD_LABEL}" default answer "" buttons {"${BUTTON_LABEL}"} default button "${BUTTON_LABEL}" with title "${pageTitle}"`;
}

async function streamText(stream: ReadableStream<Uint8Array> | null): Promise<string> {
  if (stream === null) return "";
  return (await new Response(stream).text()).trim();
}

function readableStream(value: unknown): ReadableStream<Uint8Array> | null {
  return value instanceof ReadableStream ? value : null;
}

async function main(): Promise<void> {
  const permission = await requestDesktopPermission(false);
  if (!permission.available) throw new Error("The computer-use helper is not installed on this Mac yet.");
  if (!permission.trusted) {
    throw new Error("Accessibility is not granted for the computer-use helper. Grant it in System Settings, then rerun this dogfood script.");
  }

  const runId = `${Date.now()}`;
  const pageTitle = `${TITLE_PREFIX} ${runId}`;
  const value = `wotann native plan ${runId.slice(-6)}`;
  const frames: StageFrame[] = [];
  let dialog: ReturnType<typeof Bun.spawn> | undefined;
  let dialogCompleted = false;

  try {
    dialog = Bun.spawn(["/usr/bin/osascript", "-e", dialogScript(pageTitle)], {
      stdout: "pipe",
      stderr: "pipe",
    });
    await sleep(1_000);

    const listResult = await desktopListControls.invoke(
      { app: APP, limit: 40 },
      { root: process.cwd(), onStage: (frame) => frames.push(frame) },
    );
    if (!listResult.ok) throw new Error(listResult.content);

    const data = requireObject(listResult.data, "desktop_list_controls data");
    const plan = findDogfoodPlan(data);
    const args = requireObject(plan["arguments"], "suggested plan arguments");
    const rawSteps = jsonArray(args["steps"]);
    if (rawSteps.length === 0) throw new Error(`Suggested plan had no steps: ${JSON.stringify(plan, null, 2)}`);
    if (!rawSteps.some((step) => stepAction(step) === "wait")) {
      throw new Error(`Suggested plan did not include the follow-through wait step: ${JSON.stringify(plan, null, 2)}`);
    }

    const filledSteps: readonly Json[] = [
      ...rawSteps.map((step) => fillMissingValue(step, value)),
    ];

    const intent = jsonString(args["intent"]) || `Fill ${FIELD_LABEL} and ${BUTTON_LABEL} in ${APP}`;
    const executeResult = await desktopExecute.invoke(
      { intent, steps: filledSteps },
      { root: process.cwd(), onStage: (frame) => frames.push(frame) },
    );
    if (!executeResult.ok) throw new Error(executeResult.content);

    const executeData = requireObject(executeResult.data, "desktop_execute data");
    const completedSteps = jsonArray(executeData["completedSteps"]);
    const completedActions = completedSteps.map(stepAction);
    if (!completedActions.includes("wait")) {
      throw new Error(`desktop_execute completed without a wait receipt: ${JSON.stringify(executeData, null, 2)}`);
    }
    const exitCode = await dialog.exited;
    dialogCompleted = true;
    const stdout = await streamText(readableStream(dialog.stdout));
    const stderr = await streamText(readableStream(dialog.stderr));
    if (exitCode !== 0) throw new Error(stderr || `osascript exited with code ${exitCode}`);
    if (!stdout.includes(value)) throw new Error(`The native dialog closed but did not return the typed value. Output: ${stdout}`);

    console.log(JSON.stringify({
      ok: true,
      app: jsonString(data["app"]) || APP,
      plan: jsonString(plan["title"]),
      missingFilled: value,
      completedSteps: completedSteps.length,
      completedActions,
      stageFrames: frames.length,
      dialogOutput: stdout,
    }, null, 2));
  } finally {
    if (!dialogCompleted && dialog !== undefined) dialog.kill();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
