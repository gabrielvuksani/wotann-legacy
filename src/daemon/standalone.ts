// The compiled standalone-binary entry. `bun build src/daemon/standalone.ts --compile` turns this into
// a self-contained executable (the Bun runtime plus all modules) that a shipped macOS app bundles and
// runs - no bun on the machine, no codebase on disk. Unlike main.ts it runs the daemon unconditionally
// rather than gating on import.meta.main, which a compiled entry does not set (so a gated binary would
// start nothing and exit immediately).
import { runDaemon } from "./run";

await runDaemon();
