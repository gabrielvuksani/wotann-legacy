import type { Risk, ToolCall } from "../core/types";
import type { Json } from "../shared/json";
import type { ModelProvider } from "../providers/types";
import type { ToolRegistry } from "../tools/registry";

/**
 * Everything the driver needs, injected. Nothing here names a provider brand;
 * `provider` is already a chosen `ModelProvider`. `approve` is how the driver
 * obtains consent for non-safe actions — defaulting to deny when omitted.
 */
export interface RuntimeServices {
  readonly provider: ModelProvider;
  readonly registry: ToolRegistry;
  readonly sessionsDir: string;
  readonly workspaceRoot: string;
  readonly systemPrompt?: string;
  readonly approve?: (call: ToolCall, risk: Risk) => boolean | Promise<boolean>;
  /** Budget on model round-trips (the scarce resource); cheap tool calls don't count. */
  readonly maxModelCalls?: number;
  /** Called after each step is logged — lets a UI stream progress live. */
  readonly onEvent?: (kind: string, data: Json) => void;
  /** Called as answer text streams in from the model — for live, token-by-token output. */
  readonly onDelta?: (text: string) => void;
}
