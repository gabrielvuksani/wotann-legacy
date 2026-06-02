import { test, expect, describe } from "bun:test";
import { checkAuth } from "./auth";
import type { AuthConfig } from "./auth";

const config: AuthConfig = {
  token: "a".repeat(64),
  allowedHosts: ["127.0.0.1:7777", "localhost:7777"],
  allowedOrigins: ["http://localhost:5173"],
};
const bearer = `Bearer ${config.token}`;

describe("daemon/auth checkAuth", () => {
  test("accepts a valid token, allowed host, and no origin (native client)", () => {
    expect(checkAuth({ authorization: bearer, host: "127.0.0.1:7777", origin: null }, config)).toEqual({
      ok: true,
    });
  });

  test("accepts an allowed origin", () => {
    const r = checkAuth(
      { authorization: bearer, host: "127.0.0.1:7777", origin: "http://localhost:5173" },
      config,
    );
    expect(r.ok).toBe(true);
  });

  test("rejects a missing token with 401", () => {
    const r = checkAuth({ authorization: null, host: "127.0.0.1:7777", origin: null }, config);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("unreachable");
    expect(r.status).toBe(401);
  });

  test("rejects a wrong token with 401", () => {
    const r = checkAuth(
      { authorization: `Bearer ${"b".repeat(64)}`, host: "127.0.0.1:7777", origin: null },
      config,
    );
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("unreachable");
    expect(r.status).toBe(401);
  });

  test("rejects a disallowed host with 403 (DNS-rebinding defense)", () => {
    const r = checkAuth({ authorization: bearer, host: "evil.com", origin: null }, config);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("unreachable");
    expect(r.status).toBe(403);
  });

  test("rejects a disallowed origin with 403 (cross-origin defense)", () => {
    const r = checkAuth(
      { authorization: bearer, host: "127.0.0.1:7777", origin: "https://evil.com" },
      config,
    );
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("unreachable");
    expect(r.status).toBe(403);
  });
});
