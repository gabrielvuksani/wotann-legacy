import { dispatch } from "../rpc/dispatch";
import { parseRpcRequest } from "../rpc/types";
import type { RpcContext } from "../rpc/method";
import type { RuntimeServices } from "../runtime/services";
import { checkAuth } from "./auth";
import type { AuthConfig } from "./auth";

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

/**
 * Start the loopback RPC daemon. A single `POST /rpc` endpoint, gated by
 * `checkAuth`, dispatching to the generated router. Binds 127.0.0.1 by default.
 */
export function startDaemon(options: DaemonOptions): RunningDaemon {
  const hostname = options.hostname ?? "127.0.0.1";
  const ctx: RpcContext = { services: options.services };
  let boundPort = options.port ?? 7777;

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method !== "POST" || url.pathname !== "/rpc") {
      return json({ error: "not found" }, 404);
    }

    const authConfig: AuthConfig = {
      token: options.token,
      allowedHosts: [`${hostname}:${boundPort}`, `localhost:${boundPort}`],
      allowedOrigins: options.allowedOrigins ?? [],
    };
    const auth = checkAuth(
      {
        authorization: req.headers.get("authorization"),
        host: req.headers.get("host"),
        origin: req.headers.get("origin"),
      },
      authConfig,
    );
    if (!auth.ok) {
      return json({ error: auth.reason }, auth.status);
    }

    let request;
    try {
      request = parseRpcRequest(await req.json());
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : "bad request" }, 400);
    }
    return json(await dispatch(request, ctx), 200);
  }

  const server = Bun.serve({ hostname, port: options.port ?? 7777, fetch: handle });
  boundPort = server.port ?? boundPort;

  return {
    url: `http://${hostname}:${boundPort}/rpc`,
    port: boundPort,
    hostname,
    stop: () => server.stop(true),
  };
}
