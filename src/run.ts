import { resolve } from "node:path";
import type { RunningBridge } from "./bridge.js";
import { createDefaultConfig, isBridgeConfigured, loadConfig, saveConfig, type BridgeConfig } from "./config.js";
import { runDiscovery } from "./discovery.js";
import { addEvent, createState } from "./state.js";
import { startWebServer, type RunningWebServer } from "./web.js";

const configPath = process.argv[2] ?? process.env.BRIDGE_CONFIG ?? "config.yaml";

async function readInitialConfig(): Promise<{
  config: BridgeConfig;
  exists: boolean;
  error?: string;
}> {
  try {
    return { config: await loadConfig(configPath), exists: true };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const config = createDefaultConfig();

    if (code === "ENOENT") {
      try {
        await saveConfig(configPath, config);
        return { config, exists: true };
      } catch {
        return { config, exists: false };
      }
    }

    return {
      config,
      exists: true,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const initial = await readInitialConfig();
const state = createState(initial.config, configPath, initial.exists, initial.error);
process.env.MATTER_STORAGE_PATH = resolve(state.config.matter.storagePath);

let bridgeModule: typeof import("./bridge.js") | undefined;
async function getBridgeModule() {
  bridgeModule ??= await import("./bridge.js");
  return bridgeModule;
}

let bridge: RunningBridge | undefined;
let restarting: Promise<void> | undefined;
let initializing: Promise<void> | undefined;

async function restartBridge(): Promise<void> {
  if (initializing) await initializing.catch(() => undefined);
  if (restarting) return restarting;

  restarting = (async () => {
    try {
      if (bridge) {
        await bridge.close();
        bridge = undefined;
      }

      const config = await loadConfig(configPath);
      state.config = config;
      state.configExists = true;
      state.configError = undefined;
      state.restartRequired = false;
      state.bridgeError = undefined;
      state.matter = undefined;
      state.bridgeOnline = false;

      if (!isBridgeConfigured(config)) {
        addEvent(state, "warn", "Bridge nicht gestartet: Gateway oder Geräte fehlen");
        if (!config.gateway.host) {
          void runDiscovery(state).catch(error => {
            console.error("[discovery] Automatic discovery failed:", error);
          });
        }
        return;
      }

      const { startBridge } = await getBridgeModule();
      bridge = await startBridge(config, state);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      state.bridgeOnline = false;
      state.bridgeError = message;
      addEvent(state, "error", `Bridge-Start fehlgeschlagen: ${message}`);
      throw error;
    } finally {
      restarting = undefined;
    }
  })();

  return restarting;
}

let web: RunningWebServer | undefined;
try {
  web = await startWebServer({ state, restartBridge });
} catch (error) {
  console.error("[bridge] Web server failed to start:", error);
  process.exit(1);
}

if (initial.error) {
  addEvent(state, "error", `Konfiguration konnte nicht gelesen werden: ${initial.error}`);
}

initializing = (async () => {
  if (isBridgeConfigured(state.config)) {
    try {
      const { startBridge } = await getBridgeModule();
      bridge = await startBridge(state.config, state);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      state.bridgeOnline = false;
      state.bridgeError = message;
      addEvent(state, "error", `Bridge-Start fehlgeschlagen: ${message}`);
      console.error("[bridge] Matter bridge failed to start:", error);
    }
  } else {
    addEvent(state, "warn", "Bridge nicht gestartet: Gateway oder Geräte fehlen");
  }
})();

await initializing;
initializing = undefined;

if (!state.config.gateway.host) {
  void runDiscovery(state).catch(error => {
    console.error("[discovery] Automatic discovery failed:", error);
  });
}

let shuttingDown = false;
const shutdown = (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[bridge] ${signal} received, shutting down`);

  void (async () => {
    await bridge?.close().catch(error => console.error("[bridge] Error closing bridge:", error));
    await web?.close().catch(error => console.error("[bridge] Error closing web server:", error));
    process.exit(0);
  })();
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
