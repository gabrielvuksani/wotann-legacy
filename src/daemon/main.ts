import { loadConfig } from "../config/config";
import { buildServices } from "../index";
import { loadOrCreateToken } from "./token";
import { startDaemon } from "./server";

/** `bun run daemon` - start the loopback RPC daemon against a real model. */
if (import.meta.main) {
  const config = loadConfig(process.env, process.cwd());
  const token = await loadOrCreateToken(config.tokenPath);
  // Start even when not signed in, so the app can load and run onboarding; a turn then fails
  // honestly with an auth error until the user signs in (auth.status reports readiness).
  // Per-session browsers: two sessions browsing at once each get their own Chrome, not a shared window.
  const services = buildServices({ config, perSessionBrowser: true, allowUnconfigured: true });
  const daemon = startDaemon({
    services,
    token,
    port: config.port,
    allowedOrigins: config.allowedOrigins,
  });
  console.log(`agent daemon listening on ${daemon.url} (loopback only)`);
  console.log(`token file: ${config.tokenPath}`);
  if (config.provider === null) {
    console.log("Not signed in yet - the daemon is up, but a turn needs a model. Sign in (or set OPENAI_API_KEY).");
  }

  // Shut down cleanly so we don't leave Chrome subprocesses behind.
  const shutdown = async (): Promise<void> => {
    daemon.stop();
    await services.closeBrowsers?.();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
