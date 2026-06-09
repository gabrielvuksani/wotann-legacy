import { access } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { execFile as execFileCallback } from "node:child_process";

const execFile = promisify(execFileCallback);

type SidecarResult = {
  readonly ok?: boolean;
  readonly trusted?: boolean;
  readonly app?: string;
  readonly width?: number;
  readonly height?: number;
  readonly screenX?: number;
  readonly screenY?: number;
  readonly screenWidth?: number;
  readonly screenHeight?: number;
  readonly imageUrl?: string;
  readonly error?: string;
  readonly needsPermission?: string;
};

const sidecar = process.env["AGENT_CU_BIN"] ?? join(process.cwd(), "apps/macos/.build/debug/wotann-cu");

async function runSidecar(command: Record<string, unknown>): Promise<SidecarResult> {
  const { stdout } = await execFile(sidecar, [JSON.stringify(command)], { maxBuffer: 20 * 1024 * 1024 });
  return JSON.parse(stdout) as SidecarResult;
}

function requireTrusted(result: SidecarResult, permission: string): void {
  if (!result.ok || result.trusted !== true) {
    throw new Error(`${permission} is not granted for ${sidecar}. Open Wotann once or grant the helper in System Settings, then rerun this dogfood script.`);
  }
}

async function main(): Promise<void> {
  await access(sidecar);

  requireTrusted(await runSidecar({ cmd: "ax_status" }), "Accessibility");
  requireTrusted(await runSidecar({ cmd: "screen_status" }), "Screen Recording");

  await execFile("/usr/bin/open", ["-a", "Calculator"]);
  await sleep(1_000);

  const shot = await runSidecar({ cmd: "screenshot", app: "Calculator" });
  if (!shot.ok) {
    throw new Error(shot.error ?? `Calculator screenshot failed${shot.needsPermission ? `: ${shot.needsPermission}` : ""}`);
  }
  if (shot.app !== "Calculator") {
    throw new Error(`Expected Calculator capture, got ${shot.app ?? "unknown app"}.`);
  }
  if (!shot.width || !shot.height || !shot.screenWidth || !shot.screenHeight) {
    throw new Error(`Screenshot dimensions were incomplete: ${JSON.stringify(shot)}`);
  }
  if (!shot.imageUrl?.startsWith("data:image/png;base64,")) {
    throw new Error("Screenshot did not return a PNG data URL.");
  }

  console.log(JSON.stringify({
    ok: true,
    app: shot.app,
    width: shot.width,
    height: shot.height,
    screenX: shot.screenX,
    screenY: shot.screenY,
    screenWidth: shot.screenWidth,
    screenHeight: shot.screenHeight,
    imageUrlPrefix: shot.imageUrl.slice(0, 38),
  }, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
