import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// The wake touch point for a sleeping Mac (#172 rung 3). A closed MacBook on power sleeps,
// but macOS parks Bonjour-registered listeners with the network's sleep proxy (an Apple TV,
// HomePod, or capable router): a TCP touch on the parked port wakes the Mac in seconds. The
// paired phone, failing its normal connect, resolves `_wotann._tcp` (already declared in its
// NSBonjourServices) and touches this port, then retries the real link once the Mac is up.
//
// Deliberately the smallest possible LAN surface: the beacon ACCEPTS a connection and CLOSES
// it. No byte is ever read, no reply sent, nothing dispatched - waking is the entire protocol.
// Registration rides a `dns-sd -R` child (the system's own tool, the caffeinate pattern);
// without it the port still works for a direct LAN touch, there is just no sleep-proxy parking.

export interface WakeBeacon {
  /** The bound LAN port, or null after stop (or if listening failed). */
  port(): number | null;
  stop(): void;
}

const DEFAULT_DNSSD_BIN = "/usr/bin/dns-sd";

export function createWakeBeacon(opts: {
  readonly dnssdBin?: string;
  /** Pid file for the Bonjour registration child. Lets a daemon restart reap a kill -9 orphan safely. */
  readonly pidPath?: string;
} = {}): WakeBeacon {
  const bin = opts.dnssdBin ?? process.env["AGENT_DNSSD_BIN"] ?? DEFAULT_DNSSD_BIN;
  const pidPath = opts.pidPath;

  let listener: { readonly port: number; stop(closeActive?: boolean): void } | null = null;
  try {
    listener = Bun.listen({
      hostname: "0.0.0.0",
      port: 0, // ephemeral: the Bonjour record carries whatever was bound
      socket: {
        open(socket) {
          socket.end(); // wake achieved by the SYN itself; never read or write
        },
        data() {},
        error() {},
      },
    });
  } catch {
    listener = null; // beacon is best-effort; the daemon must never fail to start over it
  }

  let registration: ReturnType<typeof Bun.spawn> | null = null;
  let registrationPid: number | null = null;
  if (listener !== null && existsSync(bin)) {
    cleanupStaleRegistration(pidPath, bin);
    registration = Bun.spawn([bin, "-R", "Wotann", "_wotann._tcp", ".", String(listener.port)], {
      stdout: "ignore",
      stderr: "ignore",
    });
    const pid = registration.pid;
    registrationPid = pid;
    writeRegistrationPid(pidPath, pid);
    void registration.exited.then(() => {
      removeRegistrationPid(pidPath, pid);
      if (registrationPid === pid) {
        registration = null;
        registrationPid = null;
      }
    });
  }

  return {
    port(): number | null {
      return listener?.port ?? null;
    },
    stop(): void {
      registration?.kill();
      removeRegistrationPid(pidPath, registrationPid);
      registration = null;
      registrationPid = null;
      listener?.stop(true);
      listener = null;
    },
  };
}

function cleanupStaleRegistration(pidPath: string | undefined, bin: string): void {
  const stalePid = readRegistrationPid(pidPath);
  if (stalePid === null) return;
  if (stalePid === process.pid) {
    removeRegistrationPid(pidPath, stalePid);
    return;
  }
  const command = processCommand(stalePid);
  if (command === null) {
    removeRegistrationPid(pidPath, stalePid);
    return;
  }
  if (!looksLikeWotannRegistration(command, bin)) return;
  try {
    process.kill(stalePid, "SIGTERM");
  } catch {
    // Best effort: the listener itself is still useful without Bonjour cleanup.
  }
  removeRegistrationPid(pidPath, stalePid);
}

function readRegistrationPid(pidPath: string | undefined): number | null {
  if (pidPath === undefined) return null;
  try {
    const pid = Number.parseInt(readFileSync(pidPath, "utf8").trim(), 10);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function writeRegistrationPid(pidPath: string | undefined, pid: number | null): void {
  if (pidPath === undefined || pid === null) return;
  mkdirSync(dirname(pidPath), { recursive: true });
  writeFileSync(pidPath, `${pid}\n`, "utf8");
}

function removeRegistrationPid(pidPath: string | undefined, expectedPid: number | null): void {
  if (pidPath === undefined) return;
  const currentPid = readRegistrationPid(pidPath);
  if (expectedPid !== null && currentPid !== expectedPid) return;
  rmSync(pidPath, { force: true });
}

function processCommand(pid: number): string | null {
  const result = Bun.spawnSync(["/bin/ps", "-p", String(pid), "-o", "command="], {
    stdout: "pipe",
    stderr: "ignore",
  });
  if (!result.success) return null;
  const command = result.stdout.toString().trim();
  return command.length > 0 ? command : null;
}

function looksLikeWotannRegistration(command: string, bin: string): boolean {
  return command.includes("_wotann._tcp")
    && command.includes("-R")
    && command.includes("Wotann")
    && command.includes(".")
    && (command.includes(bin) || command.includes("dns-sd"));
}
