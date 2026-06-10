/**
 * Run an AppleScript through /usr/bin/osascript and return its result as a value (never throws).
 *
 * Security: every piece of user/model data is passed as a PROCESS ARGUMENT (osascript exposes them to
 * the script as `argv`), and the script text itself is fixed and piped over stdin. Nothing the model
 * supplies is ever spliced into the script source, so AppleScript injection is structurally impossible
 * - the parameterized-query equivalent. A verb's script reads its inputs with `item N of argv`.
 *
 * Every call is time-bounded: a stuck app (a modal dialog, a spinning sync) would otherwise hang the
 * turn forever, so we kill the process past the timeout and report it honestly.
 */
export interface OsascriptResult {
  readonly ok: boolean;
  /** Trimmed stdout - what the script returned. */
  readonly output: string;
  /** Present only on failure: the script's error, a non-zero exit, or a timeout. */
  readonly error?: string;
}

const DEFAULT_TIMEOUT_MS = 20_000;

export async function runOsascript(
  script: string,
  args: readonly string[],
  opts?: { readonly timeoutMs?: number },
): Promise<OsascriptResult> {
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  try {
    // "-" makes osascript read the (fixed) script from stdin; the remaining args become `argv`.
    const proc = Bun.spawn(["/usr/bin/osascript", "-", ...args], {
      stdin: new TextEncoder().encode(script),
      stdout: "pipe",
      stderr: "pipe",
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, timeoutMs);

    const code = await proc.exited;
    clearTimeout(timer);
    if (timedOut) {
      // The process is killed; release its pipes rather than leaving them for GC (a long-lived daemon
      // should not accumulate even short-lived stream handles - see the #76 runtime-leak watch).
      void proc.stdout.cancel?.();
      void proc.stderr.cancel?.();
      // The app may have finished the action before the kill landed, so the message must not read
      // as a clean failure - there is no dedup, and a blind retry could double the side effect.
      return {
        ok: false,
        output: "",
        error: `timed out after ${timeoutMs}ms - the app may have completed the action anyway, so check before retrying`,
      };
    }

    const output = (await new Response(proc.stdout).text()).trim();
    if (code !== 0) {
      const stderr = (await new Response(proc.stderr).text()).trim();
      return { ok: false, output, error: stderr || `exit code ${code}` };
    }
    void proc.stderr.cancel?.(); // release the unread pipe on success too (#76 leak watch)
    return { ok: true, output };
  } catch (err) {
    return { ok: false, output: "", error: err instanceof Error ? err.message : String(err) };
  }
}
