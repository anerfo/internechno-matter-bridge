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

export function parseSelfLearningModule(code: string): number {
  const match = /^(1[0-6]|[1-9])$/.exec(code.trim());
  if (!match) {
    throw new Error(`Invalid self-learning module "${code}". Expected 1..16.`);
  }
  return Number(match[1]);
}

const SL_HEAD = "0,0,6,0,256,";
const SL_LEARN = "67,0,";
const SL_SYNC = "1,10,";
const SL_HIGH = "1,5,1,1,";
const SL_LOW = "1,1,1,5,";
const SL_STOP = "1,39,";
const SL_END = "0";

function encodeSelfLearningBits(value: number, bits: number): string {
  let encoded = "";
  for (let bit = bits - 1; bit >= 0; bit--) {
    encoded += (value >>> bit) & 1 ? SL_HIGH : SL_LOW;
  }
  return encoded;
}

function inverse4Bits(value: number): number {
  return (((value & 1) << 3) | ((value & 2) << 1) | ((value & 4) >> 1) | ((value >> 3) & 1)) & 0xf;
}

function selfLearningPassword(systemCode: string): number {
  const code = systemCode.slice(0, 5);
  let password = 0;

  for (let index = 0; index < code.length; index++) {
    const char = code.charCodeAt(index);
    let value: number;

    if (index < 4) {
      if (char === 35) value = 63;
      else if (char === 42) value = 62;
      else if (char < 65) value = 52 + (char - 48);
      else if (char < 97) value = char - 65;
      else value = 26 + (char - 97);
    } else {
      value = char - 49;
    }

    password = (password + (value << (index * 6))) >>> 0;
  }

  return password;
}

/**
 * Builds a command for Intertechno self-learning receivers (26 bit code).
 *
 * The same frame is used for teaching a receiver and for switching it: during
 * pairing the receiver stores the system code and module, including the
 * on/off bit in this frame.
 */
export function buildSelfLearningCommand(systemCode: string, module: number, on: boolean): string {
  if (!/^[0-9A-Za-z#* ]{1,5}$/.test(systemCode)) {
    throw new Error("systemCode must be 1-5 characters from 0-9, A-Z, a-z, #, * or space");
  }
  if (!Number.isInteger(module) || module < 1 || module > 16) {
    throw new Error(`Invalid module ${module}. Expected 1..16.`);
  }

  return (
    SL_HEAD +
    SL_LEARN +
    SL_SYNC +
    encodeSelfLearningBits(selfLearningPassword(systemCode), 26) +
    encodeSelfLearningBits(0, 1) +
    encodeSelfLearningBits(on ? 1 : 0, 1) +
    encodeSelfLearningBits(inverse4Bits(module - 1), 4) +
    SL_STOP +
    SL_END
  );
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

export interface CommandSenderOptions {
  host: string;
  port: number;
  ackTimeoutMs: number;
  repeat: number;
  gapMs: number;
  wakeBeforeSend: boolean;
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

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Serializes all commands to a single gateway and repeats each command.
 *
 * The ITGW-433 only transmits in one direction, so a Matter state change is
 * not proof that the receiver actually switched. Transmitting the same frame
 * several times (with a pause between bursts) and never sending two commands
 * at the same time makes switching noticeably more reliable.
 */
export class CommandSender {
  readonly host: string;
  readonly port: number;
  readonly ackTimeoutMs: number;
  readonly repeat: number;
  readonly gapMs: number;
  readonly wakeBeforeSend: boolean;

  private tail: Promise<unknown> = Promise.resolve();

  constructor(options: CommandSenderOptions) {
    this.host = options.host;
    this.port = options.port;
    this.ackTimeoutMs = Math.max(0, Math.floor(options.ackTimeoutMs));
    this.repeat = Math.max(1, Math.floor(options.repeat));
    this.gapMs = Math.max(0, Math.floor(options.gapMs));
    this.wakeBeforeSend = options.wakeBeforeSend;
  }

  send(command: string): Promise<SendResult> {
    const run = async (): Promise<SendResult> => {
      if (this.wakeBeforeSend) {
        // A round trip before the actual frame wakes the gateway's network
        // stack and tells us whether it is reachable right now.
        const wakeTimeout = Math.min(1500, Math.max(500, this.ackTimeoutMs));
        await probeGateway(this.host, this.port, wakeTimeout);
      }

      let last: SendResult = { ack: false, rttMs: 0 };
      for (let attempt = 0; attempt < this.repeat; attempt++) {
        const isLast = attempt === this.repeat - 1;
        const timeout = isLast ? this.ackTimeoutMs : Math.min(this.ackTimeoutMs, 150);
        last = await sendCommand(this.host, this.port, command, timeout);
        if (this.gapMs > 0) {
          await wait(this.gapMs);
        }
      }
      return last;
    };

    const result = this.tail.then(run);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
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
