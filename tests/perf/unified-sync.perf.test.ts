// Focused cost of one Unified colour-sync sample (64x36 frame, 12 regions, 3 modes).
import { describe, expect, it } from "vitest";
import { sampleRegion, type Frame } from "../../src/unified/regions";
import { smoothLab, adjustColour, rgbToLab } from "../../src/unified/colour";

describe("unified sync cost", () => {
  it("sampling 12 regions on a 64x36 frame stays well under a frame budget", () => {
    const data = new Uint8ClampedArray(64 * 36 * 4);
    for (let i = 0; i < data.length; i++) data[i] = (i * 31) & 255;
    const f: Frame = { data, w: 64, h: 36 };
    const regions = Array.from({ length: 12 }, (_, i) => ({ x: (i % 4) / 4, y: Math.floor(i / 4) / 3, w: 0.25, h: 1 / 3 }));
    for (const mode of ["average", "dominant", "vibrant"] as const) {
      const N = 400, t0 = performance.now();
      for (let k = 0; k < N; k++) for (const r of regions) sampleRegion(f, r, mode);
      const per = (performance.now() - t0) / N;
      console.log(`sample 12 regions (${mode}): ${per.toFixed(3)} ms/frame`);
      expect(per).toBeLessThan(5); // generous: 12 Hz budget is 83 ms
    }
  });
  it("colour maths for 48 fixtures per tick is negligible", () => {
    const N = 2000, t0 = performance.now();
    let acc = 0;
    for (let k = 0; k < N; k++) for (let i = 0; i < 48; i++) { const l = rgbToLab({ r: i * 5, g: 100, b: 255 - i }); acc += l.L; }
    const per = (performance.now() - t0) / N;
    console.log(`lab convert x48: ${per.toFixed(3)} ms/tick`);
    expect(per).toBeLessThan(2);
    expect(acc).toBeGreaterThan(0);
    expect(typeof smoothLab).toBe("function"); expect(typeof adjustColour).toBe("function");
  });
});

import { emptyShow, prepareShow, ShowRunner, type ShowClip, type ShowHost } from "../../src/vdj/show/visualShow";
import { BeatTracker, ActionLimiter } from "../../src/unified/musicalEvents";

describe("unified timeline and musical-event cost", () => {
  it("a 2-hour show with 420 combined/lighting clips ticks at 30 ms for pennies", () => {
    const sh = emptyShow("Long"); sh.durMs = 7_200_000;
    const kinds = ["uscene", "lscene", "palette", "intensity", "move"] as const;
    const clips: ShowClip[] = Array.from({ length: 420 }, (_, i) => ({ id: "c" + i, t: i * 17_000, dur: 8000, label: "x", ref: `r${i % 7}`, kind: kinds[i % kinds.length], value: 0.5 } as ShowClip));
    sh.tracks[0].clips = clips;
    let now = 0, ev = 0;
    const host: ShowHost = { prepareScene: () => {}, takePrepared: () => {}, trigger: () => {}, blackoutActive: () => false, say: () => {}, lx: () => { ev++; }, transition: () => {} } as unknown as ShowHost;
    const r = prepareShow(sh, { live: true, hasScene: () => true, has: () => true }); if (!r.ok) throw new Error(JSON.stringify(r));
    const run = new ShowRunner(host, () => now); run.load(r.snapshot, "live"); run.play();
    const ticks = 240_000, t0 = performance.now();
    for (let k = 0; k < ticks; k++) { now += 30; run.tick(); }
    const per = ((performance.now() - t0) / ticks) * 1000;
    console.log(`show tick: ${per.toFixed(2)} µs/tick over ${ticks} ticks, ${ev} lighting events`);
    expect(ev).toBeGreaterThan(300); expect(per).toBeLessThan(200);
  });
  it("the beat tracker and action limiter cost nothing at 60 Hz for an hour", () => {
    const bt = new BeatTracker({ beatsPerBar: 4, barsPerPhrase: 8 }); const lim = new ActionLimiter();
    let t = 0, n = 0; const t0 = performance.now();
    for (let k = 0; k < 216_000; k++) { t += 16.7; n += bt.update({ pos: t, run: true, bpm: 124, bt: 0 } as never, t).length; lim.allow(t, 124); }
    const per = ((performance.now() - t0) / 216_000) * 1000;
    console.log(`beat tracker: ${per.toFixed(2)} µs/frame, ${n} events`);
    expect(per).toBeLessThan(50); expect(n).toBeGreaterThan(5000);
  });
});
