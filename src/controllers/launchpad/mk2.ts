/**
 * Novation Launchpad MK2 MIDI protocol — pure encode/decode, no Web MIDI dependency.
 *
 * Source of truth: "Launchpad MK2 Programmer's Reference Manual" v1.03 (Focusrite, FFFA001298-03),
 * downloads.novationmusic.com → Launchpad MK2. Page numbers below refer to that manual.
 * Other Launchpad models (Mini, S, Pro, X, MK3) use different SysEx headers, note layouts and
 * colour commands: nothing here may be used for them (docs/hardware/launchpad-mk2.md).
 *
 * Session layout (layout 00h, p.6–7) — the only layout this driver uses:
 *   grid:  notes 11–88, note = 10 × row-from-bottom + column, bottom-left = 11, top-right = 88;
 *   side:  notes 89, 79, … 19 (top to bottom), channel 1;
 *   top:   CC 104–111 (68h–6Fh) on every layout: Up, Down, Left, Right, Session, User 1, User 2, Mixer.
 * Pads are not velocity sensitive: press = note-on velocity 127, release = note-on velocity 0 (p.5).
 */
import { GRID_SIZE, type ButtonRef, parseButtonId, padId, sideId, topId, type ButtonId } from "./surface";
import { nearestPaletteIndex, toRgb63 } from "./palette";

/** SysEx header for every MK2 command (p.15): F0h 00h 20h 29h 02h 18h. */
export const MK2_SYSEX_HEADER = [0xf0, 0x00, 0x20, 0x29, 0x02, 0x18] as const;
export const NOVATION_MANUFACTURER = [0x00, 0x20, 0x29] as const;
/** Device Inquiry, all device IDs (p.10, p.16): F0h 7Eh 7Fh 06h 01h F7h. */
export const DEVICE_INQUIRY = [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7] as const;
export const SYSEX_END = 0xf7;
export const MIDI_CLOCK = 0xf8;
/** Top-row CC base (p.7). */
export const TOP_CC_BASE = 104;
/** Layout byte for the layout-select SysEx (p.6). */
export const MK2_LAYOUT = { session: 0x00, user1: 0x01, user2: 0x02, abletonReserved: 0x03, volume: 0x04, pan: 0x05 } as const;
/** Session layout uses MIDI channel 1 (p.8); User 1/2 use the bootloader-selected channel (6–8 / 14–16). */
export const SESSION_CHANNEL = 1;
/** "Message can be repeated up to 80 times" — RGB, flash and pulse SysEx (p.11–12). */
export const MAX_LEDS_PER_SYSEX = 80;
/** Supported MIDI clock range for flashing/pulsing (p.12). */
export const MK2_CLOCK_BPM = { min: 40, max: 240, default: 120 } as const;

export type LedMode = "static" | "flash" | "pulse";

/** Port names the MK2 enumerates with ("Launchpad MK2", "2- Launchpad MK2" on Windows with several units). */
export function isMk2PortName(name: string): boolean {
  return /launchpad\s*mk\s*2/i.test(name);
}

/** Another Launchpad model (not supported by this adapter): recognised so the UI can say so. */
export function isOtherLaunchpadPortName(name: string): boolean {
  return !isMk2PortName(name) && /launchpad|\blpx\b|lpmini|lppro/i.test(name);
}

export interface Mk2Identity {
  /** Device ID (bootloader setting), 0–15. */
  deviceId: number;
  /** Product byte after the Novation ID (69h for device ID 1; the bootloader can move it up to 78h, p.4). */
  product: number;
  /** Firmware revision as a decimal number (four digit bytes, p.10: 00h 01h 03h 08h = 138). */
  firmware: number;
}

/**
 * Parses a Device Inquiry reply (p.10):
 *   F0h 7Eh <device ID> 06h 02h 00h 20h 29h 69h 00h 00h 00h <firmware revision 4 bytes> F7h
 * Returns null for anything that isn't an MK2 reply — including other Novation products.
 */
