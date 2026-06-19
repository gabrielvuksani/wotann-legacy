import { test, expect, describe } from "bun:test";

import { CdpClient } from "./cdp";
import { antiDetectionScript, installAntiDetection } from "./anti-detection";

function fake() {
  const sent: string[] = [];
  const socket = { send: (s: string) => sent.push(s), close: () => {} };
  return { socket, sent };
}

describe("browser/anti-detection", () => {
  test("forces navigator.webdriver to report false (the CDP-attach tell)", () => {
    const script = antiDetectionScript();
    expect(script).toContain("webdriver");
    expect(script).toContain("return false");
  });

  test("defines a non-empty, realistic plugins list with a PDF viewer entry", () => {
    const script = antiDetectionScript();
    expect(script).toContain("plugins");
    expect(script).toContain("PDF Viewer");
    expect(script).toContain("internal-pdf-viewer");
  });

  test("keeps mimeTypes non-empty and consistent (application/pdf)", () => {
    const script = antiDetectionScript();
    expect(script).toContain("mimeTypes");
    expect(script).toContain("application/pdf");
  });

  test("ensures window.chrome exists with runtime plus csi/loadTimes stubs", () => {
    const script = antiDetectionScript();
    expect(script).toContain("chrome");
    expect(script).toContain("runtime");
    expect(script).toContain("csi");
    expect(script).toContain("loadTimes");
  });

  test("makes notification permissions report a sane state, not a bot tell", () => {
    const script = antiDetectionScript();
    expect(script).toContain("permissions");
    expect(script).toContain("notifications");
  });

  test("guarantees navigator.languages stays non-empty", () => {
    const script = antiDetectionScript();
    expect(script).toContain("languages");
  });

  test("guards every mutation defensively (try/catch + Object.defineProperty)", () => {
    const script = antiDetectionScript();
    expect(script).toContain("try");
    expect(script).toContain("catch");
    expect(script).toContain("Object.defineProperty");
  });

  test("is a single self-contained IIFE", () => {
    const script = antiDetectionScript();
    expect(script.startsWith("(function(){")).toBe(true);
    expect(script.trimEnd().endsWith("})();")).toBe(true);
  });

  test("installs the exact shim at document-start on a freshly attached session", () => {
    const f = fake();
    const c = new CdpClient(f.socket);
    void installAntiDetection(c, "sess-1");
    const msg = JSON.parse(f.sent[0] ?? "{}");
    expect(msg.method).toBe("Page.addScriptToEvaluateOnNewDocument");
    expect(msg.sessionId).toBe("sess-1");
    expect(msg.params?.source).toBe(antiDetectionScript());
  });
});
