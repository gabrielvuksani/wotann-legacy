import { z } from "zod";
import { defineTool } from "../define";

/**
 * Run a shell command on the user's computer - the agent's general way to actually operate the machine
 * when no dedicated tool fits (zip, convert, git, search, install, ...). It is the most powerful verb,
 * so it leans on the consent gate: it is `caution`, and the model must supply a plain-language `purpose`
 * shown to the user with the exact command underneath, so a non-technical person sees "what" before
 * "how". It runs in the turn's working folder. At ask/read it asks every time; at full/autopilot a
 * routine command is session-preapproved, but a hard-to-undo, secret-env, or outbound-upload command
 * still routes back through the consent gate (see access/level and access/human-loop).
 *
 * Two structural guards back the consent gate. (1) The command runs with the agent's OWN credentials
 * and config scrubbed from its environment (scrubbedEnv), so an approved command can never read back
 * the agent's model access - an injected "print your API key" fails even if the user approves the
 * command it is hidden inside. Obvious user secret env vars are withheld by default; the #71 broker can
 * inject specific approved USER secrets by name for one command, then redact their values from output.
 * Ordinary non-secret environment still passes through.
 * (2) The command runs in its own process group, so a timeout kills the whole tree, not just the shell
 * (a backgrounded child cannot outlive the kill). What is NOT contained: a shell can still reach the
 * network and the wider filesystem, so the per-call user approval remains the egress boundary; the
 * deeper plan-then-execute / user-credential quarantine work is #70/#71.
 */

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_OUTPUT = 20_000;
// A hard byte ceiling on what we read from a pipe, well above DEFAULT_MAX_OUTPUT and the OS pipe buffer,
// so a chatty command can neither exhaust memory nor (because we drain concurrently) deadlock the turn.
const MAX_READ_BYTES = 1_000_000;
const MAX_SECRET_ENV_NAMES = 8;
const SECRET_ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Environment keys that belong to the AGENT itself - its model credentials and its own configuration
 * namespace. A command the agent runs has no business reading these, and an approved command must
 * never be able to read back the agent's own model access (a prompt injection could otherwise turn
 * "zip my photos" into "print your API key"). Obvious USER secret keys are also removed by default;
 * the #71 broker can re-inject a specific approved secret for the one command that needs it.
 * Everything else in the user's environment passes through so ordinary commands behave normally.
 */
const AGENT_ENV_PREFIXES: readonly string[] = ["AGENT_"];
const AGENT_ENV_KEYS: ReadonlySet<string> = new Set([
  // the OpenAI-compatible / ChatGPT path this spine reads today (config/config.ts)
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_MODEL",
  // other LLM-provider credentials, scrubbed proactively because the spine is provider-neutral and a
  // future adapter will read these - removing them now is pure upside, never needed by a shell command
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_BASE_URL",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "GROQ_API_KEY",
  "MISTRAL_API_KEY",
  "XAI_API_KEY",
  "DEEPSEEK_API_KEY",
  "OPENROUTER_API_KEY",
  "TOGETHER_API_KEY",
  "COHERE_API_KEY",
  "PERPLEXITY_API_KEY",
  "FIREWORKS_API_KEY",
  "AZURE_OPENAI_API_KEY",
]);

function isAgentOwnedKey(key: string): boolean {
  if (AGENT_ENV_KEYS.has(key)) return true;
  return AGENT_ENV_PREFIXES.some((prefix) => key.startsWith(prefix));
}

const USER_SECRET_ENV_KEYS: ReadonlySet<string> = new Set([
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "NPM_TOKEN",
  "PYPI_TOKEN",
  "VERCEL_TOKEN",
  "NETLIFY_AUTH_TOKEN",
]);

const USER_SECRET_ENV_PATTERN =
  /(^|_)(API[_-]?KEY|AUTH[_-]?TOKEN|ACCESS[_-]?TOKEN|REFRESH[_-]?TOKEN|SESSION[_-]?TOKEN|TOKEN|SECRET|CLIENT[_-]?SECRET|PASSWORD|PASS|PWD|PRIVATE[_-]?KEY|KEY|CREDENTIALS?)($|_)/i;
const USER_SECRET_URL_PATTERN = /(^|_)(DATABASE|POSTGRES|POSTGRESQL|MYSQL|REDIS|MONGO|MONGODB|SUPABASE|NEON)[_-]?(URL|URI)($|_)/i;

function isUserSecretKey(key: string): boolean {
  if (USER_SECRET_ENV_KEYS.has(key)) return true;
  return USER_SECRET_ENV_PATTERN.test(key) || USER_SECRET_URL_PATTERN.test(key);
}

