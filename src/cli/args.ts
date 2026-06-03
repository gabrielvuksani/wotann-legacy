export interface CliArgs {
  readonly demo: boolean;
  readonly sessionArg?: string;
  readonly message: string;
}

/**
 * Parse already-shell-split CLI argv: the flags `--demo` and `--session <id>`,
 * with everything else joined into the message. The value after `--session` is
 * consumed by the flag, not treated as part of the message.
 */
export function parseArgs(argv: readonly string[]): CliArgs {
  const demo = argv.includes("--demo");
  const sessionFlag = argv.indexOf("--session");
  const sessionValueIdx = sessionFlag >= 0 ? sessionFlag + 1 : -1;
  const sessionArg = sessionValueIdx >= 0 ? argv[sessionValueIdx] : undefined;
  const message = argv
    .filter((a, i) => !a.startsWith("--") && i !== sessionValueIdx)
    .join(" ")
    .trim();
  return sessionArg !== undefined ? { demo, sessionArg, message } : { demo, message };
}
