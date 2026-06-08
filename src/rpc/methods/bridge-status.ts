import { z } from "zod";
import { bridgeStatusJson, unconfiguredBridgeStatusJson } from "../bridge-response";
import { defineMethod } from "../method";

export const method = defineMethod({
  name: "bridge.status",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const bridge = ctx.services.bridge;
    if (bridge === undefined) {
      return unconfiguredBridgeStatusJson();
    }
    await bridge.refreshPairingCode();
    return bridgeStatusJson(bridge.status());
  },
});
