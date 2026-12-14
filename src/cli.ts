import { loadConfig } from "./config.js";
import { commandForCode } from "./protocol.js";
import { requireSender } from "./sender.js";

const [codeArg, actionArg] = process.argv.slice(2);

if (!codeArg || (actionArg !== "on" && actionArg !== "off")) {
  console.error("Usage: npm run send -- <A1..P16> <on|off>");
  process.exit(1);
}

const configPath = process.env.BRIDGE_CONFIG ?? "config.yaml";
const config = await loadConfig(configPath);
const command = commandForCode(codeArg, actionArg === "on");

await requireSender(config.gateway).send(command);
console.log(`Sent ${codeArg.toUpperCase()} ${actionArg.toUpperCase()} to ${config.gateway.host}:${config.gateway.port}`);
