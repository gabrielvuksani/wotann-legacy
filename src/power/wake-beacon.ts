import { existsSync } from "node:fs";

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

export function createWakeBeacon(opts: { readonly dnssdBin?: string } = {}): WakeBeacon {
  const bin = opts.dnssdBin ?? process.env["AGENT_DNSSD_BIN"] ?? DEFAULT_DNSSD_BIN;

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
  if (listener !== null && existsSync(bin)) {
    registration = Bun.spawn([bin, "-R", "Wotann", "_wotann._tcp", ".", String(listener.port)], {
      stdout: "ignore",
      stderr: "ignore",
    });
    void registration.exited.then(() => {
      registration = null;
    });
  }

  return {
    port(): number | null {
      return listener?.port ?? null;
    },
    stop(): void {
      registration?.kill();
      registration = null;
      listener?.stop(true);
      listener = null;
    },
  };
}
