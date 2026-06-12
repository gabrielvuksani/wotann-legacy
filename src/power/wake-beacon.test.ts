import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createWakeBeacon } from "./wake-beacon";
import type { WakeBeacon } from "./wake-beacon";

// The beacon is the wake TOUCH POINT for a sleeping Mac: a LAN TCP port that accepts a
// connection and immediately closes it (no bytes read, no protocol), registered over Bonjour
// so the network's sleep proxy parks it and a paired phone's touch wakes the Mac.

async function waitFor(check: () => boolean, ms = 2_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await Bun.sleep(20);
  }
  return check();
}

describe("power/wake-beacon", () => {
  let dir: string;
  let beacon: WakeBeacon | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-beacon-"));
    beacon = undefined;
  });

  afterEach(async () => {
    beacon?.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function fakeDnssd(): Promise<{ bin: string; argvPath: string }> {
    const bin = join(dir, "dns-sd");
    const argvPath = join(dir, "argv.txt");
    await writeFile(bin, `#!/bin/sh\necho "$@" > ${JSON.stringify(argvPath)}\ntrap 'exit 0' TERM INT\nwhile :; do sleep 1 & wait $!; done\n`);
    await chmod(bin, 0o755);
    return { bin, argvPath };
  }

  test("listens on a real port and closes a touch immediately without reading bytes", async () => {
    const fake = await fakeDnssd();
    beacon = createWakeBeacon({ dnssdBin: fake.bin });
    const port = beacon.port();
    expect(port).toBeGreaterThan(0);

    let closed = false;
    await Bun.connect({
      hostname: "127.0.0.1",
      port: port!,
      socket: {
        data() {},
        close() {
          closed = true;
        },
      },
    });
    expect(await waitFor(() => closed)).toBe(true);
  });

  test("registers _wotann._tcp over Bonjour with the bound port; stop kills the registration", async () => {
    const fake = await fakeDnssd();
    const pidPath = join(dir, "wake-beacon.pid");
    beacon = createWakeBeacon({ dnssdBin: fake.bin, pidPath });
    expect(await waitFor(() => existsSync(fake.argvPath))).toBe(true);
    const argv = (await readFile(fake.argvPath, "utf8")).trim();
    expect(argv).toBe(`-R Wotann _wotann._tcp . ${beacon.port()}`);
    const pid = Number.parseInt((await readFile(pidPath, "utf8")).trim(), 10);
    expect(pid).toBeGreaterThan(0);
    beacon.stop();
    expect(beacon.port()).toBeNull();
    expect(existsSync(pidPath)).toBe(false);
  });

  test("reaps a recorded stale Wotann dns-sd registration before starting a new one", async () => {
    const fake = await fakeDnssd();
    const pidPath = join(dir, "wake-beacon.pid");
    const stale = Bun.spawn([fake.bin, "-R", "Wotann", "_wotann._tcp", ".", "12345"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    await writeFile(pidPath, `${stale.pid}\n`);

    beacon = createWakeBeacon({ dnssdBin: fake.bin, pidPath });

    const staleExited = await Promise.race([
      stale.exited.then(() => true),
      Bun.sleep(2_000).then(() => false),
    ]);
    expect(staleExited).toBe(true);
    const activePid = Number.parseInt((await readFile(pidPath, "utf8")).trim(), 10);
    expect(activePid).not.toBe(stale.pid);
    expect(activePid).toBeGreaterThan(0);
  });

  test("does not kill an unrelated process even if its pid is recorded", async () => {
    const fake = await fakeDnssd();
    const pidPath = join(dir, "wake-beacon.pid");
    const unrelated = Bun.spawn(["/bin/sh", "-c", "trap 'exit 0' TERM INT; while :; do sleep 1 & wait $!; done"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    await writeFile(pidPath, `${unrelated.pid}\n`);

    beacon = createWakeBeacon({ dnssdBin: fake.bin, pidPath });

    await Bun.sleep(100);
    expect(unrelated.exitCode).toBeNull();
    unrelated.kill();
    await unrelated.exited;
  });

  test("a missing dns-sd binary still yields a usable beacon port (LAN touch without a proxy)", async () => {
    beacon = createWakeBeacon({ dnssdBin: join(dir, "missing-dns-sd") });
    expect(beacon.port()).toBeGreaterThan(0);
  });
});
