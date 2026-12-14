import type { GatewayConfig } from "./config.js";
import { CommandSender } from "./protocol.js";

let current: CommandSender | undefined;
let currentKey = "";

function keyOf(gateway: GatewayConfig): string {
  return [
    gateway.host,
    gateway.port,
    gateway.ackTimeoutMs,
    gateway.repeat,
    gateway.gapMs,
    gateway.wakeBeforeSend,
  ].join("|");
}

export function configureSender(gateway: GatewayConfig): CommandSender | undefined {
  const nextKey = keyOf(gateway);
  if (nextKey !== currentKey) {
    current = gateway.host.trim() === "" ? undefined : new CommandSender(gateway);
    currentKey = nextKey;
  }
  return current;
}

export function requireSender(gateway: GatewayConfig): CommandSender {
  const sender = configureSender(gateway);
  if (!sender) throw new Error("Kein Gateway konfiguriert");
  return sender;
}
