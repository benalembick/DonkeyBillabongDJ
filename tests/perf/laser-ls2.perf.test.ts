/**
 * LS2 / LS3A main-thread costs (serial "perf" group). Pure computation and in-memory persistence only — no UI paint, no audio,
 * no fixture. Numbers are logged for the acceptance report; assertions are generous ceilings that only catch order-of-magnitude regressions.
 * These are NOT measurements of the rendered UI (see the Electron acceptance for that).
 */
import { describe, expect, it } from "vitest";
import { MemDocs, makeStudio } from "../helpers/laserHarness";
import { DocStore } from "../../src/setstudio/DocStore";
import { EffectLibrary } from "../../src/laser/effects/EffectLibrary";
import { effectPresets } from "../../src/laser/effects/presets";
import { evaluateEffect, sampleLayer } from "../../src/laser/effects/evaluator";
import { migrateEffect, newEffect, type EffectDoc, type Key } from "../../src/laser/effects/model";
import { migrateShow, newShow, type ShowDoc } from "../../src/laser/show/model";
import { makeClip, withClip, findOverlaps } from "../../src/laser/show/timeline";
import { evaluateShow } from "../../src/laser/show/evaluator";
import { createLightingRig } from "../helpers/lightingHarness";
import { PES_MULTI_ID, PES_MULTI_PROFILE } from "../../src/laser/pes";

function time(n: number, fn: (i: number) => void): number {
  for (let i = 0; i < Math.min(100, n); i++) fn(i);
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn(i);
  return ((performance.now() - t0) / n) * 1000;
}
const ms = (fn: () => unknown): number => { const t0 = performance.now(); fn(); return performance.now() - t0; };
const keyed = (n: number): EffectDoc => {
  const e = newEffect("fx-k", 0, "Keys"); const keys: Key[] = Array.from({ length: n }, (_, i) => ({ id: `k${i}`, t: i / (n - 1), v: Math.sin(i) * 90, interp: "smooth" as const }));
  e.layers.push({ id: "l1", name: "rot", param: "rotation", enabled: true, order: 0, generator: { kind: "keyframes", keys }, startOffset: 0, duration: null, loop: "loop", loopCount: 0, combine: "replace" });
  return e;
};

describe("LS2/LS3A computation cost", () => {
  it("evaluates effects: presets and 500-keyframe layers", () => {
    const presets = effectPresets(0).map((p) => p.doc);
    const a = time(20000, (i) => evaluateEffect(presets[i % presets.length], { seconds: i * 0.016, bpm: 124 }));
    const k = keyed(500);
    const b = time(20000, (i) => evaluateEffect(k, { seconds: (i % 4000) * 0.001, bpm: 124 }));
    const c = time(2000, (i) => sampleLayer(k.layers[0], k.timing.duration, (i % 400) / 100));
    console.log(`LS2 evaluateEffect preset: ${a.toFixed(2)} µs; 500-keyframe layer: ${b.toFixed(2)} µs; curve sample: ${c.toFixed(2)} µs`);
    expect(a).toBeLessThan(2000); expect(b).toBeLessThan(5000);
  });

  it("shows with 300 and 1500 clips: evaluation, overlap scan, edit", async () => {
    const p = new MemDocs(); const { s: studio } = await makeStudio(p);
    const effects = new EffectLibrary({ store: new DocStore<EffectDoc>("lasereffect", p, migrateEffect), studio, now: () => 1, id: () => "x" });
    await effects.load();
    const presets = effectPresets(0).map((x) => x.doc);
    for (const n of [300, 1500]) {
      let show: ShowDoc = newShow("s", 0);
      show.lanes = Array.from({ length: 8 }, (_, i) => ({ id: `l${i}`, name: `L${i}`, target: "all", muted: false }));
      for (let i = 0; i < n; i++) show = withClip(show, makeClip(show, presets[i % presets.length], `l${i % 8}`, (i % (n / 8)) * 2.1, { durationSec: 2, now: i }));
      const ev = time(2000, (i) => evaluateShow(show, (i * 0.37) % (n / 8 * 2.1)));
      const ov = ms(() => findOverlaps(show));
      const mig = ms(() => migrateShow(JSON.parse(JSON.stringify(show))));
      console.log(`LS3A ${n} clips: evaluateShow ${ev.toFixed(1)} µs/frame (${((ev * 60) / 1e6 * 100).toFixed(2)}% of a core at 60 fps); overlap scan ${ov.toFixed(2)} ms; load+migrate ${mig.toFixed(2)} ms; JSON ${(JSON.stringify(show).length / 1024).toFixed(0)} KiB`);
      expect(ev).toBeLessThan(20000);
    }
  });

  it("libraries of 100 and 500 effects: query, compat, persist", async () => {
    for (const n of [100, 500]) {
      const p = new MemDocs(); const { s: studio } = await makeStudio(p); let i = 0;
      const effects = new EffectLibrary({ store: new DocStore<EffectDoc>("lasereffect", p, migrateEffect), studio, now: () => 1, id: () => `e${++i}` });
      await effects.load();
      const t0 = performance.now(); for (let k = 0; k < n; k++) { const e = effects.create(`Effect ${k}`); effects.update(e.id, (d) => { d.category = `Cat ${k % 7}`; d.tags = [`t${k % 11}`]; }); } const create = performance.now() - t0;
      const q = time(200, (k) => effects.views({ text: k % 2 ? "effect 4" : "", category: "", tag: "", favouritesOnly: false, source: "all", compat: "all" }, "recent"));
      const cat = ms(() => effects.views({ text: "", category: "Cat 3", tag: "", favouritesOnly: false, source: "user", compat: "all" }, "name"));
      console.log(`LS2 library ${n} user effects (+28 presets): create+edit ${(create / n).toFixed(2)} ms each; query+compat ${q.toFixed(0)} µs; filtered ${cat.toFixed(2)} ms`);
      expect(q).toBeLessThan(500_000);
    }
  });

  it("DMX gate overhead is unchanged by LS2/LS3A (no effect/show code in the tick path)", async () => {
    const rig = await createLightingRig({ fixtures: [{ id: "laser1", name: "L", defId: PES_MULTI_ID, mode: PES_MULTI_PROFILE.mode.name, universe: 1, address: 300, channelCount: 9 }], armed: true });
    rig.svc.engine.writeLayer("desk", 1, new Uint8Array(512).fill(120));
    const t = time(3000, () => rig.tick());
    console.log(`LS3A tick with one patched laser (gate closed): ${t.toFixed(2)} µs`);
    expect(t).toBeLessThan(2000);
  });
});