export function parseIdentityReply(bytes: ArrayLike<number>): Mk2Identity | null {
  if (bytes.length < 17 || bytes[0] !== 0xf0 || bytes[1] !== 0x7e || bytes[3] !== 0x06 || bytes[4] !== 0x02) return null;
  if (bytes[5] !== 0x00 || bytes[6] !== 0x20 || bytes[7] !== 0x29) return null;
  const product = bytes[8];
  // The bootloader's device ID setting moves the USB identity through 69h–78h (p.4).
  if (product < 0x69 || product > 0x78) return null;
  if (bytes[9] !== 0x00 || bytes[10] !== 0x00 || bytes[11] !== 0x00) return null;
  const digits = [bytes[12], bytes[13], bytes[14], bytes[15]];
  if (digits.some((d) => d > 9) || bytes[16] !== SYSEX_END) return null;
  return { deviceId: bytes[2], product, firmware: digits.reduce((n, d) => n * 10 + d, 0) };
}

/** Change the button layout (p.6): F0h 00h 20h 29h 02h 18h 22h <Layout> F7h. */
export function selectLayoutMessage(layout: number): number[] {
  return [...MK2_SYSEX_HEADER, 0x22, layout & 0x7f, SYSEX_END];
}

/** Light all LEDs one palette colour (p.11); 0 switches every LED off. */
export function setAllMessage(paletteColour = 0): number[] {
  return [...MK2_SYSEX_HEADER, 0x0e, paletteColour & 0x7f, SYSEX_END];
}

/** LED index used by SysEx LED commands: same as Session layout notes, top row 104–111 (p.11). */
export function ledIndex(ref: ButtonRef): number {
  switch (ref.kind) {
    case "pad":
      return (GRID_SIZE - ref.row) * 10 + ref.col + 1;
    case "side":
      return (GRID_SIZE - ref.index) * 10 + 9;
    case "top":
      return TOP_CC_BASE + ref.index;
  }
}

export function ledIndexOf(id: ButtonId): number | null {
  const ref = parseButtonId(id);
  return ref ? ledIndex(ref) : null;
}

/** Session-layout note (11–89) → button, or null for notes outside the layout. */
export function buttonForSessionNote(note: number): ButtonId | null {
  const fromBottom = Math.floor(note / 10);
  const col = note % 10;
  if (fromBottom < 1 || fromBottom > GRID_SIZE || col < 1 || col > 9) return null;
  const row = GRID_SIZE - fromBottom;
  return col === 9 ? sideId(row) : padId(row, col - 1);
}

export type Mk2Input =
  | { kind: "button"; id: ButtonId; pressed: boolean; message: "note" | "cc"; number: number; channel: number }
  /** A note on another channel: the unit is in a User layout (drum rack / user 2), not Session. */
  | { kind: "layout-drift"; channel: number; number: number }
  | { kind: "identity"; identity: Mk2Identity }
  | { kind: "text-scroll-done" }
  | { kind: "other" };

/** Decode one incoming MK2 message. */
export function decodeMk2(bytes: ArrayLike<number>): Mk2Input {
  const status = bytes[0] ?? 0;
  if (status === 0xf0) {
    const identity = parseIdentityReply(bytes);
    if (identity) return { kind: "identity", identity };
    // Text scrolling finished/looped (p.14): F0h 00h 20h 29h 02h 18h 15h F7h.
    if (bytes.length === 8 && MK2_SYSEX_HEADER.every((b, i) => bytes[i] === b) && bytes[6] === 0x15) return { kind: "text-scroll-done" };
    return { kind: "other" };
  }
  const hi = status & 0xf0;
  const channel = (status & 0x0f) + 1;
  const d1 = bytes[1] ?? 0;
  const d2 = bytes[2] ?? 0;
  if (hi === 0x90 || hi === 0x80) {
    if (channel !== SESSION_CHANNEL) return { kind: "layout-drift", channel, number: d1 };
    const id = buttonForSessionNote(d1);
    if (!id) return { kind: "other" };
    return { kind: "button", id, pressed: hi === 0x90 && d2 > 0, message: "note", number: d1, channel };
  }
  if (hi === 0xb0 && d1 >= TOP_CC_BASE && d1 < TOP_CC_BASE + GRID_SIZE) {
    // The top row sends CC 104–111 in every layout (p.7) — on the layout's channel.
    return { kind: "button", id: topId(d1 - TOP_CC_BASE), pressed: d2 > 0, message: "cc", number: d1, channel };
  }
  if (hi === 0xb0 && channel !== SESSION_CHANNEL) return { kind: "layout-drift", channel, number: d1 };
  return { kind: "other" };
}

