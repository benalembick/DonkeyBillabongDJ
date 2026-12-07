/**
 * Phase 2C virtual faders (src/core/mixer/virtualFader.ts): unipolar and bipolar ranges, exact neutral
 * detents, gain curves, fine adjustment, reset values and the LED cells.
 */
import { describe, expect, it } from "vitest";
import { AMOUNT_FADER, CROSSFADER_FADER, EQ_FADER, FADER_PADS, FILTER_FADER, GAIN_FADER, PAN_FADER, TRIM_FADER, VOLUME_FADER, faderCell, padForValue, pressValue } from "../src/core/mixer/virtualFader";
import { eqKnobToDb, faderToGain, filterKnobToParams, gainKnobToDb, panGains } from "../src/core/engine/mixerMath";

const db = (g: number) => (g <= 0 ? -Infinity : 20 * Math.log10(g));

describe("unipolar volume faders", () => {
  it("eight positions: bottom = silence, top = unity (never above), perceptual dB steps", () => {
    expect(VOLUME_FADER.positions).toHaveLength(FADER_PADS);
    const gains = VOLUME_FADER.positions.map(faderToGain);
    expect(gains[0]).toBe(0);
    expect(gains[7]).toBe(1);
    const steps = gains.map((g) => Math.round(db(g) * 10) / 10);
    expect(steps).toEqual([-Infinity, -30, -21, -15, -10, -6, -3, 0]);
    for (let i = 1; i < 8; i++) expect(VOLUME_FADER.positions[i]).toBeGreaterThan(VOLUME_FADER.positions[i - 1]);
  });

  it("linear-gain channels (Sampler, Looper, Vocal) use the same dB steps, max 1.0", () => {
    expect(GAIN_FADER.positions.map((g) => Math.round(db(g) * 10) / 10)).toEqual([-Infinity, -30, -21, -15, -10, -6, -3, 0]);
    expect(Math.max(...GAIN_FADER.positions)).toBe(1);
  });

  it("the lit height never over-states the level: the pad at or below the value", () => {
    expect(padForValue(VOLUME_FADER, 1)).toBe(7);
    expect(padForValue(VOLUME_FADER, 0)).toBe(0);
    // A DDJ-SB fader at 0.8 (≈ −1.9 dB) sits between −3 and 0 dB: shown at −3 dB.
    expect(padForValue(VOLUME_FADER, 0.8)).toBe(5);
    expect(padForValue(VOLUME_FADER, VOLUME_FADER.positions[6])).toBe(6);
  });

  it("cells: silence pad, fill, cap, off", () => {
    const v = VOLUME_FADER.positions[4];
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((p) => faderCell(VOLUME_FADER, v, p))).toEqual(["floor", "fill", "fill", "fill", "cap", "off", "off", "off"]);
    expect(faderCell(VOLUME_FADER, 0, 0)).toBe("floor-active");
    expect(faderCell(VOLUME_FADER, 0, 3)).toBe("off");
  });

  it("fine adjustment moves 1 dB towards the pressed pad, never above unity", () => {
    const v = VOLUME_FADER.positions[5]; // −6 dB
    const up = pressValue(VOLUME_FADER, v, 7, "fine");
    expect(db(faderToGain(up))).toBeCloseTo(-5, 5);
    const down = pressValue(VOLUME_FADER, v, 0, "fine");
    expect(db(faderToGain(down))).toBeCloseTo(-7, 5);
    expect(pressValue(VOLUME_FADER, 1, 7, "fine")).toBe(1);
    // Up from silence: −60 dB first; below −60 dB: silence.
    expect(db(faderToGain(VOLUME_FADER.nudge(0, 1)))).toBeCloseTo(-60, 5);
    expect(VOLUME_FADER.nudge(VOLUME_FADER.nudge(0, 1), -1)).toBe(0);
    expect(GAIN_FADER.nudge(1, 1)).toBe(1);
  });

  it("set jumps to the pad's exact value", () => {
    for (let p = 0; p < 8; p++) expect(pressValue(VOLUME_FADER, 0.3, p, "set")).toBe(VOLUME_FADER.positions[p]);
  });
});

describe("bipolar faders: exact neutral", () => {
  for (const spec of [PAN_FADER, EQ_FADER, FILTER_FADER, TRIM_FADER, CROSSFADER_FADER]) {
    it(`${spec.label}: the two middle pads are both exactly neutral (a double-width centre detent)`, () => {
      expect(spec.kind).toBe("bipolar");
      expect(spec.positions[3]).toBe(spec.neutral);
      expect(spec.positions[4]).toBe(spec.neutral);
      expect(spec.positions[0]).toBe(0);
      expect(spec.positions[7]).toBe(1);
      expect(pressValue(spec, 0.9, 3, "set")).toBe(spec.neutral);
      expect(pressValue(spec, 0.1, 4, "fine")).toBe(spec.neutral); // fine on a centre pad = reset
    });
  }

  it("neutral means neutral in the engine: flat EQ, open filter, 0 dB trim, centred pan", () => {
    expect(eqKnobToDb(EQ_FADER.neutral)).toBe(0);
    expect(filterKnobToParams(FILTER_FADER.neutral)).toEqual({ lowpassHz: 20000, highpassHz: 10 });
    expect(gainKnobToDb(TRIM_FADER.neutral)).toBe(0);
    expect(panGains(PAN_FADER.neutral)).toEqual([1, 1]);
  });

  it("EQ pads stay inside the engine's existing range (full cut … +6 dB)", () => {
    const dbs = EQ_FADER.positions.map((v) => Math.round(eqKnobToDb(v) * 10) / 10);
    expect(dbs).toEqual([-40, -12, -6, 0, 0, 2, 4, 6]);
  });

  it("cells: white centre when exactly neutral, a span from the centre otherwise", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((p) => faderCell(PAN_FADER, 0.5, p))).toEqual(["off", "off", "off", "centre-active", "centre-active", "off", "off", "off"]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((p) => faderCell(PAN_FADER, 1, p))).toEqual(["off", "off", "off", "centre", "centre", "fill", "fill", "cap"]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((p) => faderCell(PAN_FADER, 1 / 6, p))).toEqual(["off", "cap", "fill", "centre", "centre", "off", "off", "off"]);
    // Just off centre: the nearest centre pad is the cap (not shown as exactly neutral).
    expect(faderCell(PAN_FADER, 0.52, 4)).toBe("cap");
    expect(faderCell(PAN_FADER, 0.52, 3)).toBe("centre");
  });

  it("fine steps are 1/64 of the travel and never leave 0..1", () => {
    expect(pressValue(PAN_FADER, 0.5, 7, "fine")).toBeCloseTo(0.5 + 1 / 64, 9);
    expect(pressValue(PAN_FADER, 0, 0, "fine")).toBe(0);
    expect(pressValue(FILTER_FADER, 1, 7, "fine")).toBe(1);
  });
});

describe("amount faders", () => {
  it("even steps 0…1, reset value 0.5", () => {
    expect(AMOUNT_FADER.positions[0]).toBe(0);
    expect(AMOUNT_FADER.positions[7]).toBe(1);
    expect(AMOUNT_FADER.neutral).toBe(0.5);
    expect(AMOUNT_FADER.describe(0.25)).toBe("25%");
  });
});
