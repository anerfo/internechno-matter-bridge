import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isBridgeConfigured, isGatewayConfigured, parseConfigDocument, saveConfig } from "./config.js";
import { runDiscovery } from "./discovery.js";
import { buildSelfLearningCommand, commandForCode, parseSelfLearningModule } from "./protocol.js";
import { requireSender } from "./sender.js";
import { addEvent, type RuntimeState } from "./state.js";

export interface WebServerOptions {
  state: RuntimeState;
  restartBridge: () => Promise<void>;
}

export interface RunningWebServer {
  port: number;
  close(): Promise<void>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const PUBLIC_DIR = fileURLToPath(new URL("../public", import.meta.url));
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function isAuthorized(request: IncomingMessage, state: RuntimeState): boolean {
  const { username, password } = state.config.web;
  if (!username || !password) return true;

  const header = request.headers.authorization;
  if (!header?.startsWith("Basic ")) return false;

  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator === -1) return false;

  return safeEqual(decoded.slice(0, separator), username) && safeEqual(decoded.slice(separator + 1), password);
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_000_000) throw new HttpError(413, "Request body too large");
    chunks.push(buffer);
  }

  if (size === 0) return {};

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

function commandForDevice(state: RuntimeState, device: { protocol: string; code: string }, on: boolean): string {
  if (device.protocol === "selflearning") {
    return buildSelfLearningCommand(state.config.gateway.systemCode, parseSelfLearningModule(device.code), on);
  }
  return commandForCode(device.code, on);
}

function statusPayload(state: RuntimeState) {
  return {
    now: Date.now(),
    startedAt: state.startedAt,
    uptimeMs: Date.now() - state.startedAt,
    configPath: state.configPath,
    configExists: state.configExists,
    configError: state.configError,
    restartRequired: state.restartRequired,
    bridgeConfigured: isBridgeConfigured(state.config),
    bridgeOnline: state.bridgeOnline,
    bridgeError: state.bridgeError,
    gateway: state.config.gateway,
    devices: state.config.devices,
    matter: state.matter,
    lastCommand: state.lastCommand,
    discovery: state.discovery,
    events: state.events.slice(-50),
    web: {
      bind: state.config.web.bind,
      port: state.config.web.port,
      authEnabled: Boolean(state.config.web.username),
    },
  };
}

