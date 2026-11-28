import { createSocket } from "node:dgram";

const ACK_PREFIX = "HCGW:";
const DISCOVERY_PAYLOAD = "SEARCH HCGW";

const START = "TXP:0,0,5,11125,89,26,0,";
const END = "4,125,0";

const PATTERNS = [
  "4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12",
  "4,12,12,4,4,12,4,12,4,12,4,12,4,12,4,12",
  "4,12,4,12,4,12,12,4,4,12,4,12,4,12,4,12",
  "4,12,12,4,4,12,12,4,4,12,4,12,4,12,4,12",
  "4,12,4,12,4,12,4,12,4,12,12,4,4,12,4,12",
  "4,12,12,4,4,12,4,12,4,12,12,4,4,12,4,12",
  "4,12,4,12,4,12,12,4,4,12,12,4,4,12,4,12",
  "4,12,12,4,4,12,12,4,4,12,12,4,4,12,4,12",
  "4,12,4,12,4,12,4,12,4,12,4,12,4,12,12,4",
  "4,12,12,4,4,12,4,12,4,12,4,12,4,12,12,4",
  "4,12,4,12,4,12,12,4,4,12,4,12,4,12,12,4",
  "4,12,12,4,4,12,12,4,4,12,4,12,4,12,12,4",
  "4,12,4,12,4,12,4,12,4,12,12,4,4,12,12,4",
  "4,12,12,4,4,12,4,12,4,12,12,4,4,12,12,4",
  "4,12,4,12,4,12,12,4,4,12,12,4,4,12,12,4",
  "4,12,12,4,4,12,12,4,4,12,12,4,4,12,12,4",
] as const;

const BIT_LOW = "4,12,4,12";
const BIT_HIGH = "4,12,12,4";

const CONTROL_UP = PATTERNS[0xe];
const CONTROL_DOWN = PATTERNS[0x6];

export interface ParsedCode {
  letter: number;
  number: number;
}

export function parseCode(code: string): ParsedCode {
  const match = /^([A-P])(1[0-6]|[1-9])$/.exec(code.trim().toUpperCase());
  if (!match) {
    throw new Error(`Invalid Intertechno code "${code}". Expected A1..P16.`);
  }

  return {
    letter: match[1].charCodeAt(0) - 65,
    number: Number(match[2]) - 1,
  };
}

function encodeNibble(value: number): string {
  if (!Number.isInteger(value) || value < 0 || value > 15) {
    throw new Error(`Invalid 4 bit value ${value}`);
  }

  let encoded = "";
  for (let bit = 0; bit < 4; bit++) {
    encoded += `${(value >> bit) & 1 ? BIT_HIGH : BIT_LOW},`;
  }
  return encoded;
}

export function buildOnOffCommand(letter: number, number: number, on: boolean): string {
  const toggle = on ? `${BIT_HIGH},${BIT_HIGH},` : `${BIT_HIGH},${BIT_LOW},`;

  return `0,0,6,11125,89,26,0,${encodeNibble(letter)}${encodeNibble(number)}${BIT_LOW},${BIT_HIGH},${toggle}1,125,0`;
}

export function buildShutterCommand(letter: number, number: number, direction: "up" | "down"): string {
  if (!Number.isInteger(letter) || letter < 0 || letter > 15) {
    throw new Error(`Invalid letter index ${letter}`);
  }
  if (!Number.isInteger(number) || number < 0 || number > 15) {
    throw new Error(`Invalid number index ${number}`);
  }

  const controlPattern = direction === "up" ? CONTROL_UP : CONTROL_DOWN;
  return `${START}${PATTERNS[letter]},${PATTERNS[number]},${controlPattern},${END}`;
}

export function commandForCode(code: string, on: boolean): string {
  const { letter, number } = parseCode(code);
  return buildOnOffCommand(letter, number, on);
}

export interface SendResult {
  ack: boolean;
  response?: string;
  rttMs: number;
}

export interface ProbeResult {
  responded: boolean;
  ack: boolean;
  closed: boolean;
  response?: string;
  rttMs: number;
}

export async function sendCommand(
  host: string,
  port: number,
  command: string,
  ackTimeoutMs = 750,
): Promise<SendResult> {
  const started = Date.now();
  const socket = createSocket("udp4");

  return await new Promise<SendResult>((resolve, reject) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (result: SendResult) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      socket.close();
      resolve(result);
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      socket.close();
      reject(error);
    };

    socket.on("message", message => {
      const response = message.toString();
      if (response.startsWith(ACK_PREFIX)) {
        finish({ ack: true, response, rttMs: Date.now() - started });
      }
    });
    socket.on("error", fail);

    socket.send(Buffer.from(command, "ascii"), port, host, error => {
      if (error) {
        fail(error);
        return;
      }
      if (ackTimeoutMs <= 0) {
        finish({ ack: false, rttMs: Date.now() - started });
        return;
      }
      timer = setTimeout(() => finish({ ack: false, rttMs: Date.now() - started }), ackTimeoutMs);
    });
  });
}

export async function probeGateway(
  host: string,
  port: number,
  timeoutMs = 400,
  payload = DISCOVERY_PAYLOAD,
): Promise<ProbeResult> {
  const started = Date.now();
  const socket = createSocket("udp4");

  return await new Promise<ProbeResult>(resolve => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      socket.close();
      resolve(result);
    };

    socket.on("message", message => {
      const response = message.toString();
      finish({
        responded: true,
        ack: response.startsWith(ACK_PREFIX),
        closed: false,
        response,
        rttMs: Date.now() - started,
      });
    });

    socket.on("error", (error: NodeJS.ErrnoException) => {
      finish({
        responded: false,
        ack: false,
        closed: error.code === "ECONNREFUSED",
        rttMs: Date.now() - started,
      });
    });

    timer = setTimeout(
      () => finish({ responded: false, ack: false, closed: false, rttMs: Date.now() - started }),
      timeoutMs,
    );

    try {
      socket.connect(port, host, () => {
        try {
          socket.send(Buffer.from(payload, "ascii"), error => {
            if (error) {
              finish({ responded: false, ack: false, closed: false, rttMs: Date.now() - started });
            }
          });
        } catch {
          finish({ responded: false, ack: false, closed: false, rttMs: Date.now() - started });
        }
      });
    } catch {
      finish({ responded: false, ack: false, closed: false, rttMs: Date.now() - started });
    }
  });
}