export interface RgbLed {
  led: number;
  /** 0–63 each (p.12). */
  r: number;
  g: number;
  b: number;
}

/** RGB SysEx (p.12): header 0Bh then <LED> <R> <G> <B> up to 80 times per message. */
export function rgbMessages(leds: readonly RgbLed[]): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < leds.length; i += MAX_LEDS_PER_SYSEX) {
    const msg: number[] = [...MK2_SYSEX_HEADER, 0x0b];
    for (const l of leds.slice(i, i + MAX_LEDS_PER_SYSEX)) msg.push(l.led & 0x7f, l.r & 0x3f, l.g & 0x3f, l.b & 0x3f);
    msg.push(SYSEX_END);
    out.push(msg);
  }
  return out;
}

/** One LED, static colour, as RGB SysEx entry. */
export function rgbLed(id: ButtonId, hex: string, brightness = 1): RgbLed | null {
  const led = ledIndexOf(id);
  if (led === null) return null;
  const [r, g, b] = toRgb63(hex, brightness);
  return { led, r, g, b };
}

/**
 * Palette colour as a short message (p.5, p.8–10): grid/side → note-on, top row → CC.
 * Channel 1 = static (and stops flashing/pulsing), channel 2 = flash, channel 3 = pulse.
 */
export function paletteMessage(id: ButtonId, colour: number, mode: LedMode = "static"): number[] | null {
  const ref = parseButtonId(id);
  if (!ref) return null;
  const ch = mode === "flash" ? 1 : mode === "pulse" ? 2 : 0;
  const n = ledIndex(ref);
  return ref.kind === "top" ? [0xb0 | ch, n, colour & 0x7f] : [0x90 | ch, n, colour & 0x7f];
}

/**
 * Messages that make one LED show `hex` in `mode`.
 *  - static + SysEx: one RGB entry (returned in `rgb`, batched by the caller);
 *  - static without SysEx: nearest palette colour on channel 1;
 *  - flash: channel 1 off, then channel 2 colour → flashes colour/off (p.9 example);
 *  - pulse: channel 3 colour (p.10).
 */
export function ledMessages(id: ButtonId, hex: string, mode: LedMode, opts: { sysex: boolean; brightness: number }): { short: number[][]; rgb: RgbLed | null } {
  const dim = scaleForPalette(hex, opts.brightness);
  if (mode === "static") {
    if (opts.sysex) return { short: [], rgb: rgbLed(id, hex, opts.brightness) };
    const m = paletteMessage(id, nearestPaletteIndex(dim), "static");
    return { short: m ? [m] : [], rgb: null };
  }
  const colour = nearestPaletteIndex(dim);
  if (mode === "flash") {
    const off = paletteMessage(id, 0, "static");
    const on = paletteMessage(id, colour, "flash");
    return { short: [off, on].filter((m): m is number[] => !!m), rgb: null };
  }
  const p = paletteMessage(id, colour, "pulse");
  return { short: p ? [p] : [], rgb: null };
}

function scaleForPalette(hex: string, brightness: number): string {
  const [r, g, b] = toRgb63(hex, brightness);
  const c = (v: number) => Math.round((v / 63) * 255).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}
