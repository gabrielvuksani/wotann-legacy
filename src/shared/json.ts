/**
 * The JSON value type — the lingua franca for anything that crosses a boundary
 * (session records, RPC payloads, tool arguments/results, provider messages).
 * Deeply `readonly` so nothing that travels through the system is mutated in place.
 */
export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };
