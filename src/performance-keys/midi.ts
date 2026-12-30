/** Performance Keys: raw MIDI → normalised keyboard messages (pure; no Web MIDI dependency). Channels are 1-16. */
export type KeyMsg =
  | { t: "noteOn"; ch: number; note: number; vel: number }
  | { t: "noteOff"; ch: number; note: number; vel: number }
  | { t: "cc"; ch: number; cc: number; value: number }
  | { t: "bend"; ch: number; value: number } // 14-bit, 0..16383, centre 8192
  | { t: "pressure"; ch: number; value: number }
  | { t: "polyPressure"; ch: number; note: number; value: number }
  | { t: "program"; ch: number; program: number };

/** Returns null for anything that isn't a channel-voice message (clock, active sensing, SysEx, malformed). */
export function parseKeyMsg(bytes: ArrayLike<number>): KeyMsg | null {
  const s = bytes[0];
  if (s === undefined || s < 0x80 || s >= 0xf0) return null;
  const ch = (s & 0x0f) + 1;
  const a = (bytes[1] ?? 0) & 0x7f;
  const b = (bytes[2] ?? 0) & 0x7f;
  switch (s & 0xf0) {
    case 0x90: return bytes.length < 3 ? null : b === 0 ? { t: "noteOff", ch, note: a, vel: 0 } : { t: "noteOn", ch, note: a, vel: b };
    case 0x80: return bytes.length < 3 ? null : { t: "noteOff", ch, note: a, vel: b };
    case 0xb0: return bytes.length < 3 ? null : { t: "cc", ch, cc: a, value: b };
    case 0xe0: return bytes.length < 3 ? null : { t: "bend", ch, value: (b << 7) | a };
    case 0xd0: return bytes.length < 2 ? null : { t: "pressure", ch, value: a };
    case 0xa0: return bytes.length < 3 ? null : { t: "polyPressure", ch, note: a, value: b };
    case 0xc0: return bytes.length < 2 ? null : { t: "program", ch, program: a };
    default: return null;
  }
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (n: number): string => `${NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
export const isBlackKey = (n: number): boolean => [1, 3, 6, 8, 10].includes(((n % 12) + 12) % 12);

export function describeKeyMsg(m: KeyMsg): string {
  switch (m.t) {
    case "noteOn": return `Note On ch${m.ch} ${noteName(m.note)} (${m.note}) vel ${m.vel}`;
    case "noteOff": return `Note Off ch${m.ch} ${noteName(m.note)} (${m.note})`;
    case "cc": return `CC ch${m.ch} #${m.cc} = ${m.value}`;
    case "bend": return `Pitch bend ch${m.ch} ${m.value}`;
    case "pressure": return `Channel pressure ch${m.ch} ${m.value}`;
    case "polyPressure": return `Poly pressure ch${m.ch} ${noteName(m.note)} ${m.value}`;
    case "program": return `Program ch${m.ch} ${m.program}`;
  }
}
