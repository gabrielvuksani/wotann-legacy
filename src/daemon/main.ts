import { runDaemon } from "./run";

/** `bun run daemon` - start the loopback RPC daemon against a real model. */
if (import.meta.main) {
  await runDaemon();
}
