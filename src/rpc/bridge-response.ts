import type { BridgeStatus } from "../bridge/manager";
import type { Json } from "../shared/json";

export function bridgeStatusJson(status: BridgeStatus): Json {
  return {
    configured: status.configured,
    running: status.running,
    nodeId: status.nodeId,
    pairingCode: status.pairingCode,
    devicesPath: status.devicesPath,
    unavailable: status.unavailable,
    restarts: status.restarts,
    pid: status.pid,
  };
}

export function unconfiguredBridgeStatusJson(): Json {
  return {
    configured: false,
    running: false,
    nodeId: null,
    pairingCode: null,
    devicesPath: "",
    unavailable: "The phone bridge is not configured for this daemon.",
    restarts: 0,
    pid: null,
  };
}
