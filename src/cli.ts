import { loadConfig } from "./config.js";
import { commandForCode, sendCommand } from "./protocol.js";

const [codeArg, actionArg] = process.argv.slice(2);

if (!codeArg || (actionArg !== "on" && actionArg !== "off")) {
  console.error("Usage: npm run send -- <A1..P16> <on|off>");
  process.exit(1);
}

const configPath = process.env.BRIDGE_CONFIG ?? "config.yaml";
const config = await loadConfig(configPath);
const command = commandForCode(codeArg, actionArg === "on");

await sendCommand(config.gateway.host, config.gateway.port ?? 49880, command);
console.log(`Sent ${codeArg.toUpperCase()} ${actionArg.toUpperCase()} to ${config.gateway.host}:${config.gateway.port ?? 49880}`);