async function serveStatic(pathname: string, response: ServerResponse): Promise<void> {
  const relative = pathname === "/" ? "/index.html" : pathname;
  const filePath = resolve(PUBLIC_DIR, `.${relative}`);

  if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${sep}`)) {
    throw new HttpError(403, "Forbidden");
  }

  let content: Buffer;
  try {
    content = await readFile(filePath);
  } catch {
    throw new HttpError(404, "Not found");
  }

  response.writeHead(200, {
    "content-type": CONTENT_TYPES[extname(filePath)] ?? "application/octet-stream",
    "cache-control": "no-store",
  });
  response.end(content);
}

async function handleApi(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  options: WebServerOptions,
): Promise<void> {
  const { state, restartBridge } = options;
  const method = request.method ?? "GET";

  if (method === "GET" && pathname === "/api/status") {
    sendJson(response, 200, statusPayload(state));
    return;
  }

  if (method === "GET" && pathname === "/api/config") {
    sendJson(response, 200, {
      config: state.config,
      configPath: state.configPath,
      configExists: state.configExists,
      configError: state.configError,
      restartRequired: state.restartRequired,
    });
    return;
  }

  if (method === "PUT" && pathname === "/api/config") {
    const body = await readJson(request);
    let config: ReturnType<typeof parseConfigDocument>;
    try {
      config = parseConfigDocument(body);
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : String(error));
    }
    const webChanged = config.web.port !== state.config.web.port || config.web.bind !== state.config.web.bind;

    await saveConfig(state.configPath, config);
    state.config = config;
    state.configExists = true;
    state.configError = undefined;
    state.restartRequired = true;
    addEvent(state, "info", "Konfiguration gespeichert");

    sendJson(response, 200, {
      ok: true,
      restartRequired: true,
      webChanged,
      status: statusPayload(state),
    });
    return;
  }

  if (method === "POST" && pathname === "/api/restart") {
    await restartBridge();
    sendJson(response, 200, { ok: true, status: statusPayload(state) });
    return;
  }

  if (method === "POST" && pathname === "/api/discover") {
    if (state.discovery.status === "running") {
      throw new HttpError(409, "Gateway-Suche läuft bereits");
    }
    const body = (await readJson(request)) as { cidr?: unknown };
    const cidr = typeof body.cidr === "string" && body.cidr.trim() !== "" ? body.cidr.trim() : undefined;
    let candidates;
    try {
      candidates = await runDiscovery(state, cidr);
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : String(error));
    }
    sendJson(response, 200, { ok: true, candidates, status: statusPayload(state) });
    return;
  }

  if (method === "POST" && pathname === "/api/test") {
    const body = (await readJson(request)) as { deviceId?: unknown; code?: unknown; on?: unknown };
    if (typeof body.on !== "boolean") {
      throw new HttpError(400, "on is required");
    }
    if (!isGatewayConfigured(state.config)) {
      throw new HttpError(400, "Kein Gateway konfiguriert");
    }

    const device =
      typeof body.deviceId === "string"
        ? state.config.devices.find(candidate => candidate.id === body.deviceId)
        : typeof body.code === "string"
          ? state.config.devices.find(candidate => candidate.code.toUpperCase() === body.code?.toString().toUpperCase())
          : undefined;
    if (!device) {
      throw new HttpError(400, "Unbekanntes Gerät");
    }

    let command: string;
    try {
      command = commandForDevice(state, device, body.on);
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : String(error));
    }

    const started = Date.now();
    try {
      const result = await requireSender(state.config.gateway).send(command);
      state.lastCommand = {
        at: started,
        code: device.code,
        on: body.on,
        source: "test",
        ack: result.ack,
        response: result.response,
        rttMs: result.rttMs,
      };
      addEvent(
        state,
        "info",
        `Test ${device.name} (${device.code}) ${body.on ? "ON" : "OFF"}${result.ack ? " · Gateway-Antwort" : ""}`,
      );
      sendJson(response, 200, { ok: true, result });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      state.lastCommand = {
        at: started,
        code: device.code,
        on: body.on,
        source: "test",
        ack: false,
        error: message,
      };
      addEvent(state, "error", `Test ${device.name} (${device.code}) fehlgeschlagen: ${message}`);
      throw new HttpError(502, message);
    }
    return;
  }

  if (method === "POST" && pathname === "/api/learn") {
    const body = (await readJson(request)) as { deviceId?: unknown; seconds?: unknown };
    if (typeof body.deviceId !== "string") {
      throw new HttpError(400, "deviceId is required");
    }
    const device = state.config.devices.find(candidate => candidate.id === body.deviceId);
    if (!device) {
      throw new HttpError(400, "Unbekanntes Gerät");
    }
    if (device.protocol !== "selflearning") {
      throw new HttpError(400, "Anlernen ist nur für Self-Learning-Geräte verfügbar");
    }
    if (!isGatewayConfigured(state.config)) {
      throw new HttpError(400, "Kein Gateway konfiguriert");
    }

    const seconds =
      typeof body.seconds === "number" && Number.isFinite(body.seconds)
        ? Math.min(120, Math.max(5, Math.round(body.seconds)))
        : 30;
    const command = commandForDevice(state, device, true);
    const sender = requireSender(state.config.gateway);
    const deadline = Date.now() + seconds * 1000;
    let sent = 0;
    let last: Awaited<ReturnType<typeof sender.send>> | undefined;

    while (Date.now() < deadline) {
      try {
        last = await sender.send(command);
        sent++;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        addEvent(state, "error", `Anlernen ${device.name} (${device.code}): ${message}`);
        throw new HttpError(502, message);
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }

    state.lastCommand = {
      at: Date.now(),
      code: device.code,
      on: true,
      source: "test",
      ack: last?.ack ?? false,
      response: last?.response,
      rttMs: last?.rttMs,
    };
    addEvent(state, "info", `Anlernen ${device.name} (${device.code}): ${sent} Sendungen über ${seconds} s`);
    sendJson(response, 200, { ok: true, sent, seconds });
    return;
  }

  throw new HttpError(404, "Unknown API endpoint");
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
  options: WebServerOptions,
): Promise<void> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

  if (url.pathname === "/healthz") {
    response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    response.end("ok");
    return;
  }

  if (!isAuthorized(request, options.state)) {
    response.writeHead(401, {
      "www-authenticate": 'Basic realm="Intertechno Matter Bridge", charset="UTF-8"',
      "content-type": "text/plain; charset=utf-8",
    });
    response.end("Unauthorized");
    return;
  }

  if (url.pathname.startsWith("/api/")) {
    await handleApi(request, response, url.pathname, options);
    return;
  }

  await serveStatic(url.pathname, response);
}

export async function startWebServer(options: WebServerOptions): Promise<RunningWebServer> {
  const server = createServer((request, response) => {
    void handle(request, response, options).catch(error => {
      if (response.headersSent) {
        response.end();
        return;
      }

      if (error instanceof HttpError) {
        sendJson(response, error.status, { ok: false, error: error.message });
        return;
      }

      const message = error instanceof Error ? error.message : String(error);
      console.error("[web] Request failed:", error);
      addEvent(options.state, "error", `Webfehler: ${message}`);
      sendJson(response, 500, { ok: false, error: message });
    });
  });

  const { bind, port } = options.state.config.web;

  await new Promise<void>((resolvePromise, reject) => {
    const onError = (error: Error) => reject(error);
    server.once("error", onError);
    server.listen(port, bind, () => {
      server.off("error", onError);
      resolvePromise();
    });
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address !== null ? address.port : port;
  addEvent(options.state, "info", `Weboberfläche auf http://${bind}:${actualPort}`);

  return {
    port: actualPort,
    close: () =>
      new Promise<void>((resolvePromise, reject) => {
        server.close(error => (error ? reject(error) : resolvePromise()));
      }),
  };
}
