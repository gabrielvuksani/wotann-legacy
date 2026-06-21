import { test, expect, describe } from "bun:test";
import {
  countLines,
  scanProviderNames,
  extractImportSpecs,
  checkFileSize,
  checkCorePurity,
  checkWired,
  checkDispatcher,
  checkGeneratedStats,
  checkBrowserPageStateContract,
  checkMemoryFtsSafety,
  checkPersonaFallback,
  checkAlwaysPromptPolicy,
  checkRpcMethodWiring,
  checkCiRequiredChecks,
  checkHumanLoopPolicy,
  checkIosLiveActivityContract,
  checkIosShareIntakeContract,
  checkIosCompanionShortcutsContract,
  checkNativeOnboardingPermissionsContract,
  checkIosConversationPerformanceContract,
  checkIosConversationFitContract,
  checkClosedLidAvailabilityContract,
  checkMacCapabilitiesSurfaceContract,
  checkAutopilotBriefingContract,
  allChecks,
} from "./lib/checks";

describe("immune system / pure detection logic", () => {
  test("countLines counts newline-separated lines", () => {
    expect(countLines("a\nb\nc")).toBe(3);
    expect(countLines("")).toBe(1);
  });

  test("scanProviderNames flags whole-word brand names and ignores clean text", () => {
    expect(scanProviderNames("we call the OpenAI endpoint")).toEqual(["openai"]);
    expect(scanProviderNames("anthropic and claude both")).toEqual(["anthropic", "claude"]);
    expect(scanProviderNames("a provider-neutral interface")).toEqual([]);
  });

  test("extractImportSpecs finds import, export-from, and side-effect specifiers", () => {
    const text = [
      'import { a } from "./a";',
      'import type { B } from "../b";',
      'export { c } from "./c";',
      'import "./side-effect";',
      'import { z } from "zod";',
    ].join("\n");
    expect(extractImportSpecs(text).sort()).toEqual(
      ["../b", "./a", "./c", "./side-effect", "zod"].sort(),
    );
  });
});

describe("immune system / checks satisfiable now", () => {
  test("no source file exceeds the line budget", () => {
    expect(checkFileSize().violations).toEqual([]);
  });

  test("core/ names no provider", () => {
    expect(checkCorePurity().violations).toEqual([]);
  });

  test("the committed generated dispatcher is current", () => {
    expect(checkDispatcher().violations).toEqual([]);
  });

  test("the committed generated stats manifest is current", () => {
    expect(checkGeneratedStats().violations).toEqual([]);
  });

  test("browser write actions require a fresh page-state token", () => {
    expect(checkBrowserPageStateContract().violations).toEqual([]);
  });

  test("memory FTS5 search sanitizes arbitrary query syntax", () => {
    expect(checkMemoryFtsSafety().violations).toEqual([]);
  });

  test("persona overrides fail back to defaults", () => {
    expect(checkPersonaFallback().violations).toEqual([]);
  });

  test("egress policy: web and routine opens are free under full, but URL opens, ask/read sites, SSRF, and credentials still gate", () => {
    expect(checkAlwaysPromptPolicy().violations).toEqual([]);
  });

  test("every RPC method file is included in the generated dispatcher", () => {
    expect(checkRpcMethodWiring().violations).toEqual([]);
  });

  test("CI exposes the branch-protection required check contract", () => {
    expect(checkCiRequiredChecks().violations).toEqual([]);
  });

  test("every tool has a human-loop policy class", () => {
    expect(checkHumanLoopPolicy().violations).toEqual([]);
  });

  test("the iOS app embeds the Live Activity extension contract", () => {
    expect(checkIosLiveActivityContract().violations).toEqual([]);
  });

  test("the iOS share extension uses a configurable shared intake group", () => {
    expect(checkIosShareIntakeContract().violations).toEqual([]);
  });

  test("the iOS companion keeps Siri and Shortcuts capture entry points", () => {
    expect(checkIosCompanionShortcutsContract().violations).toEqual([]);
  });

  test("native first-run onboarding asks for the permissions used by normal workflows", () => {
    expect(checkNativeOnboardingPermissionsContract().violations).toEqual([]);
  });

  test("iOS conversation live updates stay off the token-level hot path", () => {
    expect(checkIosConversationPerformanceContract().violations).toEqual([]);
  });

  test("iOS conversation chrome avoids truncating real names", () => {
    expect(checkIosConversationFitContract().violations).toEqual([]);
  });

  test("closed-lid availability explains the display or dummy-plug requirement", () => {
    expect(checkClosedLidAvailabilityContract().violations).toEqual([]);
  });

  test("macOS Settings exposes the live tools.list capability surface", () => {
    expect(checkMacCapabilitiesSurfaceContract().violations).toEqual([]);
  });

  test("autopilot exposes a reviewable native briefing contract", () => {
    expect(checkAutopilotBriefingContract().violations).toEqual([]);
  });

  test("no orphan modules, every module is wired", () => {
    expect(checkWired().violations).toEqual([]);
  });

  test("the whole immune system is green", () => {
    const violations = allChecks().flatMap((c) => c.violations);
    expect(violations).toEqual([]);
  });
});
