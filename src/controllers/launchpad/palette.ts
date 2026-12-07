/**
 * Colour helpers for Launchpad LEDs.
 *
 * The MK2 lights LEDs two ways (Programmer's Reference Manual v1.03):
 *  - RGB SysEx (6th byte 0Bh), 0–63 per channel: any colour, used for every static LED here;
 *  - a 128-entry palette (note-on velocity / CC value): the ONLY way to flash (channel 2) or pulse
 *    (channel 3), and the fallback when SysEx isn't available.
 *
 * MK2_PALETTE approximates each palette entry's on-screen appearance. It was sampled from the colour
 * table in the manual (figure 2) and is used only to choose the nearest palette entry for a colour and
 * to preview palette colours on screen — real LEDs look somewhat different from a printed swatch.
 */

export type Rgb = readonly [number, number, number];

// prettier-ignore
export const MK2_PALETTE: readonly string[] = (
  "000000 1c1c1c 7c7c7c fcfcfc ff4d47 ff0a00 5a0100 190000 ffbd62 ff5600 5a1d00 241800 fdfd21 fdfd00 585800 181800 " +
  "80fd2a 40fd00 165800 132800 34fd2b 00fd00 005800 001800 33fd46 00fd00 005800 001800 32fd7e 00fd3a 005814 001c0f " +
  "2ffcb0 00fc91 005831 00180f 39bfff 00a7ff 004051 001018 4186ff 0050ff 001a5a 000719 4647ff 0000ff 00005b 000019 " +
  "8347ff 5000ff 160067 0b0032 ff49ff ff00ff 5a005a 190019 ff4d84 ff0752 5a011b 210010 ff1900 9b3500 7a5100 3e6400 " +
  "003800 005432 00537e 0000ff 00444d 1b00d2 7c7c7c 202020 ff0a00 bafd00 aaed00 56fd00 008800 00fc7a 00a7ff 001bff " +
  "3500ff 7700ff b4177e 412000 ff4a00 83e100 65fd00 00fd00 00fd00 45fd61 00fcca 5086ff 274dc9 827aed d30cff ff065a " +
  "ff7d00 b9b100 8afd00 825d00 392800 0d4c05 005037 131329 101f5a 6a3c17 ac0400 e15135 dc6900 ffe100 99e100 5fb500 " +
  "1b1b31 dcfd54 76fcb8 9697ff 8b61ff 404040 747474 defcfc a40400 350000 00d100 004000 b9b100 3d3000 b45d00 4a1400"
)
  .split(" ")
  .map((h) => `#${h}`);

export function hexToRgb(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: Rgb): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Multiply a colour's brightness (0..1). */
export function scaleHex(hex: string, k: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex([r * k, g * k, b * k]);
}

export function isOff(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  return r + g + b === 0;
}

/** 8-bit colour → the MK2's 6-bit RGB SysEx values, with a brightness multiplier (0..1). */
export function toRgb63(hex: string, brightness = 1): Rgb {
  const k = Math.max(0, Math.min(1, brightness));
  const [r, g, b] = hexToRgb(hex);
  const c = (v: number) => {
    const out = Math.round(((v * k) / 255) * 63);
    // Keep faint-but-lit colours lit: anything non-zero stays at least 1.
    return v > 0 && k > 0 && out === 0 ? 1 : Math.max(0, Math.min(63, out));
  };
  return [c(r), c(g), c(b)];
}

const PALETTE_RGB = MK2_PALETTE.map(hexToRgb);

/** Nearest palette entry (1–127) for a colour; 0 only for black. Weighted RGB distance (green counts most). */
export function nearestPaletteIndex(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  if (r + g + b === 0) return 0;
  let best = 1;
  let bestD = Infinity;
  for (let i = 1; i < PALETTE_RGB.length; i++) {
    const [pr, pg, pb] = PALETTE_RGB[i];
    const d = 2 * (r - pr) ** 2 + 4 * (g - pg) ** 2 + 3 * (b - pb) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
