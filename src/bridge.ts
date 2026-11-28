import { Endpoint, ServerNode, VendorId } from "@matter/main";
import { BridgedDeviceBasicInformationServer } from "@matter/main/behaviors/bridged-device-basic-information";
import { OnOffLightDevice } from "@matter/main/devices/on-off-light";
import { OnOffPlugInUnitDevice } from "@matter/main/devices/on-off-plug-in-unit";
import { AggregatorEndpoint } from "@matter/main/endpoints/aggregator";
import type { BridgeConfig, DeviceConfig } from "./config.js";
import { commandForCode, sendCommand } from "./protocol.js";
import { addEvent, type RuntimeState } from "./state.js";

export interface RunningBridge {
  server: ServerNode;
  close(): Promise<void>;
}

function endpointType(device: DeviceConfig) {
  return device.type === "light"
    ? OnOffLightDevice.with(BridgedDeviceBasicInformationServer)
    : OnOffPlugInUnitDevice.with(BridgedDeviceBasicInformationServer);
}

function refreshMatterStatus(server: ServerNode, state: RuntimeState): void {
  if (!state.matter) return;

  let commissioned = false;
  try {
    commissioned = server.state.commissioning.commissioned;
    state.matter.commissioned = commissioned;

    if (commissioned) {
      state.matter.manualPairingCode = undefined;
      state.matter.qrPairingCode = undefined;
      state.matter.qrUrl = undefined;
    } else {
      const codes = server.state.commissioning.pairingCodes;
      state.matter.manualPairingCode = codes.manualPairingCode;
      state.matter.qrPairingCode = codes.qrPairingCode;
      state.matter.qrUrl = `https://project-chip.github.io/connectedhomeip/qrcode.html?data=${codes.qrPairingCode}`;
    }
  } catch {
    state.matter.commissioned = commissioned;
  }
}

async function addDevice(aggregator: Endpoint, config: BridgeConfig, state: RuntimeState, device: DeviceConfig) {
  const endpoint = new Endpoint(endpointType(device), {
    id: device.id,
    bridgedDeviceBasicInformation: {
      nodeLabel: device.name,
      productName: device.name,
      productLabel: device.name,
      serialNumber: device.id,
      reachable: true,
    },
  });

  await aggregator.add(endpoint);

  let ready = false;
  endpoint.events.onOff.onOff$Changed.on(value => {
    if (!ready) return;

    void sendCommand(
      config.gateway.host,
      config.gateway.port,
      commandForCode(device.code, value),
      config.gateway.ackTimeoutMs,
    )
      .then(result => {
        state.lastCommand = {
          at: Date.now(),
          code: device.code,
          on: value,
          source: "matter",
          ack: result.ack,
          response: result.response,
          rttMs: result.rttMs,
        };
        addEvent(
          state,
          "info",
          `${device.name} (${device.code}) -> ${value ? "ON" : "OFF"}${result.ack ? " · Gateway bestätigt" : ""}`,
        );
        console.log(
          `[intertechno] ${device.name} (${device.code}) -> ${value ? "ON" : "OFF"}${result.ack ? " (ack)" : ""}`,
        );
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        state.lastCommand = {
          at: Date.now(),
          code: device.code,
          on: value,
          source: "matter",
          ack: false,
          error: message,
        };
        addEvent(state, "error", `${device.name} (${device.code}): ${message}`);
        console.error(`[intertechno] Failed to send ${device.code} -> ${value ? "ON" : "OFF"}:`, error);
      });
  });

  endpoint.events.identify.startIdentifying.on(() => {
    addEvent(state, "info", `Identify gestartet: ${device.name}`);
  });
  endpoint.events.identify.stopIdentifying.on(() => {
    addEvent(state, "info", `Identify beendet: ${device.name}`);
  });

  if (device.initialState !== undefined) {
    await endpoint.set({ onOff: { onOff: device.initialState } });
  }

  ready = true;
  addEvent(state, "info", `${device.type === "light" ? "Licht" : "Steckdose"} "${device.name}" als ${device.code} angelegt`);
  console.log(`[matter] Added ${device.type} "${device.name}" as ${device.code} (endpoint ${endpoint.number})`);
}

export async function startBridge(config: BridgeConfig, state: RuntimeState): Promise<RunningBridge> {
  const matter = config.matter;

  const server = await ServerNode.create({
    id: matter.id,
    network: {
      port: matter.port,
    },
    commissioning: {
      passcode: matter.passcode,
      discriminator: matter.discriminator,
    },
    productDescription: {
      name: matter.productName,
      deviceType: AggregatorEndpoint.deviceType,
    },
    basicInformation: {
      vendorName: matter.vendorName,
      vendorId: VendorId(matter.vendorId),
      nodeLabel: matter.productName,
      productName: matter.productName,
      productLabel: matter.productName,
      productId: matter.productId,
      serialNumber: "itgw433-matter-bridge",
      uniqueId: matter.id,
    },
  });

  const aggregator = new Endpoint(AggregatorEndpoint, { id: "aggregator" });
  await server.add(aggregator);

  for (const device of config.devices) {
    await addDevice(aggregator, config, state, device);
  }

  await server.start();

  state.matter = {
    id: matter.id,
    port: matter.port,
    passcode: matter.passcode,
    discriminator: matter.discriminator,
    commissioned: false,
    endpoints: config.devices.length,
  };
  refreshMatterStatus(server, state);

  const timer = setInterval(() => refreshMatterStatus(server, state), 5000);
  timer.unref();

  state.bridgeOnline = true;
  state.bridgeError = undefined;
  addEvent(state, "info", `Matter-Bridge online auf UDP-Port ${matter.port}`);

  console.log(
    `[matter] Bridge online on UDP port ${matter.port}. Gateway ${config.gateway.host}:${config.gateway.port}.`,
  );

  return {
    server,
    async close() {
      clearInterval(timer);
      state.bridgeOnline = false;
      addEvent(state, "info", "Matter-Bridge wird beendet");
      await server.close();
    },
  };
}
