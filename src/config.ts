import { readFile, rename, writeFile } from "node:fs/promises";
import { parse, stringify } from "yaml";
import { parseCode, parseSelfLearningModule } from "./protocol.js";

export type DeviceType = "socket" | "light";
export type DeviceProtocol = "classic" | "selflearning";

export interface DeviceConfig {
  id: string;
  name: string;
  type: DeviceType;
  protocol: DeviceProtocol;
  code: string;
  initialState?: boolean;
}

export interface GatewayConfig {
  host: string;
  port: number;
  ackTimeoutMs: number;
  repeat: number;
  gapMs: number;
  systemCode: string;
  wakeBeforeSend: boolean;
}

export interface MatterConfig {
  id: string;
  port: number;
  passcode: number;
  discriminator: number;
  vendorId: number;
  productId: number;
  vendorName: string;
  productName: string;
  storagePath: string;
}

export interface WebConfig {
  bind: string;
  port: number;
  username?: string;
  password?: string;
}

export interface DiscoveryConfig {
  cidr?: string;
  timeoutMs: number;
}

export interface BridgeConfig {
  gateway: GatewayConfig;
  matter: MatterConfig;
  web: WebConfig;
  discovery: DiscoveryConfig;
  devices: DeviceConfig[];
}

const INVALID_PASSCODES = new Set([
  0, 11111111, 22222222, 33333333, 44444444, 55555555, 66666666, 77777777, 88888888, 99999999, 12345678, 87654321,
]);

const DEFAULTS = {
  gateway: { host: "", port: 49880, ackTimeoutMs: 750, repeat: 2, gapMs: 120, systemCode: "itgw", wakeBeforeSend: true },
  matter: {
    id: "intertechno-itgw-433-bridge",
    port: 5540,
    passcode: 20202021,
    discriminator: 3840,
    vendorId: 0xfff1,
    productId: 0x8000,
    vendorName: "Intertechno",
    productName: "ITGW-433 Matter Bridge",
    storagePath: "./data",
  },
  web: { bind: "0.0.0.0", port: 8080 },
  discovery: { timeoutMs: 350 },
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, name: string): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error(`${name} must be an object`);
  return value;
}

function assertInteger(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function integerValue(value: unknown, name: string, fallback: number, min: number, max: number): number {
  return value === undefined ? fallback : assertInteger(value, name, min, max);
}

function booleanValue(value: unknown, name: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new Error(`${name} must be a boolean`);
  return value;
}

function stringValue(value: unknown, name: string, fallback = ""): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string") throw new Error(`${name} must be a string`);
  return value.trim();
}

function requiredString(value: unknown, name: string): string {
  const result = stringValue(value, name);
  if (result === "") throw new Error(`${name} must be a non-empty string`);
  return result;
}

function validateDevice(value: unknown, index: number): DeviceConfig {
  if (!isRecord(value)) throw new Error(`devices[${index}] must be an object`);

  const id = requiredString(value.id, `devices[${index}].id`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new Error(`devices[${index}].id must contain only lowercase letters, digits and dashes`);
  }

  const name = requiredString(value.name, `devices[${index}].name`);
  const type = requiredString(value.type, `devices[${index}].type`);
  if (type !== "socket" && type !== "light") {
    throw new Error(`devices[${index}].type must be "socket" or "light"`);
  }

  const protocolValue = stringValue(value.protocol, `devices[${index}].protocol`, "classic");
  if (protocolValue !== "classic" && protocolValue !== "selflearning") {
    throw new Error(`devices[${index}].protocol must be "classic" or "selflearning"`);
  }
  const protocol: DeviceProtocol = protocolValue;

  const rawCode = requiredString(value.code, `devices[${index}].code`);
  const code = protocol === "classic" ? rawCode.toUpperCase() : rawCode;
  if (protocol === "classic") parseCode(code);
  else parseSelfLearningModule(code);

  let initialState: boolean | undefined;
  if (value.initialState !== undefined) {
    if (typeof value.initialState !== "boolean") {
      throw new Error(`devices[${index}].initialState must be a boolean`);
    }
    initialState = value.initialState;
  }

  const device: DeviceConfig = { id, name, type, protocol, code };
  if (initialState !== undefined) device.initialState = initialState;
  return device;
}

function validateMatter(value: unknown): MatterConfig {
  const raw = record(value, "matter");

  const id = stringValue(raw.id, "matter.id", DEFAULTS.matter.id);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new Error("matter.id must contain only lowercase letters, digits and dashes");
  }

  const passcode = integerValue(raw.passcode, "matter.passcode", DEFAULTS.matter.passcode, 1, 99999999);
  if (String(passcode).length !== 8 || INVALID_PASSCODES.has(passcode)) {
    throw new Error("matter.passcode must be an 8 digit number that is not a well-known invalid passcode");
  }

  return {
    id,
    port: integerValue(raw.port, "matter.port", DEFAULTS.matter.port, 1, 65535),
    passcode,
    discriminator: integerValue(raw.discriminator, "matter.discriminator", DEFAULTS.matter.discriminator, 0, 4095),
    vendorId: integerValue(raw.vendorId, "matter.vendorId", DEFAULTS.matter.vendorId, 1, 0xfffe),
    productId: integerValue(raw.productId, "matter.productId", DEFAULTS.matter.productId, 1, 0xffff),
    vendorName: stringValue(raw.vendorName, "matter.vendorName", DEFAULTS.matter.vendorName) || DEFAULTS.matter.vendorName,
    productName:
      stringValue(raw.productName, "matter.productName", DEFAULTS.matter.productName) || DEFAULTS.matter.productName,
    storagePath: stringValue(raw.storagePath, "matter.storagePath", DEFAULTS.matter.storagePath) || DEFAULTS.matter.storagePath,
  };
}

