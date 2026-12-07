/**
 * Launchpad MK2 protocol (src/controllers/launchpad/mk2.ts) against the byte values in the
 * Programmer's Reference Manual v1.03.
 */
import { describe, expect, it } from "vitest";
import {
  DEVICE_INQUIRY,
  buttonForSessionNote,
  decodeMk2,
  isMk2PortName,
  isOtherLaunchpadPortName,
  ledIndexOf,
  ledMessages,
  paletteMessage,
  parseIdentityReply,
  rgbMessages,
  selectLayoutMessage,
  setAllMessage,
} from "../src/controllers/launchpad/mk2";
import { ALL_BUTTONS, buttonLabel, padId, parseButtonId, sideId, topId } from "../src/controllers/launchpad/surface";
import { MK2_PALETTE, nearestPaletteIndex, toRgb63 } from "../src/controllers/launchpad/palette";

const reply = (product = 0x69, fw = [0, 1, 7, 1]) => [0xf0, 0x7e, 0x00, 0x06, 0x02, 0x00, 0x20, 0x29, product, 0x00, 0x00, 0x00, ...fw, 0xf7];

describe("MK2 device identification", () => {
  it("recognises MK2 port names, including Windows' numbered duplicates, and nothing else", () => {
    expect(isMk2PortName("Launchpad MK2")).toBe(true);
    expect(isMk2PortName("2- Launchpad MK2")).toBe(true);
    expect(isMk2PortName("Launchpad Mini MK3")).toBe(false);
    expect(isMk2PortName("Launchpad X")).toBe(false);
    expect(isMk2PortName("Launchpad Pro")).toBe(false);
    expect(isMk2PortName("PIONEER DDJ-SB")).toBe(false);
    expect(isOtherLaunchpadPortName("Launchpad X")).toBe(true);
    expect(isOtherLaunchpadPortName("LPMiniMK3 MIDI")).toBe(true);
    expect(isOtherLaunchpadPortName("Launchpad MK2")).toBe(false);
  });

  it("sends the universal Device Inquiry (p.10)", () => {
    expect([...DEVICE_INQUIRY]).toEqual([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7]);
  });

  it("parses the MK2 reply, firmware digits and device ID", () => {
    expect(parseIdentityReply(reply())).toEqual({ deviceId: 0, product: 0x69, firmware: 171 });
    expect(parseIdentityReply(reply(0x69, [0, 1, 3, 8]))?.firmware).toBe(138); // the manual's example
    expect(parseIdentityReply(reply(0x78))?.product).toBe(0x78); // bootloader device ID 16
  });

  it("rejects replies from other devices", () => {
    expect(parseIdentityReply(reply(0x51))).toBeNull(); // another Novation product code
    const notNovation = reply();
    notNovation[6] = 0x21;
    expect(parseIdentityReply(notNovation)).toBeNull();
    expect(parseIdentityReply(reply().slice(0, 12))).toBeNull();
  });
});

describe("MK2 input decoding and pad coordinates (Session layout)", () => {
  it("maps the documented corner notes", () => {
    expect(buttonForSessionNote(81)).toBe(padId(0, 0)); // top-left (p.8 example)
    expect(buttonForSessionNote(88)).toBe(padId(0, 7)); // top-right (p.10 example)
    expect(buttonForSessionNote(11)).toBe(padId(7, 0)); // bottom-left (p.9 example)
    expect(buttonForSessionNote(18)).toBe(padId(7, 7));
    expect(buttonForSessionNote(89)).toBe(sideId(0));
    expect(buttonForSessionNote(19)).toBe(sideId(7));
    expect(buttonForSessionNote(10)).toBeNull();
    expect(buttonForSessionNote(90)).toBeNull();
  });

  it("decodes pad press (velocity 127) and release (velocity 0 or note-off)", () => {
    expect(decodeMk2([0x90, 55, 0x7f])).toMatchObject({ kind: "button", id: padId(3, 4), pressed: true });
    expect(decodeMk2([0x90, 55, 0x00])).toMatchObject({ kind: "button", id: padId(3, 4), pressed: false });
    expect(decodeMk2([0x80, 55, 0x40])).toMatchObject({ kind: "button", id: padId(3, 4), pressed: false });
  });

  it("decodes the top row as CC 104–111 (Up … Mixer)", () => {
    expect(decodeMk2([0xb0, 104, 127])).toMatchObject({ kind: "button", id: topId(0), pressed: true });
    expect(decodeMk2([0xb0, 108, 127])).toMatchObject({ id: topId(4) }); // Session
    expect(decodeMk2([0xb0, 111, 0])).toMatchObject({ id: topId(7), pressed: false }); // Mixer
    expect(buttonLabel(topId(2))).toBe("Left");
    expect(buttonLabel(topId(7))).toBe("Mixer");
  });

  it("flags notes from a User layout (another channel) instead of misreading them", () => {
    expect(decodeMk2([0x97, 40, 127])).toEqual({ kind: "layout-drift", channel: 8, number: 40 });
    // The top row is still the top row on any channel.
    expect(decodeMk2([0xb7, 105, 127])).toMatchObject({ kind: "button", id: topId(1) });
  });

  it("decodes the identity reply and ignores unrelated messages", () => {
    expect(decodeMk2(reply()).kind).toBe("identity");
    expect(decodeMk2([0xf8]).kind).toBe("other");
  });

  it("round-trips every button through its LED index", () => {
    for (const id of ALL_BUTTONS) {
      const led = ledIndexOf(id)!;
      const ref = parseButtonId(id)!;
      if (ref.kind === "top") expect(led).toBe(104 + ref.index);
      else expect(buttonForSessionNote(led)).toBe(id);
    }
    expect(ALL_BUTTONS).toHaveLength(80);
  });
});

