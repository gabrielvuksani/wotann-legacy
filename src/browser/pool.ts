import { join } from "node:path";
import { createBrowserSession } from "./session";
import type { BrowserOptions, BrowserSession } from "./session";

/** A browser per session, so two sessions can browse at once without sharing one Chrome window. */
export interface BrowserPool {
  /** The browser for a session, created on first use and reused after that. */
  get(sessionId: string): BrowserSession;
  /** Close one session's browser if it is open. */
  close(sessionId: string): Promise<void>;
  /** Close every open browser, e.g. on daemon shutdown. */
  closeAll(): Promise<void>;
  /** Replace the allowed hosts for future and currently open session browsers. */
  setAllowlist(hosts: readonly string[]): void;
}

type Factory = (opts: BrowserOptions) => BrowserSession;

/**
 * Each session browses in its own Chrome profile under baseDir, so parallel sessions do not collide on
 * a single window. Browsers are created lazily, so Chrome only starts when a session first browses and
 * an idle session costs nothing. Pass a factory to test without launching a real browser.
 */
export function createBrowserPool(
  opts: Omit<BrowserOptions, "userDataDir"> & { readonly baseDir: string },
  factory: Factory = createBrowserSession,
): BrowserPool {
  const { baseDir, allowlist: initialAllowlist, ...sessionOpts } = opts;
  let allowlist = [...(initialAllowlist ?? [])];
  const open = new Map<string, BrowserSession>();
  const profileName = (sessionId: string): string => sessionId.replace(/[^A-Za-z0-9_-]/g, "_") || "default";

  return {
    get(sessionId) {
      const existing = open.get(sessionId);
      if (existing) return existing;
      const session = factory({ ...sessionOpts, allowlist, userDataDir: join(baseDir, profileName(sessionId)) });
      open.set(sessionId, session);
      return session;
    },
    async close(sessionId) {
      const session = open.get(sessionId);
      if (!session) return;
      open.delete(sessionId);
      await session.close();
    },
    async closeAll() {
      const sessions = [...open.values()];
      open.clear();
      await Promise.all(sessions.map((s) => s.close().catch(() => {})));
    },
    setAllowlist(hosts) {
      allowlist = [...hosts];
      for (const session of open.values()) session.setAllowlist(allowlist);
    },
  };
}
