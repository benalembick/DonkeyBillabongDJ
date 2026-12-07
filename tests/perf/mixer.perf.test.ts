/**
 * Phase 2C main-thread costs (serial "perf" group, npm run test:perf): Launchpad mixer actions and LED frames.
 * These are renderer (main-thread) costs, NOT audio-thread costs: channel pan is two native GainNodes per
 * deck (no worklet code; its Web Audio cost isn't measurable offline), and meters read the AnalyserNodes the
 * mixer already had. The deck worklet's hot path is unchanged by Phase 2C (stem-mix.perf.test.ts covers it).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "../helpers/launchpadHarness";
import { PROFILE_IDS } from "../../src/controllers/launchpad/profiles";
import { padId } from "../../src/controllers/launchpad/surface";
import { panGains } from "../../src/core/engine/mixerMath";

let h: Harness;

beforeEach(async () => {
  h = await createHarness({ loadDecks: 4 });
  h.workspace.setDeckMode(4);
});

function time(n: number, fn: (i: number) => void): number {
  for (let i = 0; i < Math.min(200, n); i++) fn(i); // warm-up
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn(i);
  return ((performance.now() - t0) / n) * 1000;
}

describe("Phase 2C main-thread budget", () => {
  it("pan law: negligible per call", () => {
    let s = 0;
    const us = time(200000, (i) => {
      const [l, r] = panGains((i % 101) / 100);
      s += l + r;
    });
    console.log(`panGains: ${us.toFixed(3)} µs per call (${s > 0 ? "ok" : ""})`);
    expect(us).toBeLessThan(5);
  });

  it("a mixer parameter change from a pad (registry → command bus → engine → audio params)", () => {
    const us = time(5000, (i) => {
      h.mixer.set(`deck${(i % 4) + 1}`, i % 2 ? "pan" : "volume", (i % 97) / 96);
    });
    console.log(`mixer parameter update: ${us.toFixed(1)} µs`);
    expect(us).toBeLessThan(500);
  });

  it("a pad press on the Channel Mixer, end to end (input → action → engine)", () => {
    h.lp.selectProfile(PROFILE_IDS.channelMixer);
    const us = time(3000, (i) => {
      const id = padId(i % 8, i % 4);
      h.lp.input(id, true, "hardware");
      h.lp.input(id, false, "hardware");
    });
    console.log(`Channel Mixer pad press + release: ${us.toFixed(1)} µs`);
    expect(us).toBeLessThan(1000);
  });

  it("an LED frame with all eight meters live (64 meter pads) fits easily in the 50 ms frame at 20 fps", () => {
    h.lp.selectProfile(PROFILE_IDS.meterBridge);
    let k = 0;
    const us = time(2000, () => {
      k++;
      const v = 0.1 + (k % 50) / 60;
      h.audio.levels = { channels: [v, v * 0.9, v * 0.8, v * 0.7], master: v, buses: { studio: v * 0.5, looper: v * 0.4 } };
      h.timers.t += 50; // a new meter sample each frame
      h.lp.refreshNow();
    });
    console.log(`Meter Bridge LED frame: ${us.toFixed(1)} µs (${((us / 50000) * 100).toFixed(2)}% of a 20 fps frame)`);
    expect(us).toBeLessThan(2000);
  });

  it("an LED frame of the Channel Mixer (64 virtual-fader pads)", () => {
    h.lp.selectProfile(PROFILE_IDS.channelMixer);
    const us = time(2000, (i) => {
      h.bus.send("mixer.channel1.volume", (i % 50) / 49);
      h.lp.refreshNow();
    });
    console.log(`Channel Mixer LED frame: ${us.toFixed(1)} µs`);
    expect(us).toBeLessThan(2000);
  });
});
