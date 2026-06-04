import { loadConfig } from "../config/config";
import { buildServices } from "../index";
import { loadOrCreateToken } from "./token";
import { startDaemon } from "./server";

/** `bun run daemon` - start the loopback RPC daemon against a real model. */
if (import.meta.main) {
  const config = loadConfig(process.env, process.cwd());
  if (config.provider === null) {
    console.error("No model configured. Set OPENAI_API_KEY to run the daemon against a real model.");
    process.exit(1);
  }
  const token = await loadOrCreateToken(config.tokenPath);
  // Per-session browsers: two sessions browsing at once each get their own Chrome, not a shared window.
  const services = buildServices({ config, perSessionBrowser: true });
  const daemon = startDaemon({
    services,
    token,
    port: config.port,
    allowedOrigins: config.allowedOrigins,
  });
  console.log(`agent daemon listening on ${daemon.url} (loopback only)`);
  console.log(`token file: ${config.tokenPath}`);

  // Shut down cleanly so we don't leave Chrome subprocesses behind.
  const shutdown = async (): Promise<void> => {
    daemon.stop();
    await services.closeBrowsers?.();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
