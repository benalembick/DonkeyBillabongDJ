/**
 * In-memory Web MIDI for tests: MIDIAccess with hot-plug, plus a simulated Novation Launchpad MK2
 * that behaves like the hardware described in the Programmer's Reference Manual v1.03 — it answers
 * Device Inquiry, tracks its layout and decodes the LED messages it receives into colours.
 * No physical hardware is involved.
 */
import { MK2_SYSEX_HEADER, ledIndex } from "../../src/controllers/launchpad/mk2";
import { MK2_PALETTE } from "../../src/controllers/launchpad/palette";
import { parseButtonId, type ButtonId } from "../../src/controllers/launchpad/surface";

type Listener = ((e: { data: Uint8Array; timeStamp: number }) => void) | null;

export class FakeInput {
  readonly type = "input";
  state: "connected" | "disconnected" = "connected";
  onmidimessage: Listener = null;
  constructor(readonly id: string, readonly name: string) {}
  receive(bytes: number[]): void {
    this.onmidimessage?.({ data: new Uint8Array(bytes), timeStamp: performance.now() });
  }
}

export class FakeOutput {
  readonly type = "output";
  state: "connected" | "disconnected" = "connected";
  sent: { bytes: number[]; timestamp?: number }[] = [];
  onSend: ((bytes: number[]) => void) | null = null;
  constructor(readonly id: string, readonly name: string) {}
  send(bytes: number[] | Uint8Array, timestamp?: number): void {
    const b = Array.from(bytes);
    this.sent.push({ bytes: b, timestamp });
    this.onSend?.(b);
  }
}

export class FakeMIDIAccess {
  inputs = new Map<string, FakeInput>();
  outputs = new Map<string, FakeOutput>();
  onstatechange: (() => void) | null = null;
  constructor(readonly sysexEnabled: boolean) {}
  plug(input: FakeInput, output: FakeOutput | null): void {
    input.state = "connected";
    this.inputs.set(input.id, input);
    if (output) {
      output.state = "connected";
      this.outputs.set(output.id, output);
    }
    this.onstatechange?.();
  }
  unplug(input: FakeInput, output: FakeOutput | null): void {
    input.state = "disconnected";
    this.inputs.delete(input.id);
    if (output) {
      output.state = "disconnected";
      this.outputs.delete(output.id);
    }
    this.onstatechange?.();
  }
}

/** navigator.requestMIDIAccess replacement. `refuseSysex` simulates a denied SysEx permission. */
export function fakeRequestMIDIAccess(access: FakeMIDIAccess, opts: { refuseSysex?: boolean } = {}) {
  return async (o?: { sysex?: boolean }) => {
    if (o?.sysex && opts.refuseSysex) throw new Error("SecurityError: SysEx denied");
    return access;
  };
}

export interface SimLed {
  colour: string;
  mode: "static" | "flash" | "pulse";
}

/** A simulated Launchpad MK2 on a pair of fake ports. */
export class SimulatedLaunchpadMk2 {
  readonly input: FakeInput;
  readonly output: FakeOutput;
  /** LED state by LED index (11–89, 104–111). */
  leds = new Map<number, SimLed>();
  layout = 0;
  answersIdentity = true;
  /** SysEx from the host never arrives (seen on macOS: every SysEx reached the MK2 in broken pieces). */
  dropsSysex = false;
  inquiries = 0;
  clockTicks = 0;
  firmware = [0, 1, 7, 1]; // 171, the current Novation updater

  constructor(name = "Launchpad MK2", id = "lp") {
    this.input = new FakeInput(`${id}-in`, name);
    this.output = new FakeOutput(`${id}-out`, name);
    this.output.onSend = (b) => this.onHostMessage(b);
  }

  private onHostMessage(b: number[]): void {
    if (b[0] === 0xf8) {
      this.clockTicks++;
      return;
    }
    if (b[0] === 0xf0 && this.dropsSysex) return;
    if (b[0] === 0xf0 && b[1] === 0x7e && b[3] === 0x06 && b[4] === 0x01) {
      this.inquiries++;
      // Real hardware answers asynchronously.
      if (this.answersIdentity) setTimeout(() => this.input.receive([0xf0, 0x7e, 0x00, 0x06, 0x02, 0x00, 0x20, 0x29, 0x69, 0x00, 0x00, 0x00, ...this.firmware, 0xf7]), 1);
      return;
    }
    if (b[0] === 0xf0 && MK2_SYSEX_HEADER.every((x, i) => b[i] === x)) {
      const cmd = b[6];
      if (cmd === 0x22) this.layout = b[7];
      else if (cmd === 0x0e) {
        for (const k of [...this.leds.keys()]) this.leds.set(k, { colour: b[7] ? MK2_PALETTE[b[7]] : "#000000", mode: "static" });
      } else if (cmd === 0x0b) {
        for (let i = 7; i + 3 < b.length; i += 4) {
          const [led, r, g, bl] = [b[i], b[i + 1], b[i + 2], b[i + 3]];
          const c = (v: number) => Math.round((v / 63) * 255).toString(16).padStart(2, "0");
          this.leds.set(led, { colour: `#${c(r)}${c(g)}${c(bl)}`, mode: "static" });
        }
      }
      return;
    }
    const hi = b[0] & 0xf0;
    const ch = b[0] & 0x0f;
    if (hi === 0x90 || hi === 0xb0 || hi === 0x80) {
      const colour = hi === 0x80 || b[2] === 0 ? "#000000" : MK2_PALETTE[b[2]];
      const mode = ch === 1 ? "flash" : ch === 2 ? "pulse" : "static";
      this.leds.set(b[1], { colour, mode });
    }
  }

  led(id: ButtonId): SimLed {
    const ref = parseButtonId(id)!;
    return this.leds.get(ledIndex(ref)) ?? { colour: "#000000", mode: "static" };
  }

  isLit(id: ButtonId): boolean {
    return this.led(id).colour !== "#000000";
  }

  /** Press / release a grid pad (row/col from the top-left), as the hardware sends it in Session layout. */
  pad(row: number, col: number, pressed: boolean): void {
    const note = (8 - row) * 10 + col + 1;
    this.input.receive([0x90, note, pressed ? 0x7f : 0x00]);
  }

  side(index: number, pressed: boolean): void {
    this.input.receive([0x90, (8 - index) * 10 + 9, pressed ? 0x7f : 0x00]);
  }

  top(index: number, pressed: boolean): void {
    this.input.receive([0xb0, 104 + index, pressed ? 0x7f : 0x00]);
  }

  tap(kind: "pad" | "side" | "top", a: number, b = 0): void {
    if (kind === "pad") {
      this.pad(a, b, true);
      this.pad(a, b, false);
    } else {
      this[kind](a, true);
      this[kind](a, false);
    }
  }
}
