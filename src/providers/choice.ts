import { readFileSync } from "node:fs";
import { chmod, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

/**
 * The user's EXPLICIT provider choice, persisted at `AGENT_HOME/provider.json` (owner-only). When
 * present it beats the subscription-first default in `resolveProvider`, so picking an API key in
 * Settings sticks across restarts; `kind: "plan"` records an explicit revert to the sign-in path.
 * The file holds the API key, so it is written 0600 like the daemon token and MCP config.
 */
const providerChoiceSchema = z.union([
  z.object({ kind: z.literal("plan") }).strict(),
  z
    .object({
      kind: z.enum(["openai-compatible", "gemini", "nvidia"]),
      apiKey: z.string().min(1),
      model: z.string().min(1),
      baseUrl: z.string().min(1).optional(),
    })
    .strict(),
  // Local servers (LM Studio, Ollama) are keyless by default; the model was resolved from the
  // server's live listing when the choice was made, so it is always present here.
  z
    .object({
      kind: z.enum(["lmstudio", "ollama"]),
      model: z.string().min(1),
      apiKey: z.string().min(1).optional(),
      baseUrl: z.string().min(1).optional(),
    })
    .strict(),
]);

export type ProviderChoice = z.infer<typeof providerChoiceSchema>;

/** Sync because provider resolution runs at boot. Missing or unreadable reads as no choice - a
 * corrupt file must not stop the daemon; the user just re-picks in Settings. */
export function readProviderChoiceSync(path: string): ProviderChoice | null {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  try {
    return providerChoiceSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function writeProviderChoice(path: string, choice: ProviderChoice): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, JSON.stringify(providerChoiceSchema.parse(choice), null, 2) + "\n", { mode: 0o600 });
  await rename(tmp, path);
  await chmod(path, 0o600).catch(() => undefined); // tighten pre-existing files too
}

export async function clearProviderChoice(path: string): Promise<void> {
  await unlink(path).catch(() => undefined);
}
