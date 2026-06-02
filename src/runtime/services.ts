import type { Risk, ToolCall } from "../core/types";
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
  readonly maxSteps?: number;
}
