import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPowerController } from "./stay-available";
import type { PowerController } from "./stay-available";

// The fake caffeinate records its argv and pid, then sleeps until killed - enough to assert
// the spawn contract (-s on AC only, -w tied to the daemon pid) and the kill-on-disable path.
async function writeFakeCaffeinate(dir: string): Promise<{ bin: string; argvPath: string; pidPath: string }> {
  const bin = join(dir, "caffeinate");
  const argvPath = join(dir, "argv.txt");
  const pidPath = join(dir, "pid.txt");
  await writeFile(bin, `#!/bin/sh
echo "$@" > ${JSON.stringify(argvPath)}
echo $$ > ${JSON.stringify(pidPath)}
sleep 600
`);
  await chmod(bin, 0o755);
  return { bin, argvPath, pidPath };
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(check: () => boolean, ms = 2_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await Bun.sleep(20);
  }
  return check();
}

describe("power/stay-available", () => {
  let dir: string;
  let controller: PowerController | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-power-"));
    controller = undefined;
  });

  afterEach(async () => {
    controller?.stop();
    await rm(dir, { recursive: true, force: true });
  });

  test("reports unavailable when the caffeinate binary is missing", async () => {
    controller = createPowerController({
      statePath: join(dir, "power.json"),
      caffeinateBin: join(dir, "missing-caffeinate"),
    });
    expect(controller.status()).toEqual({ available: false, enabled: false, active: false });
    const result = await controller.setEnabled(true);
    expect(result.active).toBe(false);
  });

  test("enabling spawns caffeinate tied to this process; disabling kills it", async () => {
    const fake = await writeFakeCaffeinate(dir);
    controller = createPowerController({ statePath: join(dir, "power.json"), caffeinateBin: fake.bin });
    expect(controller.status()).toEqual({ available: true, enabled: false, active: false });

    const enabled = await controller.setEnabled(true);
    expect(enabled).toEqual({ available: true, enabled: true, active: true });
    expect(await waitFor(() => existsSync(fake.argvPath))).toBe(true);
    const argv = (await readFile(fake.argvPath, "utf8")).trim();
    // -s: prevent system sleep on AC power only (never burns the battery);
    // -w <pid>: the assertion dies with the daemon, whatever kills it - no orphaned wake lock.
    expect(argv).toBe(`-s -w ${process.pid}`);

    expect(await waitFor(() => existsSync(fake.pidPath))).toBe(true);
    const childPid = Number((await readFile(fake.pidPath, "utf8")).trim());
    expect(processAlive(childPid)).toBe(true);

    const disabled = await controller.setEnabled(false);
    expect(disabled).toEqual({ available: true, enabled: false, active: false });
    expect(await waitFor(() => !processAlive(childPid))).toBe(true);
  });

  test("the enabled flag persists: a new controller on the same state restores the mode", async () => {
    const fake = await writeFakeCaffeinate(dir);
    const statePath = join(dir, "power.json");
    controller = createPowerController({ statePath, caffeinateBin: fake.bin });
    await controller.setEnabled(true);
    controller.stop(); // daemon shutdown: child released, the CHOICE kept

    const reopened = createPowerController({ statePath, caffeinateBin: fake.bin });
    controller = reopened;
    expect(await waitFor(() => reopened.status().active)).toBe(true);
    expect(reopened.status()).toEqual({ available: true, enabled: true, active: true });
  });

  test("stop() releases the child without flipping the persisted choice off", async () => {
    const fake = await writeFakeCaffeinate(dir);
    const statePath = join(dir, "power.json");
    controller = createPowerController({ statePath, caffeinateBin: fake.bin });
    await controller.setEnabled(true);
    expect(await waitFor(() => existsSync(fake.pidPath))).toBe(true);
    const childPid = Number((await readFile(fake.pidPath, "utf8")).trim());
    controller.stop();
    expect(await waitFor(() => !processAlive(childPid))).toBe(true);
    expect(JSON.parse(await readFile(statePath, "utf8"))).toMatchObject({ stayAvailable: true });
  });
});
