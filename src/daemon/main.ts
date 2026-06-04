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
  const services = buildServices({ config });
  const daemon = startDaemon({
    services,
    token,
    port: config.port,
    allowedOrigins: config.allowedOrigins,
  });
  console.log(`agent daemon listening on ${daemon.url} (loopback only)`);
  console.log(`token file: ${config.tokenPath}`);
}
