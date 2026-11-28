import type { BridgeConfig } from "./config.js";
import type { DiscoveryCandidate } from "./discovery.js";

export type EventLevel = "info" | "warn" | "error";

export interface EventLogEntry {
  at: number;
  level: EventLevel;
  message: string;
}

export interface LastCommand {
  at: number;
  code: string;
  on: boolean;
  source: "matter" | "test";
  ack: boolean;
  response?: string;
  rttMs?: number;
  error?: string;
}

export interface MatterStatus {
  id: string;
  port: number;
  passcode: number;
  discriminator: number;
  commissioned: boolean;
  manualPairingCode?: string;
  qrPairingCode?: string;
  qrUrl?: string;
  endpoints: number;
}

export interface DiscoveryState {
  status: "idle" | "running" | "done" | "error";
  candidates: DiscoveryCandidate[];
  startedAt?: number;
  finishedAt?: number;
  error?: string;
}

export interface RuntimeState {
  startedAt: number;
  configPath: string;
  configExists: boolean;
  configError?: string;
  restartRequired: boolean;
  config: BridgeConfig;
  bridgeOnline: boolean;
  bridgeError?: string;
  matter?: MatterStatus;
  lastCommand?: LastCommand;
  discovery: DiscoveryState;
  events: EventLogEntry[];
}

const MAX_EVENTS = 100;

export function createState(
  config: BridgeConfig,
  configPath: string,
  configExists: boolean,
  configError?: string,
): RuntimeState {
  return {
    startedAt: Date.now(),
    configPath,
    configExists,
    configError,
    restartRequired: false,
    config,
    bridgeOnline: false,
    discovery: { status: "idle", candidates: [] },
    events: [],
  };
}

export function addEvent(state: RuntimeState, level: EventLevel, message: string): void {
  state.events.push({ at: Date.now(), level, message });
  if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
}
