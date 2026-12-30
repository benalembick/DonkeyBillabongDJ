/**
 * One short measurement pass for WP10–WP14 (serial perf group). SOFTWARE cost only: no audio device, no MIDI hardware, so it says
 * nothing about physical or audio-output latency. Each figure is taken once; thresholds are generous guards, not targets.
 */
import { describe, expect, it } from "vitest";
import { processChannels } from "../../src/performance-keys/sampler/stretch";
import { ShowBridge } from "../../src/performance-keys/show/bridge";
import { pickLayer } from "../../src/performance-keys/sampler/instrument";
import { PkRegistry, applyImport, buildBundle, previewImport, type Adapter, type PkResource, type ResKind } from "../../src/performance-keys/packs/bundle";
import { createPkPadControl } from "../../src/controllers/launchpad/keysAdapter";

const p95 = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)] ?? 0;
const mk = (kind: ResKind): Adapter => { const m = new Map<string, PkResource>(); return { kind, list: () => [...m.values()].map((r) => ({ id: r.id, name: r.name, builtin: false })), get: (id) => m.get(id) ?? null, put: (r) => { m.set(r.id, r); return true; }, remove: (id) => m.delete(id) }; };
const kinds: ResKind[] = ["sample", "instrument", "sampler", "pattern", "macro", "zones", "mapping", "showpreset", "published", "session", "launchpad"];

describe("WP10–WP14 software cost (single pass)", () => {
  it("offline stretch / pitch shift of 5 s stereo runs faster than real time", () => {
    const rate = 48000, n = rate * 5; const ch = [0, 1].map((c) => Float32Array.from({ length: n }, (_, i) => 0.4 * Math.sin((2 * Math.PI * (220 + c * 3) * i) / rate)));
    const t0 = performance.now(); const out = processChannels(ch, rate, { semis: 3, stretch: 1.25, quality: "balanced" }); const ms = performance.now() - t0;
    console.log(`stretch+shift 5 s stereo: ${ms.toFixed(0)} ms (${(5000 / ms).toFixed(1)}x real time), output ${(out[0]!.length / rate).toFixed(2)} s`);
    expect(ms).toBeLessThan(5000);
  });
  it("show mappings: eight mappings per incoming event stay far below the 2 ms processing budget", () => {
    let t = 0; const b = new ShowBridge({ dispatch: () => undefined, hasCommand: () => true, vdj: null, special: () => undefined, schedule: (_q, f) => f(), now: () => t }, { get: () => null, set: () => true }); b.setEnabled(true);
    for (let i = 0; i < 8; i++) b.addMapping({ name: `m${i}`, enabled: true, source: "velocity", target: `cmd:deck1.fx.mix`, min: 0, max: 1, curve: "s", invert: false, smoothing: 100, minIntervalMs: 20, lo: 0, hi: 1 });
    const d: number[] = []; for (let i = 0; i < 2000; i++) { t += 25; const s = performance.now(); b.feed("velocity", (i % 100) / 100); d.push(performance.now() - s); }
    console.log(`show.feed, 8 mappings: p95 ${p95(d).toFixed(4)} ms`); expect(p95(d)).toBeLessThan(2);
  });
  it("multisample layer choice over 64 layers is negligible", () => {
    const layers = Array.from({ length: 64 }, (_, i) => ({ sampleId: `s${i}`, root: 24 + i, lo: 24 + i, hi: 24 + i + 1, velLo: 1, velHi: 127, gain: 1 }));
    const d: number[] = []; for (let i = 0; i < 5000; i++) { const s = performance.now(); pickLayer(layers, 24 + (i % 64), 1 + (i % 127)); d.push(performance.now() - s); }
    console.log(`pickLayer 64 layers: p95 ${p95(d).toFixed(4)} ms`); expect(p95(d)).toBeLessThan(2);
  });
  it("a 500-resource bundle previews and installs quickly", () => {
    const a = new PkRegistry(kinds.map(mk)), b = new PkRegistry(kinds.map(mk));
    for (let i = 0; i < 500; i++) a.put({ kind: "pattern", id: `user.p${i}`, name: `p${i}`, data: { steps: Array.from({ length: 32 }, (_, j) => ({ j, v: i })) }, requires: [] });
    const t0 = performance.now(); const bun = buildBundle(a, a.list("pattern").map((x) => ({ kind: x.kind, id: x.id })), { name: "big", appVersion: "1" }); const pv = previewImport(bun, b, "1"); const r = applyImport(bun, b, { resolution: "keep-both" }); const ms = performance.now() - t0;
    console.log(`bundle 500 resources build+preview+install: ${ms.toFixed(0)} ms`); expect(r.installed).toHaveLength(500); expect(pv.counts.new).toBe(500); expect(ms).toBeLessThan(3000);
  });
  it("Launchpad pad actions over the keys adapter (note on/off) are negligible", () => {
    const k = createPkPadControl({ virtualNote: () => undefined, playDrum: () => undefined, panic: () => undefined, smart: { config: () => ({ mode: "x" }), update: () => undefined, on: () => () => undefined }, rhythm: { config: () => ({ mode: "off", arpMode: "up", styleId: "a" }), update: () => undefined, isDrums: () => false, setDrums: () => undefined, fill: () => true, on: () => () => undefined }, styles: () => [], sampler: { active: () => null, sampleName: () => "" }, sessions: { list: () => [], activeId: () => null, activate: () => undefined, on: () => () => undefined }, instruments: { all: () => [], activeId: () => "", select: () => undefined }, macros: { list: () => [], amountOf: () => 0, set: () => undefined, on: () => () => undefined } });
    const d: number[] = []; for (let i = 0; i < 5000; i++) { const s = performance.now(); k.noteDown(40 + (i % 40)); k.noteUp(40 + (i % 40)); d.push(performance.now() - s); }
    console.log(`pad note on+off: p95 ${p95(d).toFixed(4)} ms`); expect(p95(d)).toBeLessThan(2);
  });
});
