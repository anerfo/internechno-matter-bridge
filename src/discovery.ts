import { reverse } from "node:dns/promises";
import { networkInterfaces } from "node:os";
import { probeGateway } from "./protocol.js";
import { addEvent, type RuntimeState } from "./state.js";

export type DiscoveryEvidence = "ack" | "response";

export interface DiscoveryCandidate {
  host: string;
  hostname?: string;
  evidence: DiscoveryEvidence;
  rttMs: number;
  details?: string;
}

export interface DiscoveryOptions {
  port: number;
  timeoutMs: number;
  cidr?: string;
  concurrency?: number;
}

const MAX_HOSTS = 1024;

function ipToInt(ip: string): number {
  const parts = ip.split(".");
  if (parts.length !== 4) throw new Error(`Invalid IPv4 address ${ip}`);

  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) throw new Error(`Invalid IPv4 address ${ip}`);
    const octet = Number(part);
    if (octet > 255) throw new Error(`Invalid IPv4 address ${ip}`);
    result = (result << 8) | octet;
  }
  return result >>> 0;
}

function intToIp(value: number): string {
  return [24, 16, 8, 0].map(shift => (value >>> shift) & 0xff).join(".");
}

export function parseCidr(cidr: string): { base: number; prefix: number } {
  const [address, prefixText] = cidr.split("/");
  if (prefixText === undefined) throw new Error(`Invalid CIDR ${cidr}`);

  const prefix = Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 1 || prefix > 32) throw new Error(`Invalid CIDR ${cidr}`);

  return { base: ipToInt(address), prefix };
}

export function hostsInCidr(cidr: string, limit = MAX_HOSTS): string[] {
  const { base, prefix } = parseCidr(cidr);
  const mask = prefix === 32 ? 0xffffffff : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (base & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  const first = prefix >= 31 ? network : network + 1;
  const last = prefix >= 31 ? broadcast : broadcast - 1;

  const hosts: string[] = [];
  for (let value = first; value <= last && hosts.length < limit; value++) {
    hosts.push(intToIp(value));
  }
  return hosts;
}

export function localCidrs(): string[] {
  const result = new Set<string>();
  const interfaces = networkInterfaces();

  for (const [name, addresses] of Object.entries(interfaces)) {
    if (/^(lo|docker|veth|br-|virbr|tun|tap|wg)/i.test(name)) continue;

    for (const address of addresses ?? []) {
      if (address.family !== "IPv4" || address.internal) continue;
      if (/^(127\.|169\.254\.|0\.)/.test(address.address)) continue;

      const network = ipToInt(address.address) & 0xffffff00;
      result.add(`${intToIp(network)}/24`);
    }
  }

  return [...result];
}

function localAddresses(): Set<string> {
  const result = new Set<string>();
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4") result.add(address.address);
    }
  }
  return result;
}

async function reverseHostname(host: string): Promise<string | undefined> {
  let timer: NodeJS.Timeout | undefined;

  try {
    const name = await Promise.race([
      reverse(host),
      new Promise<undefined>(resolve => {
        timer = setTimeout(() => resolve(undefined), 350);
      }),
    ]);
    return name?.[0];
  } catch {
    return undefined;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function mapConcurrent<T, R>(items: T[], concurrency: number, mapper: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;

  const worker = async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

function parseGatewayDetails(response: string | undefined): string | undefined {
  if (!response) return undefined;

  const fields = new Map<string, string>();
  for (const part of response.replace(/^HCGW:/, "").split(";")) {
    const separator = part.indexOf(":");
    if (separator === -1) continue;
    fields.set(part.slice(0, separator).toUpperCase(), part.slice(separator + 1));
  }

  const details = [fields.get("VC"), fields.get("MC") ? `MC ${fields.get("MC")}` : undefined, fields.get("FW")]
    .filter((value): value is string => Boolean(value));
  return details.length > 0 ? details.join(" · ") : undefined;
}

export async function discoverGateways(options: DiscoveryOptions): Promise<DiscoveryCandidate[]> {
  const cidrs = options.cidr ? [options.cidr] : localCidrs();
  const own = localAddresses();
  const hosts = [...new Set(cidrs.flatMap(cidr => hostsInCidr(cidr)))].filter(host => !own.has(host));

  const found = await mapConcurrent(hosts, options.concurrency ?? 64, async (host): Promise<DiscoveryCandidate | undefined> => {
    const result = await probeGateway(host, options.port, options.timeoutMs);
    if (!result.responded) return undefined;

    const hostname = await reverseHostname(host);
    return {
      host,
      hostname,
      evidence: result.ack ? "ack" : "response",
      rttMs: result.rttMs,
      details: parseGatewayDetails(result.response),
    };
  });

  const rank: Record<DiscoveryEvidence, number> = { ack: 0, response: 1 };
  return found
    .filter((candidate): candidate is DiscoveryCandidate => candidate !== undefined)
    .sort((a, b) => rank[a.evidence] - rank[b.evidence] || a.host.localeCompare(b.host));
}

export async function runDiscovery(state: RuntimeState, cidr?: string): Promise<DiscoveryCandidate[]> {
  const startedAt = Date.now();
  state.discovery = { status: "running", candidates: [], startedAt };

  try {
    const candidates = await discoverGateways({
      port: state.config.gateway.port,
      timeoutMs: state.config.discovery.timeoutMs,
      cidr: cidr ?? state.config.discovery.cidr,
    });

    state.discovery = { status: "done", candidates, startedAt, finishedAt: Date.now() };
    addEvent(
      state,
      "info",
      candidates.length === 0
        ? "Gateway-Suche beendet: keine Kandidaten gefunden"
        : `Gateway-Suche beendet: ${candidates.length} Kandidat(en)`,
    );
    return candidates;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    state.discovery = { status: "error", candidates: [], startedAt, finishedAt: Date.now(), error: message };
    addEvent(state, "error", `Gateway-Suche fehlgeschlagen: ${message}`);
    throw error;
  }
}
