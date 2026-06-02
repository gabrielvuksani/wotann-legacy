/** An RPC-level error that carries a stable machine-readable `code`. */
export class RpcError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "RpcError";
  }
}

/** Raised when a method's parameters fail schema validation. */
export class RpcInvalidParams extends RpcError {
  constructor(message: string) {
    super("invalid_params", message);
    this.name = "RpcInvalidParams";
  }
}