function validateWeb(value: unknown): WebConfig {
  const raw = record(value, "web");
  const username = stringValue(raw.username, "web.username");
  const password = stringValue(raw.password, "web.password");

  if (username !== "" && password === "") throw new Error("web.password must be set when web.username is set");
  if (password !== "" && username === "") throw new Error("web.username must be set when web.password is set");

  return {
    bind: stringValue(raw.bind, "web.bind", DEFAULTS.web.bind) || DEFAULTS.web.bind,
    port: integerValue(raw.port, "web.port", DEFAULTS.web.port, 1, 65535),
    username: username || undefined,
    password: password || undefined,
  };
}

function validateDiscovery(value: unknown): DiscoveryConfig {
  const raw = record(value, "discovery");
  const cidr = stringValue(raw.cidr, "discovery.cidr");

  if (cidr !== "") {
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(cidr);
    if (!match) throw new Error("discovery.cidr must be an IPv4 CIDR such as 192.168.178.0/24");
    const octets = match.slice(1, 5).map(Number);
    const prefix = Number(match[5]);
    if (octets.some(octet => octet > 255) || prefix < 1 || prefix > 32) {
      throw new Error("discovery.cidr must be a valid IPv4 CIDR");
    }
  }

  return {
    cidr: cidr || undefined,
    timeoutMs: integerValue(raw.timeoutMs, "discovery.timeoutMs", DEFAULTS.discovery.timeoutMs, 50, 10000),
  };
}

export function parseConfigDocument(document: unknown): BridgeConfig {
  if (!isRecord(document)) throw new Error("Configuration must contain a YAML object");

  const gatewayRaw = record(document.gateway, "gateway");
  const gateway: GatewayConfig = {
    host: stringValue(gatewayRaw.host, "gateway.host"),
    port: integerValue(gatewayRaw.port, "gateway.port", DEFAULTS.gateway.port, 1, 65535),
    ackTimeoutMs: integerValue(
      gatewayRaw.ackTimeoutMs,
      "gateway.ackTimeoutMs",
      DEFAULTS.gateway.ackTimeoutMs,
      0,
      10000,
    ),
    repeat: integerValue(gatewayRaw.repeat, "gateway.repeat", DEFAULTS.gateway.repeat, 1, 10),
    gapMs: integerValue(gatewayRaw.gapMs, "gateway.gapMs", DEFAULTS.gateway.gapMs, 0, 5000),
    systemCode: stringValue(gatewayRaw.systemCode, "gateway.systemCode", DEFAULTS.gateway.systemCode) || DEFAULTS.gateway.systemCode,
    wakeBeforeSend: booleanValue(gatewayRaw.wakeBeforeSend, "gateway.wakeBeforeSend", DEFAULTS.gateway.wakeBeforeSend),
  };
  if (!/^[0-9A-Za-z#* ]{1,5}$/.test(gateway.systemCode)) {
    throw new Error("gateway.systemCode must be 1-5 characters from 0-9, A-Z, a-z, #, * or space");
  }

  if (document.devices !== undefined && !Array.isArray(document.devices)) {
    throw new Error("devices must be a list");
  }

  const devices = (document.devices ?? []).map(validateDevice);
  const deviceIds = new Set<string>();
  for (const device of devices) {
    if (deviceIds.has(device.id)) throw new Error(`Duplicate device id "${device.id}"`);
    deviceIds.add(device.id);
  }

  return {
    gateway,
    matter: validateMatter(document.matter),
    web: validateWeb(document.web),
    discovery: validateDiscovery(document.discovery),
    devices,
  };
}

export function createDefaultConfig(): BridgeConfig {
  return parseConfigDocument({});
}

export async function loadConfig(path: string): Promise<BridgeConfig> {
  return parseConfigDocument(parse(await readFile(path, "utf8")) as unknown);
}

export async function saveConfig(path: string, config: BridgeConfig): Promise<void> {
  const temporary = `${path}.tmp`;
  await writeFile(temporary, stringify(config, { lineWidth: 0 }), "utf8");
  await rename(temporary, path);
}

export function isGatewayConfigured(config: BridgeConfig): boolean {
  return config.gateway.host.trim() !== "";
}

export function isBridgeConfigured(config: BridgeConfig): boolean {
  return isGatewayConfigured(config) && config.devices.length > 0;
}
