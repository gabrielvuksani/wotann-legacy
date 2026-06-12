import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// "Stay available": keep the Mac from sleeping so the paired phone can always reach the
// daemon (#172 phase 0 - most "my Mac is off" moments are really "my Mac fell asleep").
//
// The mechanism is a `caffeinate -s -w <daemon pid>` child:
//  - `-s` prevents SYSTEM sleep only while on AC power - the OS ignores it on battery, so
//    this can never drain a MacBook in a bag; lid-closed operation still requires power.
//  - `-w <pid>` ties the assertion to THIS process at the OS level: caffeinate exits the
//    moment the daemon dies, whatever killed it - a crash or kill -9 cannot orphan a wake
//    lock the way killing our own child on shutdown alone would.
// The user's CHOICE persists in a tiny JSON sidecar so a daemon restart restores the mode.

export interface PowerStatus {
  /** Whether this machine can hold the assertion at all (the caffeinate binary exists). */
  readonly available: boolean;
  /** The user's persisted choice. */
  readonly enabled: boolean;
  /** Whether the assertion child is running right now. */
  readonly active: boolean;
}

export interface PowerController {
  status(): PowerStatus;
  setEnabled(enabled: boolean): Promise<PowerStatus>;
  /** Release the child on daemon shutdown WITHOUT changing the persisted choice. */
  stop(): void;
}

const DEFAULT_CAFFEINATE_BIN = "/usr/bin/caffeinate";

interface PersistedPowerState {
  readonly version: 1;
  readonly stayAvailable: boolean;
}

function readPersisted(statePath: string): boolean {
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as { stayAvailable?: unknown };
    return parsed.stayAvailable === true;
  } catch {
    return false; // missing or corrupt: the safe default is off
  }
}

function writePersisted(statePath: string, stayAvailable: boolean): void {
  const state: PersistedPowerState = { version: 1, stayAvailable };
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state) + "\n", "utf8");
}

export function createPowerController(opts: {
  readonly statePath: string;
  /** Injectable binary, for tests; live callers use the system caffeinate. */
  readonly caffeinateBin?: string;
}): PowerController {
  const bin = opts.caffeinateBin ?? process.env["AGENT_CAFFEINATE_BIN"] ?? DEFAULT_CAFFEINATE_BIN;
  let enabled = readPersisted(opts.statePath);
  let child: ReturnType<typeof Bun.spawn> | null = null;

  const available = (): boolean => existsSync(bin);
  const active = (): boolean => child !== null && child.exitCode === null && !child.killed;

  function start(): void {
    if (!available() || active()) return;
    child = Bun.spawn([bin, "-s", "-w", String(process.pid)], {
      stdout: "ignore",
      stderr: "ignore",
    });
    // If the child dies on its own (someone killed it, the binary errored), reflect honestly.
    void child.exited.then(() => {
      child = null;
    });
  }

  function release(): void {
    if (child !== null) {
      child.kill();
      child = null;
    }
  }

  // A restart restores the user's standing choice without anyone re-toggling it.
  if (enabled) start();

  return {
    status(): PowerStatus {
      return { available: available(), enabled, active: active() };
    },
    async setEnabled(next: boolean): Promise<PowerStatus> {
      enabled = next;
      writePersisted(opts.statePath, next);
      if (next) start();
      else release();
      return this.status();
    },
    stop(): void {
      release();
    },
  };
}
