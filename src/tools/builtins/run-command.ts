import { z } from "zod";
import { defineTool } from "../define";

/**
 * Run a shell command on the user's computer - the agent's general way to actually operate the machine
 * when no dedicated tool fits (zip, convert, git, search, install, ...). It is the most powerful verb,
 * so it leans entirely on the consent gate: it is `caution` AND always asks (see access/level), and the
 * model must supply a plain-language `purpose` shown to the user with the exact command underneath, so a
 * non-technical person sees "what" before "how". It runs in the turn's working folder. There is no
 * structural egress containment here the way the browser has one (a shell can reach the network); the
 * per-call user approval is the boundary - the deeper plan-then-execute / quarantine work is #70/#71.
 */

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_OUTPUT = 20_000;
// A hard byte ceiling on what we read from a pipe, well above DEFAULT_MAX_OUTPUT and the OS pipe buffer,
// so a chatty command can neither exhaust memory nor (because we drain concurrently) deadlock the turn.
const MAX_READ_BYTES = 1_000_000;

/** Read a stream up to a byte ceiling, then cancel the rest. Draining concurrently with awaiting the
 * process exit is what prevents a command that fills the pipe buffer from blocking forever on write. */
async function readCapped(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.length > 0) {
        chunks.push(value);
        total += value.length;
        if (total >= maxBytes) {
          void reader.cancel();
          break;
        }
      }
    }
  } catch {
    /* the stream closed or errored - return what we have */
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(buffer);
}

/** The platform shell that runs an arbitrary command string. Pure, so it is unit-testable. */
export function shellArgv(command: string): string[] {
  return process.platform === "win32" ? ["cmd", "/c", command] : ["sh", "-c", command];
}

/** Combine stdout and (labelled) stderr into the text fed back to the model, capped so a chatty
 * command cannot flood the context. Pure. */
export function clipOutput(stdout: string, stderr: string, max: number): string {
  const parts: string[] = [];
  if (stdout.trim().length > 0) parts.push(stdout.trimEnd());
  if (stderr.trim().length > 0) parts.push(`[stderr]\n${stderr.trimEnd()}`);
  const joined = parts.join("\n");
  if (joined.length === 0) return "(the command produced no output)";
  if (joined.length > max) return `${joined.slice(0, max)}\n[... output truncated at ${max} characters]`;
  return joined;
}

export interface ShellResult {
  readonly ok: boolean;
  readonly output: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
}

/** Spawn a command in `cwd`, capture its output, and bound it with a kill-on-timeout - the imperative
 * shell around a command. Never throws; a failure (non-zero exit, timeout, spawn error) is a value. */
export async function runShell(
  command: string,
  cwd: string,
  opts?: { readonly timeoutMs?: number; readonly maxOutput?: number },
): Promise<ShellResult> {
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutput = opts?.maxOutput ?? DEFAULT_MAX_OUTPUT;
  try {
    const proc = Bun.spawn(shellArgv(command), { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    // Drain both pipes CONCURRENTLY with waiting for exit - a command that fills the OS pipe buffer
    // would otherwise block on write, never exit, and only die at the timeout. Bounded so it cannot OOM.
    const stdoutP = readCapped(proc.stdout, MAX_READ_BYTES);
    const stderrP = readCapped(proc.stderr, MAX_READ_BYTES);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill("SIGKILL"); // uncatchable - a command that traps SIGTERM (or a tight loop) still stops
    }, timeoutMs);
    const code = await proc.exited;
    clearTimeout(timer);
    const stdout = await stdoutP;
    const stderr = await stderrP;
    if (timedOut) {
      return { ok: false, output: `The command was still running after ${Math.round(timeoutMs / 1000)}s and was stopped.`, exitCode: code, timedOut: true };
    }
    return { ok: code === 0, output: clipOutput(stdout, stderr, maxOutput), exitCode: code, timedOut: false };
  } catch (err) {
    return { ok: false, output: `Could not run the command: ${err instanceof Error ? err.message : String(err)}`, exitCode: null, timedOut: false };
  }
}

export const runCommand = defineTool({
  name: "run_command",
  description:
    "Run a shell command on the user's computer when no dedicated tool fits (zip, convert, git, search, " +
    "count, install, and so on). Give `command` (the exact shell command) AND `purpose` (one plain " +
    "sentence of what you are doing and why, e.g. 'Zip your Pictures folder into photos.zip'). It always " +
    "asks the user to confirm and they see your purpose first, so make the purpose clear and honest. It " +
    "starts in the working folder, but a shell command is not folder-confined - it can read or change " +
    "files anywhere and reach the network - so be precise. Prefer a dedicated tool when one exists.",
  risk: "caution",
  schema: z.object({
    command: z.string().min(1).max(8000),
    purpose: z.string().min(1).max(2000),
  }),
  async run(args, ctx) {
    const result = await runShell(args.command, ctx.root);
    return { ok: result.ok, content: result.output, data: { exitCode: result.exitCode, timedOut: result.timedOut } };
  },
});
