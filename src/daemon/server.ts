import { dispatch, methodNames } from "../rpc/dispatch";
import { parseRpcRequest } from "../rpc/types";
import type { RpcContext } from "../rpc/method";
import { createTurnHub } from "../rpc/turns";
import type { RuntimeServices } from "../runtime/services";
import { checkAuth } from "./auth";
import type { AuthResult } from "./auth";
import { sseResponse } from "./sse";

export interface DaemonOptions {
  readonly services: RuntimeServices;
  readonly token: string;
  /** Defaults to 7777; pass 0 for an ephemeral port (tests). */
  readonly port?: number;
  /** Defaults to loopback. Do not expose beyond 127.0.0.1. */
  readonly hostname?: string;
  readonly allowedOrigins?: readonly string[];
}

export interface RunningDaemon {
  readonly url: string;
  readonly port: number;
  readonly hostname: string;
  stop(): void;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function isAddrInUse(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "EADDRINUSE";
}

function randomTestPort(): number {
  return 20_000 + Math.floor(Math.random() * 30_000);
}

/**
 * Start the loopback RPC daemon. A single `POST /rpc` endpoint, gated by
 * `checkAuth`, dispatching to the generated router. Binds 127.0.0.1 by default.
 */
export function startDaemon(options: DaemonOptions): RunningDaemon {
  const hostname = options.hostname ?? "127.0.0.1";
  // The per-session event hub lives for the life of the daemon: clients subscribe to it over
  // the SSE channel while turns started over /rpc stream their progress through it.
  const hub = createTurnHub();
  const ctx: RpcContext = {
    // No spread: provider/providerInfo are live getters and spreading would freeze them at boot.
    services: Object.defineProperties(
      {},
      {
        ...Object.getOwnPropertyDescriptors(options.services),
        rpcMethodNames: { value: methodNames(), enumerable: true, configurable: true },
      },
    ) as RuntimeServices,
    turns: hub,
  };
  let boundPort = options.port ?? 7777;

  const authOf = (req: Request): AuthResult =>
    checkAuth(
      {
        authorization: req.headers.get("authorization"),
        host: req.headers.get("host"),
        origin: req.headers.get("origin"),
      },
      {
        token: options.token,
        allowedHosts: [`${hostname}:${boundPort}`, `localhost:${boundPort}`],
        allowedOrigins: options.allowedOrigins ?? [],
      },
    );

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);

    // Auth gates EVERY route (token + Host + Origin), even the event stream - clients must use a
    // header-capable streaming fetch, not the bare EventSource API (which can't set Authorization).
    const auth = authOf(req);
    if (!auth.ok) return json({ error: auth.reason }, auth.status);

    // The persistent event channel: subscribe once per session, then drive turns over /rpc and
    // watch their deltas, steps, approval requests, and final reply stream back here.
    if (req.method === "GET" && url.pathname === "/events") {
      const sessionId = url.searchParams.get("session");
      if (sessionId === null || sessionId.length === 0) return json({ error: "missing ?session=" }, 400);
      // A reconnecting client passes ?last_seq=N: the hub then replays the frames it missed while
      // away (deltas, an in-flight approval) before resuming live, so a dropped phone/Mac connection
      // recovers instead of stranding the turn. Only a clean integer is honored.
      const lastSeqParam = url.searchParams.get("last_seq");
      const sinceSeq = lastSeqParam !== null && /^\d+$/.test(lastSeqParam) ? Number(lastSeqParam) : undefined;
      return sseResponse((sink, onClose) => {
        sink.send("ready", { session: sessionId, sinceSeq: sinceSeq ?? null }); // handshake first
        const unsubscribe = hub.subscribe(sessionId, sink, sinceSeq); // then replay the gap + go live
        onClose(unsubscribe);
      });
    }

    if (req.method === "POST" && url.pathname === "/rpc") {
      let request;
      try {
        request = parseRpcRequest(await req.json());
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : "bad request" }, 400);
      }
      return json(await dispatch(request, ctx), 200);
    }

    return json({ error: "not found" }, 404);
  }

  // idleTimeout (Bun default 10s) would cut a long-lived SSE /events connection during a silent gap
  // in a slow turn (the model thinking, or the verify pass between deltas), and the client would see
  // the turn hang. Set it to the max; the SSE heartbeat (see sse.ts) keeps the connection active well
  // under it regardless. Safe here because this binds loopback only with a trusted single client.
  const requestedPort = options.port ?? 7777;
  let server: ReturnType<typeof Bun.serve> | undefined;
  if (requestedPort === 0) {
    let lastError: unknown;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const port = attempt === 0 ? 0 : randomTestPort();
      try {
        server = Bun.serve({ hostname, port, idleTimeout: 255, fetch: handle });
        break;
      } catch (err) {
        if (!isAddrInUse(err)) throw err;
        lastError = err;
      }
    }
    if (server === undefined) throw lastError;
  } else {
    server = Bun.serve({ hostname, port: requestedPort, idleTimeout: 255, fetch: handle });
  }
  boundPort = server.port ?? boundPort;

  return {
    url: `http://${hostname}:${boundPort}/rpc`,
    port: boundPort,
    hostname,
    stop: () => server.stop(true),
  };
}
