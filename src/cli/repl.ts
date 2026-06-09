import { createInterface } from "node:readline/promises";

export interface ReplOptions {
  readonly banner: string;
  readonly prompt: string;
  run(message: string): Promise<void>;
}

function isExitCommand(line: string): boolean {
  const normalized = line.trim().toLowerCase();
  return normalized === ".exit" || normalized === ".quit" || normalized === "exit" || normalized === "quit";
}

async function readLine(prompt: string): Promise<string | null> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(prompt);
  } catch {
    return null;
  } finally {
    rl.close();
  }
}

/**
 * A minimal terminal REPL: one durable session id, one message per prompt, and no readline instance
 * alive while a turn is running. Keeping readline closed during turns lets the existing per-turn
 * two-press Ctrl-C kill switch own SIGINT cleanly.
 */
export async function runRepl(options: ReplOptions): Promise<void> {
  console.log(options.banner);
  console.log("Type .exit to quit. During a turn, press Ctrl-C once to stop gracefully and again to force-quit.\n");
  for (;;) {
    const line = await readLine(options.prompt);
    if (line === null) {
      process.stdout.write("\n");
      return;
    }
    const message = line.trim();
    if (message.length === 0) continue;
    if (isExitCommand(message)) return;
    await options.run(message);
    process.stdout.write("\n");
  }
}