describe("MK2 output encoding", () => {
  it("selects Session layout and clears all LEDs with the documented SysEx", () => {
    expect(selectLayoutMessage(0)).toEqual([0xf0, 0x00, 0x20, 0x29, 0x02, 0x18, 0x22, 0x00, 0xf7]);
    expect(setAllMessage(0)).toEqual([0xf0, 0x00, 0x20, 0x29, 0x02, 0x18, 0x0e, 0x00, 0xf7]);
  });

  it("batches RGB SysEx at most 80 LEDs per message with 6-bit values", () => {
    const leds = ALL_BUTTONS.map((id) => ({ led: ledIndexOf(id)!, r: 63, g: 10, b: 0 }));
    const one = rgbMessages(leds);
    expect(one).toHaveLength(1);
    expect(one[0].slice(0, 7)).toEqual([0xf0, 0x00, 0x20, 0x29, 0x02, 0x18, 0x0b]);
    expect(one[0]).toHaveLength(7 + 80 * 4 + 1);
    expect(rgbMessages([...leds, leds[0]])).toHaveLength(2);
  });

  it("scales 8-bit colours to 0–63 with brightness, keeping faint colours lit", () => {
    expect(toRgb63("#ffffff")).toEqual([63, 63, 63]);
    expect(toRgb63("#ff8000", 0.5)).toEqual([32, 16, 0]);
    expect(toRgb63("#020000")).toEqual([1, 0, 0]);
  });

  it("uses channel 1/2/3 notes for static/flash/pulse and CCs for the top row (p.8–10)", () => {
    expect(paletteMessage(padId(7, 0), 5, "flash")).toEqual([0x91, 11, 5]); // manual's flash example
    expect(paletteMessage(padId(0, 7), 81, "pulse")).toEqual([0x92, 88, 81]); // manual's pulse example
    expect(paletteMessage(topId(2), 53, "static")).toEqual([0xb0, 106, 53]); // manual's cursor-left example
  });

  it("flashes colour/off by clearing channel 1 first; static uses RGB when SysEx is available", () => {
    const flash = ledMessages(padId(7, 0), "#ff0000", "flash", { sysex: true, brightness: 1 });
    expect(flash.short).toEqual([[0x90, 11, 0], [0x91, 11, nearestPaletteIndex("#ff0000")]]);
    const stat = ledMessages(padId(7, 0), "#ff0000", "static", { sysex: true, brightness: 1 });
    expect(stat.rgb).toEqual({ led: 11, r: 63, g: 0, b: 0 });
    const noSysex = ledMessages(padId(7, 0), "#ff0000", "static", { sysex: false, brightness: 1 });
    expect(noSysex.short[0][0]).toBe(0x90);
  });

  it("picks sensible palette entries", () => {
    expect(MK2_PALETTE).toHaveLength(128);
    expect(nearestPaletteIndex("#000000")).toBe(0);
    expect(MK2_PALETTE[nearestPaletteIndex("#ff0000")]).toMatch(/^#ff/);
    expect([45, 67]).toContain(nearestPaletteIndex("#0000ff"));
  });
});
