import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { CommandSender } from "./protocol.js";

test("CommandSender serializes and repeats commands", async () => {
  const server = createSocket("udp4");
  const received: string[] = [];

  await new Promise<void>(resolve => server.bind(0, "127.0.0.1", resolve));
  server.on("message", (message, remote) => {
    received.push(message.toString());
    server.send(Buffer.from("HCGW:ok;;", "ascii"), remote.port, remote.address);
  });

  const port = (server.address() as AddressInfo).port;
  const sender = new CommandSender({
    host: "127.0.0.1",
    port,
    ackTimeoutMs: 200,
    repeat: 3,
    gapMs: 10,
    wakeBeforeSend: false,
  });

  try {
    await Promise.all([sender.send("CMD-A"), sender.send("CMD-B")]);
    await new Promise(resolve => setTimeout(resolve, 20));
  } finally {
    server.close();
  }

  assert.deepEqual(received, ["CMD-A", "CMD-A", "CMD-A", "CMD-B", "CMD-B", "CMD-B"]);
});

test("CommandSender discovers the gateway before each command when enabled", async () => {
  const server = createSocket("udp4");
  const received: string[] = [];

  await new Promise<void>(resolve => server.bind(0, "127.0.0.1", resolve));
  server.on("message", (message, remote) => {
    received.push(message.toString());
    server.send(Buffer.from("HCGW:ok;;", "ascii"), remote.port, remote.address);
  });

  const port = (server.address() as AddressInfo).port;
  const sender = new CommandSender({
    host: "127.0.0.1",
    port,
    ackTimeoutMs: 200,
    repeat: 2,
    gapMs: 10,
    wakeBeforeSend: true,
  });

  try {
    await Promise.all([sender.send("CMD-A"), sender.send("CMD-B")]);
    await new Promise(resolve => setTimeout(resolve, 20));
  } finally {
    server.close();
  }

  assert.deepEqual(received, [
    "SEARCH HCGW",
    "CMD-A",
    "CMD-A",
    "SEARCH HCGW",
    "CMD-B",
    "CMD-B",
  ]);
});
