import { existsSync } from "node:fs";

/**
 * Drive the Codex CLI's maintained sign-in flows so the user signs in with their own
 * ChatGPT plan and credentials land in Codex's shared auth storage. Browser login is
 * the default. Trusted automation can also use the documented `CODEX_ACCESS_TOKEN`
 * + `codex login --with-access-token` path without putting the secret in argv.
 */

export interface CodexLoginDeps {
  /** Locate a binary on PATH (defaults to Bun.which). Injectable for tests. */
  readonly locate?: (cmd: string) => string | null;
  /** Spawn a process and expose its exit code (defaults to Bun.spawn, inherited stdio). */
  readonly spawn?: (argv: string[], opts?: CodexLoginSpawnOptions) => { exited: Promise<number> };
}

export interface CodexLoginSpawnOptions {
  readonly env?: Record<string, string>;
}

const INSTALL_HINT =
  "The Codex CLI isn't installed. Install it with `curl -fsSL https://chatgpt.com/codex/install.sh | sh`, " +
  "then sign in with your ChatGPT account.";

function defaultLocate(cmd: string): string | null {
  return Bun.which(cmd);
}

function mergedEnv(extra?: Record<string, string>): Record<string, string> | undefined {
  if (extra === undefined) return undefined;
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...extra };
}

function defaultSpawn(argv: string[], opts: CodexLoginSpawnOptions = {}): { exited: Promise<number> } {
  const proc = Bun.spawn(argv, { stdio: ["inherit", "inherit", "inherit"], env: mergedEnv(opts.env) });
  return { exited: proc.exited };
}

function systemBinary(cmd: string, fallbackPath: string, deps: CodexLoginDeps): string | null {
  const located = (deps.locate ?? defaultLocate)(cmd);
  if (located !== null) return located;
  // In production app launches, PATH can be sparse. Tests with an injected locator should stay hermetic.
  if (deps.locate !== undefined) return null;
  return existsSync(fallbackPath) ? fallbackPath : null;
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
 * `accessTokenFromEnv` consumes the official `CODEX_ACCESS_TOKEN` environment variable through
 * stdin and persists the resulting Codex agent identity, without putting the token in argv.
 */
export async function runCodexLogin(
  opts: { deviceAuth?: boolean; accessTokenFromEnv?: boolean } = {},
  deps: CodexLoginDeps = {},
): Promise<boolean> {
  const locate = deps.locate ?? defaultLocate;
  const spawn = deps.spawn ?? defaultSpawn;
  const codex = locate("codex");
  if (codex === null) {
    throw new Error(INSTALL_HINT);
  }
  let code: number;
  if (opts.accessTokenFromEnv === true) {
    const accessToken = process.env["CODEX_ACCESS_TOKEN"];
    if (!accessToken) {
      throw new Error("CODEX_ACCESS_TOKEN is not set, so access-token sign-in cannot start.");
    }
    const sh = systemBinary("sh", "/bin/sh", deps);
    if (sh === null) throw new Error("Couldn't find `sh` to run Codex access-token sign-in.");
    const argv = [sh, "-c", `printf '%s' "$CODEX_ACCESS_TOKEN" | "$CODEX_BIN" login --with-access-token`];
    code = await spawn(argv, { env: { CODEX_ACCESS_TOKEN: accessToken, CODEX_BIN: codex } }).exited;
  } else {
    const argv = opts.deviceAuth ? [codex, "login", "--device-auth"] : [codex, "login"];
    code = await spawn(argv).exited;
  }
  return code === 0;
}

/**
 * Install the Codex CLI (the CALLER must obtain the user's consent first).
 * Prefers the official standalone installer, then falls back to package managers.
 */
export async function installCodexCli(deps: CodexLoginDeps = {}): Promise<boolean> {
  const locate = deps.locate ?? defaultLocate;
  const spawn = deps.spawn ?? defaultSpawn;
  const curl = systemBinary("curl", "/usr/bin/curl", deps);
  const sh = systemBinary("sh", "/bin/sh", deps);
  if (curl !== null && sh !== null) {
    const command = `"$CURL_BIN" -fsSL https://chatgpt.com/codex/install.sh | "$SH_BIN"`;
    return (await spawn([sh, "-c", command], { env: { CODEX_NON_INTERACTIVE: "1", CURL_BIN: curl, SH_BIN: sh } }).exited) === 0;
  }
  const brew = locate("brew");
  if (brew !== null) {
    return (await spawn([brew, "install", "codex"]).exited) === 0;
  }
  const npm = locate("npm");
  if (npm !== null) {
    return (await spawn([npm, "install", "-g", "@openai/codex"]).exited) === 0;
  }
  throw new Error(
    "Couldn't find `curl`, `brew`, or `npm` to install the Codex CLI. Install it manually: https://developers.openai.com/codex/cli",
  );
}
