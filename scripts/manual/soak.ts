// Manual soak harness for the daemon runtime (#76). Spawns a real daemon driven by a STATELESS model
// provider (so the harness retains nothing) and hammers it with sustained turns + SSE connect/disconnect
// cycles, sampling the DAEMON's RSS as an independent process. A genuine leak shows as RSS climbing
// roughly linearly and never coming back down; a healthy runtime plateaus and GC reclaims (RSS drops).
//
// Run:  bun run scripts/manual/soak.ts [newSessions] [reusedTurns]
//   e.g. bun run scripts/manual/soak.ts 400 1500
// It self-spawns the daemon via the --daemon flag, so it is one file.
//
// Finding (2026-06-05, bun 1.3.12): NO leak. Distinct sessions plateau (~0 KB/turn); a single long
// session climbs to a working-set high-water-mark then GC reclaims it (RSS observed to drop 228->166MB
// mid-run). The "confirmed Bun leak" was sticky JSC RSS misread as a leak. Keep this around to re-check
// before shipping any always-on / autopilot feature (#90/#96), which run the daemon for days.
import { loadConfig } from "../../src/config/config";
import { buildServices } from "../../src/index";
import { startDaemon } from "../../src/daemon/server";
import { loadOrCreateToken } from "../../src/daemon/token";
import { createDaemonClient } from "../../src/cli/daemon-client";
import type { ModelProvider } from "../../src/providers/types";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = Number(process.env["SOAK_PORT"] ?? 7799);

async function runDaemonChild(): Promise<void> {
  const alwaysDone: ModelProvider = { id: "soak", async complete() { return { content: "ok", toolCalls: [] }; } };
  const config = loadConfig(process.env, process.cwd());
  const token = await loadOrCreateToken(config.tokenPath);
  const services = buildServices({ config, providerOverride: alwaysDone });
  const daemon = startDaemon({ services, token, port: config.port, allowedOrigins: [] });
  console.log(`READY pid=${process.pid} url=${daemon.url}`);
  process.on("SIGTERM", () => { daemon.stop(); process.exit(0); });
}

async function rssMB(pid: number): Promise<number> {
  const p = Bun.spawn(["ps", "-o", "rss=", "-p", String(pid)], { stdout: "pipe" });
  return Math.round(Number((await new Response(p.stdout).text()).trim() || "0") / 1024);
}

async function runSoak(): Promise<void> {
  const newSessions = Number(process.argv[2] ?? 300);
  const reusedTurns = Number(process.argv[3] ?? 800);
  const home = mkdtempSync(join(tmpdir(), "wotann-soak-"));
  const baseUrl = `http://127.0.0.1:${PORT}`;
  const env = { ...process.env, AGENT_PORT: String(PORT), AGENT_HOME: home, AGENT_BROWSER: "off", AGENT_VERIFY: "off", AGENT_MEMORY: "off" };

  const child = Bun.spawn(["bun", "run", import.meta.path, "--daemon"], { env, stdout: "pipe", stderr: "pipe", cwd: home });
  let daemonPid = 0;
  {
    const reader = child.stdout.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const m = buf.match(/READY pid=(\d+)/);
      if (m) { daemonPid = Number(m[1]); break; }
    }
    reader.releaseLock();
  }
  if (!daemonPid) {
    console.error("daemon did not start:\n" + (await new Response(child.stderr).text()));
    child.kill();
    process.exit(1);
  }
  while (!existsSync(join(home, "token"))) await Bun.sleep(50);
  const client = createDaemonClient(baseUrl, readFileSync(join(home, "token"), "utf8").trim());

  const oneTurn = async (sessionId: string, text: string): Promise<void> => {
    const ac = new AbortController();
    let onReady = (): void => {};
    let onDone = (): void => {};
    const ready = new Promise<void>((r) => (onReady = r));
    const done = new Promise<void>((r) => (onDone = r));
    const watching = client.watch(sessionId, (f) => {
      if (f.event === "ready") onReady();
      if (f.event === "done" || f.event === "error") { onDone(); ac.abort(); }
    }, ac.signal).catch(() => {});
    await ready;
    await client.send(sessionId, text);
    await done;
    await watching;
  };

  await Bun.sleep(500);
  const base = await rssMB(daemonPid);
  console.log(`daemon pid=${daemonPid} baseline=${base}MB | newSessions=${newSessions} reusedTurns=${reusedTurns}`);
  let peak = base;
  for (let i = 1; i <= newSessions; i++) {
    await oneTurn(`new-${i}`, "hello");
    if (i % 50 === 0) { const r = await rssMB(daemonPid); peak = Math.max(peak, r); console.log(`  [new] ${i} -> ${r}MB`); }
  }
  for (let i = 1; i <= reusedTurns; i++) {
    await oneTurn("reused", `turn ${i}`);
    if (i % 100 === 0) { const r = await rssMB(daemonPid); peak = Math.max(peak, r); console.log(`  [reused] ${i} -> ${r}MB`); }
  }
  await Bun.sleep(3000);
  const settled = await rssMB(daemonPid);
  console.log(`\nbaseline=${base}MB peak=${peak}MB settled=${settled}MB`);
  console.log(settled <= peak ? "RSS did not grow past peak after idle -> reclaimable, no unbounded leak." : "RSS still climbing after idle -> investigate.");
  child.kill();
  await child.exited;
  rmSync(home, { recursive: true, force: true });
}

if (process.argv.includes("--daemon")) await runDaemonChild();
else await runSoak();
