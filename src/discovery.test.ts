import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { hostsInCidr, parseCidr } from "./discovery.js";
import { buildOnOffCommand, probeGateway, sendCommand } from "./protocol.js";

test("parses CIDR ranges", () => {
  assert.deepEqual(parseCidr("192.168.1.0/24"), { base: 0xc0a80100, prefix: 24 });
  assert.deepEqual(hostsInCidr("192.168.1.0/30"), ["192.168.1.1", "192.168.1.2"]);
  assert.deepEqual(hostsInCidr("192.168.1.0/31"), ["192.168.1.0", "192.168.1.1"]);
  assert.throws(() => parseCidr("192.168.1.0"));
  assert.throws(() => parseCidr("192.168.1.0/33"));
});

async function withGateway<T>(
  respond: boolean,
  callback: (port: number, messages: string[]) => Promise<T>,
): Promise<T> {
  const server = createSocket("udp4");
  const messages: string[] = [];
  await new Promise<void>(resolve => server.bind(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;

  server.on("message", (message, remote) => {
    messages.push(message.toString());
    if (respond) server.send(Buffer.from("HCGW:OK"), remote.port, remote.address);
  });

  try {
    return await callback(port, messages);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

test("probeGateway recognizes the HCGW acknowledgement", async () => {
  await withGateway(true, async (port, messages) => {
    const result = await probeGateway("127.0.0.1", port, 500);
    assert.equal(result.responded, true);
    assert.equal(result.ack, true);
    assert.equal(result.response, "HCGW:OK");
    assert.deepEqual(messages, ["SEARCH HCGW"]);
  });
});

test("sendCommand returns the gateway acknowledgement", async () => {
  await withGateway(true, async port => {
    const result = await sendCommand("127.0.0.1", port, buildOnOffCommand(0, 0, true), 500);
    assert.equal(result.ack, true);
    assert.equal(result.response, "HCGW:OK");
  });
});
