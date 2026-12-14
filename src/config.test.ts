import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDefaultConfig, loadConfig, parseConfigDocument, saveConfig } from "./config.js";

test("creates a complete default config", () => {
  const config = createDefaultConfig();
  assert.equal(config.gateway.port, 49880);
  assert.equal(config.matter.port, 5540);
  assert.equal(config.web.port, 8080);
  assert.deepEqual(config.devices, []);
});

test("allows an unconfigured gateway and empty devices", () => {
  const config = parseConfigDocument({});
  assert.equal(config.gateway.host, "");
  assert.deepEqual(config.devices, []);
});

test("defaults devices to the classic protocol", () => {
  const config = parseConfigDocument({
    devices: [{ id: "a", name: "A", type: "socket", code: "a1" }],
  });
  assert.deepEqual(config.devices[0], { id: "a", name: "A", type: "socket", protocol: "classic", code: "A1" });
  assert.equal(config.gateway.systemCode, "itgw");
});

test("accepts self-learning devices with a module number", () => {
  const config = parseConfigDocument({
    gateway: { systemCode: "home" },
    devices: [{ id: "a", name: "A", type: "socket", protocol: "selflearning", code: "12" }],
  });
  assert.equal(config.devices[0].protocol, "selflearning");
  assert.equal(config.devices[0].code, "12");
  assert.equal(config.gateway.systemCode, "home");
});

test("rejects invalid self-learning modules and system codes", () => {
  assert.throws(() =>
    parseConfigDocument({
      devices: [{ id: "a", name: "A", type: "socket", protocol: "selflearning", code: "A1" }],
    }),
  );
  assert.throws(() =>
    parseConfigDocument({
      devices: [{ id: "a", name: "A", type: "socket", protocol: "selflearning", code: "17" }],
    }),
  );
  assert.throws(() => parseConfigDocument({ gateway: { systemCode: "toolong" } }));
});

test("rejects invalid ports and device types", () => {
  assert.throws(() => parseConfigDocument({ gateway: { port: 0 } }));
  assert.throws(() =>
    parseConfigDocument({
      devices: [{ id: "a", name: "A", type: "dimmer", code: "A1" }],
    }),
  );
});

test("round trips a config through YAML", async () => {
  const directory = await mkdtemp(join(tmpdir(), "itgw-config-"));
  const path = join(directory, "config.yaml");

  try {
    const config = createDefaultConfig();
    config.gateway.host = "192.168.178.50";
    config.web.username = "admin";
    config.web.password = "secret";
    config.devices = [{ id: "wohnzimmer", name: "Wohnzimmer", type: "light", protocol: "classic", code: "A1" }];

    await saveConfig(path, config);
    assert.deepEqual(await loadConfig(path), config);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