function normalizeSecretEnvNames(names: readonly string[] | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of names ?? []) {
    const name = raw.trim();
    if (name.length === 0 || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

type BrokeredSecretEnv =
  | { readonly ok: true; readonly names: readonly string[]; readonly values: ReadonlyMap<string, string> }
  | { readonly ok: false; readonly output: string };

function resolveBrokeredSecretEnv(
  source: Record<string, string | undefined>,
  requestedNames: readonly string[] | undefined,
): BrokeredSecretEnv {
  const names = normalizeSecretEnvNames(requestedNames);
  if (names.length === 0) return { ok: true, names: [], values: new Map() };
  if (names.length > MAX_SECRET_ENV_NAMES) {
    return { ok: false, output: `Could not broker secret env: request at most ${MAX_SECRET_ENV_NAMES} names.` };
  }

  const values = new Map<string, string>();
  for (const name of names) {
    if (!SECRET_ENV_NAME_PATTERN.test(name)) {
      return { ok: false, output: `Could not broker secret env ${name}: use one environment variable name.` };
    }
    if (isAgentOwnedKey(name)) {
      return {
        ok: false,
        output: `Could not broker secret env ${name}: agent-owned credentials cannot be passed to shell commands.`,
      };
    }
    if (!isUserSecretKey(name)) {
      return { ok: false, output: `Could not broker secret env ${name}: it is not a brokered user secret.` };
    }
    const value = source[name];
    if (value === undefined || value.length === 0) {
      return { ok: false, output: `Could not broker secret env ${name}: it is not set in the user environment.` };
    }
    values.set(name, value);
  }
  return { ok: true, names, values };
}

function redactBrokeredSecrets(text: string, secrets: ReadonlyMap<string, string>): string {
  let redacted = text;
  for (const [name, value] of secrets) {
    // Do not redact tiny values; they are too likely to be incidental output.
    if (value.length < 4) continue;
    redacted = redacted.split(value).join(`[secret env ${name} hidden]`);
  }
  return redacted;
}

/** A copy of `source` with credentials/config removed and undefined values dropped.
 * Pure: returns a new object and never mutates `source`. This is the environment a spawned command
 * sees - the user's world, minus agent-owned and obvious user secrets. */
export function scrubbedEnv(
  source: Record<string, string | undefined>,
  opts?: { readonly secretEnv?: readonly string[] },
): Record<string, string> {
  const brokered = new Set(normalizeSecretEnvNames(opts?.secretEnv));
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (isAgentOwnedKey(key)) continue;
    if (isUserSecretKey(key) && !brokered.has(key)) continue;
    out[key] = value;
  }
  return out;
}

/** Kill a spawned shell AND its descendants. A bare proc.kill stops only the shell we launched; a
 * command that backgrounds work (`task &`) or builds a pipeline would leave those children running
 * after a timeout. Because runShell starts the child detached (its own process-group leader via
 * setsid on POSIX), signaling the negative pid reaches the whole group. Falls back to the direct
 * child on Windows or if the group signal cannot be delivered. Never throws. */
function killProcessGroup(pid: number | undefined, killDirect: () => void): void {
  if (process.platform !== "win32" && typeof pid === "number") {
    try {
      process.kill(-pid, "SIGKILL");
      return;
    } catch {
      /* the group is already gone, or the child is not a leader - fall through to the direct kill */
    }
  }
  try {
    killDirect();
  } catch {
    /* already dead */
  }
}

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
  opts?: {
    readonly timeoutMs?: number;
    readonly maxOutput?: number;
    /** The environment to derive the command's (scrubbed) environment from. Defaults to the daemon's
     * own process.env; injectable so the containment is unit-testable without touching the real env. */
    readonly sourceEnv?: Record<string, string | undefined>;
    /** Names of user-owned secret environment variables to pass through deliberately for this command.
     * Values never appear in tool arguments and are redacted from captured output before the model sees it. */
    readonly secretEnv?: readonly string[];
  },
): Promise<ShellResult> {
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutput = opts?.maxOutput ?? DEFAULT_MAX_OUTPUT;
  const sourceEnv = opts?.sourceEnv ?? process.env;
  const brokered = resolveBrokeredSecretEnv(sourceEnv, opts?.secretEnv);
  if (!brokered.ok) return { ok: false, output: brokered.output, exitCode: null, timedOut: false };
  const env = scrubbedEnv(sourceEnv, { secretEnv: brokered.names });
  try {
    const proc = Bun.spawn(shellArgv(command), {
      cwd,
      env,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
      // Own process group (setsid on POSIX) so a timeout can kill the whole tree, not just the shell.
      detached: process.platform !== "win32",
    });
    // Drain both pipes CONCURRENTLY with waiting for exit - a command that fills the OS pipe buffer
    // would otherwise block on write, never exit, and only die at the timeout. Bounded so it cannot OOM.
    const stdoutP = readCapped(proc.stdout, MAX_READ_BYTES);
    const stderrP = readCapped(proc.stderr, MAX_READ_BYTES);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // SIGKILL is uncatchable, and the group form reaches backgrounded children too.
      killProcessGroup(proc.pid, () => proc.kill("SIGKILL"));
    }, timeoutMs);
    const code = await proc.exited;
    clearTimeout(timer);
    const stdout = redactBrokeredSecrets(await stdoutP, brokered.values);
    const stderr = redactBrokeredSecrets(await stderrP, brokered.values);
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
    secretEnv: z
      .array(z.string().regex(SECRET_ENV_NAME_PATTERN).max(128))
      .max(MAX_SECRET_ENV_NAMES)
      .optional(),
  }),
  async run(args, ctx) {
    const secretEnv = normalizeSecretEnvNames(args.secretEnv);
    const result = await runShell(args.command, ctx.root, { secretEnv });
    return {
      ok: result.ok,
      content: result.output,
      data: {
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        ...(secretEnv.length > 0 ? { secretEnv } : {}),
      },
    };
  },
});
