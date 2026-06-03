/**
 * Drive the Codex CLI's `codex login` (its maintained ChatGPT browser-OAuth flow)
 * so the user signs in with their own credentials and a token lands in
 * ~/.codex/auth.json. We delegate the fragile OAuth/PKCE dance to Codex rather
 * than reverse-engineering it.
 *
 * Onboarding TODO: when the CLI is missing, a future guided installer should
 * offer to download it (see INSTALL_HINT). For now we surface clear instructions.
 */

export interface CodexLoginDeps {
  /** Locate a binary on PATH (defaults to Bun.which). Injectable for tests. */
  readonly locate?: (cmd: string) => string | null;
  /** Spawn a process and expose its exit code (defaults to Bun.spawn, inherited stdio). */
  readonly spawn?: (argv: string[]) => { exited: Promise<number> };
}

const INSTALL_HINT =
  "The Codex CLI isn't installed. Install it (e.g. `brew install codex` or `npm i -g @openai/codex`), " +
  "then sign in with your ChatGPT account. (A guided install will be part of onboarding.)";

function defaultLocate(cmd: string): string | null {
  return Bun.which(cmd);
}

function defaultSpawn(argv: string[]): { exited: Promise<number> } {
  const proc = Bun.spawn(argv, { stdio: ["inherit", "inherit", "inherit"] });
  return { exited: proc.exited };
}

/** True if the `codex` binary is available on PATH. */
export function isCodexCliAvailable(deps: CodexLoginDeps = {}): boolean {
  return (deps.locate ?? defaultLocate)("codex") !== null;
}

/** Extract a semver from `codex --version` output (e.g. "codex-cli 0.131.0" -> "0.131.0"). */
export function parseCodexVersion(versionOutput: string): string | null {
  const match = versionOutput.match(/(\d+\.\d+\.\d+)/);
  return match ? (match[1] ?? null) : null;
}

let cachedVersion: string | undefined;

/**
 * The installed Codex CLI version (memoized), so requests report what the user
 * actually runs rather than a hardcoded value that would drift on upgrades.
 * Falls back to "0.0.0" only if the CLI can't be probed (in which case the
 * subscription isn't usable anyway).
 */
export function codexClientVersion(): string {
  if (cachedVersion !== undefined) return cachedVersion;
  let version: string | null = null;
  const codex = Bun.which("codex");
  if (codex !== null) {
    try {
      const res = Bun.spawnSync([codex, "--version"]);
      version = parseCodexVersion(`${res.stdout?.toString() ?? ""}${res.stderr?.toString() ?? ""}`);
    } catch {
      version = null;
    }
  }
  cachedVersion = version ?? "0.0.0";
  return cachedVersion;
}

/**
 * Run `codex login` interactively (inherited stdio, so the browser opens and the
 * user signs in). Returns true on success. Throws a helpful message if the CLI is
 * absent. `deviceAuth` uses the headless code flow for environments with no browser.
 */
export async function runCodexLogin(
  opts: { deviceAuth?: boolean } = {},
  deps: CodexLoginDeps = {},
): Promise<boolean> {
  const locate = deps.locate ?? defaultLocate;
  const spawn = deps.spawn ?? defaultSpawn;
  const codex = locate("codex");
  if (codex === null) {
    throw new Error(INSTALL_HINT);
  }
  const argv = opts.deviceAuth ? [codex, "login", "--device-auth"] : [codex, "login"];
  const code = await spawn(argv).exited;
  return code === 0;
}

/**
 * Install the Codex CLI (the CALLER must obtain the user's consent first).
 * Prefers Homebrew, then npm. Returns true on success. Onboarding will wrap this
 * in a friendlier guided flow.
 */
export async function installCodexCli(deps: CodexLoginDeps = {}): Promise<boolean> {
  const locate = deps.locate ?? defaultLocate;
  const spawn = deps.spawn ?? defaultSpawn;
  const brew = locate("brew");
  if (brew !== null) {
    return (await spawn([brew, "install", "codex"]).exited) === 0;
  }
  const npm = locate("npm");
  if (npm !== null) {
    return (await spawn([npm, "install", "-g", "@openai/codex"]).exited) === 0;
  }
  throw new Error(
    "Couldn't find `brew` or `npm` to install the Codex CLI. Install it manually: https://github.com/openai/codex",
  );
}
