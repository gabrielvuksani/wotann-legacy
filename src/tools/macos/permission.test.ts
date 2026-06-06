import { expect, test, describe } from "bun:test";
import { requestDesktopPermission } from "./computer-use";

describe("requestDesktopPermission", () => {
  test("reports unavailable (never trusted) when the sidecar is not installed", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    try {
      const result = await requestDesktopPermission(false);
      expect(result.available).toBe(false);
      expect(result.trusted).toBe(false);
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });
});
