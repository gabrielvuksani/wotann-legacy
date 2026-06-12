import { loadConfig, resolveProvider } from "../config/config";
import { buildServices } from "../index";
import { createAuthSession } from "../providers/auth-session";
import { createWakeBeacon } from "../power/wake-beacon";
import { createProviderRouter } from "../providers/router";
import { loadOrCreateToken } from "./token";
import { startDaemon } from "./server";
import { startJournalScheduler } from "../autonomy/scheduler";
import { defaultAppEventProducers } from "../autonomy/app-events";
import { mutateAutonomyState } from "../autonomy/store";
import { createBridgeManager } from "../bridge/manager";

/**
 * Start the loopback RPC daemon against the configured model. Shared by the `bun run daemon` entry
 * (main.ts) and the compiled standalone binary (standalone.ts) that a shipped app bundles - so both
 * run the exact same startup, and the binary does not depend on import.meta.main (which is not set in
 * a compiled entry, so a binary that gated on it would start nothing).
 */
export async function runDaemon(): Promise<void> {
  const config = loadConfig(process.env, process.cwd());
  const token = await loadOrCreateToken(config.tokenPath);
  // A live sign-in session, so the user can sign in from the app with no terminal: `auth.login` runs
  // the browser OAuth and the daemon adopts the result without a restart (auth.status reports it). It
  // starts unconfigured when no plan is present, so the app loads and runs onboarding rather than the
  // daemon refusing to boot; a turn before sign-in still fails honestly with an auth error.
  // Per-session browsers: two sessions browsing at once each get their own Chrome, not a shared window.
  const authSession = createAuthSession({
    initialConfig: config.provider,
    resolve: () => resolveProvider(process.env, config.providerChoicePath),
  });
  // The router resolves ANY configured provider (not just the active one) for per-conversation
  // provider pins and the grouped model menu.
  const providerRouter = createProviderRouter({ choicePath: config.providerChoicePath, env: process.env });
  const services = buildServices({ config, perSessionBrowser: true, authSession, providerRouter });
  const bridge = createBridgeManager({
    ...(config.bridgeBinPath !== undefined ? { binPath: config.bridgeBinPath } : {}),
    baseUrl: `http://127.0.0.1:${config.port}`,
    tokenPath: config.tokenPath,
    keyPath: config.bridgeKeyPath,
    devicesPath: config.bridgeDevicesPath,
    pairingCodePath: config.bridgePairingCodePath,
    nodePath: config.bridgeNodePath,
  });
  if (
    process.env["AGENT_AUTONOMY"] !== undefined ||
    process.env["AGENT_JOURNAL_HOUR"] !== undefined ||
    process.env["AGENT_NIGHT_BUDGET"] !== undefined ||
    process.env["AGENT_AUTOPILOT_DAILY_LIMIT"] !== undefined
  ) {
    await mutateAutonomyState(config.autonomyPath, (state) => ({
      ...state,
      settings: {
        mode: config.autonomyMode,
        hourLocal: config.journalHourLocal,
        nightBudget: config.nightBudget,
        autopilotDailyLimit: config.autopilotDailyLimit,
      },
    }));
  }
  // Compose WITHOUT spreading: services exposes provider/providerInfo as live getters over the
  // auth session, and a spread would freeze them at their boot values (breaking live sign-in
  // adoption and auth.useApiKey). Property descriptors keep the getters intact.
  const daemonServices = Object.defineProperties(
    {},
    {
      ...Object.getOwnPropertyDescriptors(services),
      bridge: { value: bridge, enumerable: true, configurable: true },
    },
  ) as typeof services & { bridge: typeof bridge };
  const daemon = startDaemon({
    services: daemonServices,
    token,
    port: config.port,
    allowedOrigins: config.allowedOrigins,
  });
  void bridge.start().catch((err) => console.error("phone bridge failed to start", err));
  const journalScheduler = startJournalScheduler({
    services: daemonServices,
    statePath: config.autonomyPath,
    appEventProducers: defaultAppEventProducers(),
  });
  // The wake touch point (#172): a tiny accept-and-close LAN port, Bonjour-parked with the
  // network's sleep proxy so the paired phone can wake this Mac from closed-lid sleep.
  const wakeBeacon = createWakeBeacon({ pidPath: config.wakeBeaconPidPath });
  if (wakeBeacon.port() !== null) console.log(`wake beacon on tcp ${wakeBeacon.port()} (_wotann._tcp)`);
  console.log(`agent daemon listening on ${daemon.url} (loopback only)`);
  console.log(`token file: ${config.tokenPath}`);
  console.log("local autonomy scheduler ready (off unless enabled in Settings or env)");
  if (config.provider === null) {
    console.log("Not signed in yet - the daemon is up, but a turn needs a model. Sign in from the app.");
  }

  // Shut down cleanly so we don't leave Chrome subprocesses behind.
  const shutdown = async (): Promise<void> => {
    journalScheduler.stop();
    wakeBeacon.stop();
    bridge.stop();
    daemon.stop();
    services.power?.stop(); // release the wake assertion; caffeinate -w would catch us anyway
    await services.closeBrowsers?.();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
