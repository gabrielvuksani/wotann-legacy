export interface CliArgs {
  readonly demo: boolean;
  /** `--repl`: keep one session open and prompt for multiple messages. */
  readonly repl?: boolean;
  /** `--memories`: list what the agent remembers and exit, instead of running a turn. */
  readonly memories?: boolean;
  /** `--activity`: show a record of what the agent did (a session, or the latest) and exit. */
  readonly activity?: boolean;
  readonly sessionArg?: string;
  readonly message: string;
}

/**
 * Parse already-shell-split CLI argv: the flags `--demo`, `--repl`, `--memories`, `--activity`,
 * and `--session <id>`, with everything else joined into the message. The value after
 * `--session` is consumed by the flag, not treated as part of the message. Optional
 * flags are present in the result only when set (so a plain message stays minimal).
 */
export function parseArgs(argv: readonly string[]): CliArgs {
  const demo = argv.includes("--demo");
  const repl = argv.includes("--repl");
  const memories = argv.includes("--memories");
  const activity = argv.includes("--activity");
  const sessionFlag = argv.indexOf("--session");
  const sessionValueIdx = sessionFlag >= 0 ? sessionFlag + 1 : -1;
  const sessionArg = sessionValueIdx >= 0 ? argv[sessionValueIdx] : undefined;
  const message = argv
    .filter((a, i) => !a.startsWith("--") && i !== sessionValueIdx)
    .join(" ")
    .trim();
  return {
    demo,
    message,
    ...(repl ? { repl: true } : {}),
    ...(memories ? { memories: true } : {}),
    ...(activity ? { activity: true } : {}),
    ...(sessionArg !== undefined ? { sessionArg } : {}),
  };
}
