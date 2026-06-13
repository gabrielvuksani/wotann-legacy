import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "./dispatcher";

/** D21: macOS Settings must keep the same live capability/trust surface iOS has. */
export function checkMacCapabilitiesSurfaceContract(): { readonly name: string; readonly violations: readonly string[] } {
  const violations: string[] = [];
  const appModelPath = "apps/macos/Sources/Wotann/AppModel.swift";
  const appAuthPath = "apps/macos/Sources/Wotann/AppModel+Auth.swift";
  const clientPath = "apps/macos/Sources/Wotann/DaemonClient.swift";
  const modelPath = "apps/macos/Sources/Wotann/CapabilityModels.swift";
  const settingsPath = "apps/macos/Sources/Wotann/SettingsView.swift";
  const capabilityViewPath = "apps/macos/Sources/Wotann/SettingsCapabilities.swift";
  const sources = new Map(
    [appModelPath, appAuthPath, clientPath, modelPath, settingsPath, capabilityViewPath].map((path) => [
      path,
      existsSync(join(PROJECT_ROOT, path)) ? readFileSync(join(PROJECT_ROOT, path), "utf8") : "",
    ]),
  );

  for (const [path, required] of [
    [modelPath, "struct ToolInfo"],
    [modelPath, "available: Bool"],
    [clientPath, 'rpc("tools.list"'],
    [appModelPath, "var tools: [ToolInfo]"],
    [appModelPath, "loadTools()"],
    [appAuthPath, "func loadTools()"],
    [settingsPath, "capabilitiesSection"],
    [capabilityViewPath, "var capabilitiesSection"],
    [capabilityViewPath, "What Wotann can do"],
    [capabilityViewPath, "capabilityGroups"],
    [capabilityViewPath, "struct CapabilityGroupCard"],
    [capabilityViewPath, "struct CapabilityRow"],
  ] as const) {
    if (!sources.get(path)?.includes(required)) violations.push(`${path}: missing ${required}`);
  }

  return { name: "mac-capabilities-surface-contract", violations };
}
