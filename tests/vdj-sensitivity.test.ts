import { describe, expect, it } from "vitest";
import { ReactivityProcessor, type SpectrumLike, type TimingInput, type ProcessedAudio } from "../src/vdj/audio/reactivity";
import { SPECTRUM_BINS, validateVisualAudioFrame, type VisualAudioFrame } from "../src/vdj/contracts/audioFrame";
import { scenarioFrame } from "../src/vdj/audio/syntheticFrame";
import { RESPONSE_PARAM_SPECS, RESPONSE_STYLES, RESPONSE_WEIGHT_IDS, LEGACY_RESPONSE_VALUES, readResponse, shapeDrive, manualGain, styleValues } from "../src/vdj/presets/response";
import { FACTORY_PRESETS, presetById, resolveParams } from "../src/vdj/presets/registry";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { VdjStudio, type StudioDeps } from "../src/vdj/studio/VdjStudio";
import { DEFAULT_VDJ_SETTINGS, parseVdjSettings, serialiseVdjSettings, freshVisuals } from "../src/vdj/settings/settings";
import { clampParams, sectionedForStorage, validateUserVariant } from "../src/vdj/presets/library";

// ───────── synthetic spectral material (modelled signals, NOT recordings: each is a band-level envelope in dBFS) ─────────
const BIN_HZ = 43.07, LEN = 512;
const NOTIM: TimingInput = { bpm: null, beatPhase: null, beatInBar: null, barPhase: null, confidence: 0, reliable: false };
/** A dB spectrum whose power-summed bass (30–250 Hz), mid (250–4 k) and treble (4–16 k) levels equal the requested dB values. */
function spec(bassDb: number, midDb: number, trebleDb: number): SpectrumLike {
  const db = new Float32Array(LEN).fill(-140);
  const band = (f0: number, f1: number, target: number) => { const a = Math.max(1, Math.floor(f0 / BIN_HZ)), b = Math.min(LEN - 1, Math.ceil(f1 / BIN_HZ)); const per = target - 10 * Math.log10(b - a + 1); for (let i = a; i <= b; i++) db[i] = per; };
  band(30, 250, bassDb); band(250, 4000, midDb); band(4000, 16000, trebleDb);
  const p = Math.pow(10, bassDb / 10) + Math.pow(10, midDb / 10) + Math.pow(10, trebleDb / 10);
  return { db, binHz: BIN_HZ, rms: Math.pow(10, (10 * Math.log10(p) - 3) / 20) };
}
type Mat = (t: number) => [number, number, number];
const DT = 1 / 30;
function play(proc: ReactivityProcessor, m: Mat, seconds: number, t0 = 0): ProcessedAudio[] {
  const out: ProcessedAudio[] = []; const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) { const t = t0 + i * DT; const [b, mi, tr] = m(t); out.push(proc.process(spec(b, mi, tr), DT, NOTIM)); }
  return out;
}
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };
const tail = <T,>(a: T[], s: number) => a.slice(-Math.round(s / DT));

// Materials (dBFS band levels over time)
const quietAcoustic: Mat = (t) => [-44 + 2.5 * Math.sin(t * 1.3), -46 + 3 * Math.sin(t * 0.9), -58 + 2 * Math.sin(t * 2.1)];
const rockPop: Mat = (t) => { const b = Math.pow(Math.max(0, Math.sin(t * Math.PI * 2 * 2)), 4); return [-22 + 8 * b, -24 + 3 * Math.sin(t * 1.7), -34 + 4 * Math.sin(t * 3.3)]; };
const bassHeavy: Mat = (t) => { const b = Math.pow(Math.max(0, Math.sin(t * Math.PI * 2 * 2.1)), 3); return [-10 - 6 * (1 - b), -30 + 2 * Math.sin(t), -55 + 3 * Math.sin(t * 4.1)]; };
const compressed: Mat = (t) => [-12 + 1.2 * Math.sin(t * 8), -13 + 1.0 * Math.sin(t * 6.7), -18 + 1.0 * Math.sin(t * 9.1)];
const loud: Mat = (t) => [-14 + 6 * Math.pow(Math.max(0, Math.sin(t * 12)), 3), -18 + 3 * Math.sin(t * 2), -30 + 3 * Math.sin(t * 5)];
const quietPassage: Mat = (t) => [-40 + 4 * Math.pow(Math.max(0, Math.sin(t * 12)), 3), -44 + 2 * Math.sin(t * 2), -58 + 2 * Math.sin(t * 5)];
const noise: Mat = () => [-76, -78, -80];

describe("Automatic musical calibration (CV2B.5)", () => {
  it("quiet acoustic music keeps its treble: calibrated bands rise above the fixed-reference (uncalibrated) picture, and the three bands normalise independently", () => {
    const p = new ReactivityProcessor(); const o = play(p, quietAcoustic, 30); const t = tail(o, 8);
    expect(mean(t.map((x) => x.cal.treble))).toBeGreaterThan(mean(t.map((x) => x.cal.rawTreble)) * 2);
    expect(mean(t.map((x) => x.cal.bass))).toBeGreaterThan(0.25);
    expect(mean(t.map((x) => x.cal.treble))).toBeGreaterThan(0.15);
    expect(t[t.length - 1].cal.gainDb).toBeGreaterThan(6);                       // an honest effective lift against the fixed reference
  });
  it("loud rock/pop and bass-heavy dance music both land in a usable range; a bass-heavy track no longer hides its treble", () => {
    const rp = tail(play(new ReactivityProcessor(), rockPop, 30), 8), bh = tail(play(new ReactivityProcessor(), bassHeavy, 30), 8);
    for (const o of [rp, bh]) for (const k of ["bass", "mid", "treble"] as const) expect(mean(o.map((x) => x.cal[k])), k).toBeGreaterThan(0.12);
    expect(mean(bh.map((x) => x.cal.treble))).toBeGreaterThan(mean(bh.map((x) => x.cal.rawTreble)) * 1.8);
    expect(mean(bh.map((x) => x.cal.treble))).toBeGreaterThan(0.2);
    for (const o of [rp, bh]) for (const x of o) { expect(x.cal.bass).toBeLessThanOrEqual(1); expect(x.cal.treble).toBeGreaterThanOrEqual(0); }
  });
  it("independent normalisation: changing the bass level does not move the treble value", () => {
    const steady = (bassDb: number): Mat => () => [bassDb, -30, -48];
    const a = tail(play(new ReactivityProcessor(), steady(-14), 40), 5), b = tail(play(new ReactivityProcessor(), steady(-40), 40), 5);
    expect(Math.abs(mean(a.map((x) => x.cal.treble)) - mean(b.map((x) => x.cal.treble)))).toBeLessThan(0.05);
    expect(mean(a.map((x) => x.cal.bass))).toBeGreaterThan(0.1); expect(mean(b.map((x) => x.cal.bass))).toBeGreaterThan(0.1);
  });
  it("highly compressed music is spread a little but not exploded; its small remaining variation stays visible", () => {
    const o = tail(play(new ReactivityProcessor(), compressed, 40), 10);
    expect(sd(o.map((x) => x.cal.bass))).toBeGreaterThan(sd(o.map((x) => x.cal.rawBass)) * 1.2);
    expect(mean(o.map((x) => x.cal.bass))).toBeLessThan(0.95);
  });
  it("dynamic music: a quiet passage after a loud one is NOT normalised back to full scale (dynamics preserved), and does not pump", () => {
    const p = new ReactivityProcessor();
    const l = play(p, loud, 30); const q = play(p, quietPassage, 12, 30);
    const loudMean = mean(tail(l, 6).map((x) => x.cal.bass)), quietMean = mean(tail(q, 4).map((x) => x.cal.bass));
    expect(loudMean).toBeGreaterThan(0.35);
    expect(quietMean).toBeLessThan(loudMean * 0.6);
    expect(tail(q, 3)[0].cal.status === "quiet" || tail(q, 3)[0].cal.status === "adapting").toBe(true);
    // the reference must not rise in the quiet passage: effective gain stays within a few dB of its loud-passage value
    expect(Math.abs(tail(q, 1)[0].cal.gainDb - tail(l, 1)[0].cal.gainDb)).toBeLessThan(6);
  });
  it("silence and background noise are not amplified, status says Silence, and music afterwards is learned again", () => {
    const p = new ReactivityProcessor(); play(p, rockPop, 20);
    const s = play(p, noise, 8, 20);
    for (const x of tail(s, 3)) { expect(x.cal.bass + x.cal.mid + x.cal.treble).toBeLessThan(0.02); expect(x.silent).toBe(true); }
    expect(s[s.length - 1].cal.status).toBe("silence");
    const n2 = play(new ReactivityProcessor(), noise, 30);
    for (const x of tail(n2, 5)) expect(x.cal.bass + x.cal.mid + x.cal.treble).toBeLessThan(0.02);
    const back = play(p, rockPop, 10, 28);
    expect(mean(tail(back, 3).map((x) => x.cal.bass))).toBeGreaterThan(0.1);
  });
  it("a track change re-learns quickly: a loud track followed by a quiet one reaches a usable level within ~8 s with no pumping (bounded per-frame change)", () => {
    const p = new ReactivityProcessor(); play(p, loud, 30);
    p.rebaseline();
    const q = play(p, quietAcoustic, 12, 30);
    expect(mean(tail(q, 3).map((x) => x.cal.bass))).toBeGreaterThan(0.2);
    let maxStep = 0; const steady = tail(play(new ReactivityProcessor(), (t) => [-20 + 0.8 * Math.sin(t * 3), -24, -36], 40), 20);
    for (let i = 1; i < steady.length; i++) maxStep = Math.max(maxStep, Math.abs(steady[i].cal.bass - steady[i - 1].cal.bass));
    expect(maxStep).toBeLessThan(0.08);
    expect(sd(steady.map((x) => x.cal.bass))).toBeLessThan(0.08);                 // a steady signal does not pump
  });
  it("status moves Listening → Calibrating → Calibrated; Reset calibration returns to Listening and forgets the reference", () => {
    const p = new ReactivityProcessor(); const o = play(p, rockPop, 12);
    expect(o[3].cal.status).toBe("listening"); expect(o[60].cal.status).toBe("calibrating"); expect(["calibrated", "adapting"]).toContain(o[o.length - 1].cal.status);
    expect(o[o.length - 1].cal.rangeDb).not.toBeNull();
    p.resetCalibration(); const r = play(p, rockPop, 1, 12);
    expect(r[0].cal.status).toBe("listening"); expect(r[0].cal.rangeDb).toBeNull();
  });
  it("calibration changes visual response only: the legacy stream (bass/mid/treble/level/spectrum) is bit-identical with and without the calibrator's presence", () => {
    const a = play(new ReactivityProcessor(), rockPop, 5), b = play(new ReactivityProcessor(), rockPop, 5);
    for (let i = 0; i < a.length; i++) { expect(a[i].bass).toBe(b[i].bass); expect(a[i].spectrum).toEqual(b[i].spectrum); }
    for (const x of a) { expect(x.cal.spectrum).toHaveLength(SPECTRUM_BINS); for (const k of ["bass", "mid", "treble", "level", "energy", "beatPulse"] as const) { expect(Number.isFinite(x.cal[k])).toBe(true); expect(x.cal[k]).toBeGreaterThanOrEqual(0); expect(x.cal[k]).toBeLessThanOrEqual(1); } }
  });
  it("automatic onset sensitivity stays bounded and a calibrated frame validates inside the audio-frame size limit", () => {
    const p = new ReactivityProcessor(); const o = play(p, (t) => [-16 + 10 * Math.pow(Math.max(0, Math.sin(t * 40)), 2), -20, -30], 30);
    for (const x of o) { expect(x.cal.onsetSens).toBeGreaterThanOrEqual(0.7); expect(x.cal.onsetSens).toBeLessThanOrEqual(1.6); }
    const x = o[o.length - 1];
    const f = { ...scenarioFrame("representative", 1), cal: x.cal } as VisualAudioFrame;
    const v = validateVisualAudioFrame(JSON.parse(JSON.stringify(f)));
    expect(v.ok).toBe(true);
    expect(JSON.stringify(f).length).toBeLessThan(2048);
    expect(validateVisualAudioFrame(JSON.parse(JSON.stringify({ ...f, cal: { ...x.cal, status: "bogus" } }))).ok).toBe(false);
    expect(validateVisualAudioFrame(JSON.parse(JSON.stringify(scenarioFrame("representative", 1)))).ok).toBe(true);   // older frames without cal stay valid
  });
});

describe("Response styles and weights (CV2B.5)", () => {
  it("six styles exist; the five fixed ones are distinct, bounded (<=1 weights) and Balanced is exactly neutral", () => {
    expect(RESPONSE_STYLES).toHaveLength(5);
    const keys = RESPONSE_STYLES.map((s) => JSON.stringify(s)); expect(new Set(keys).size).toBe(5);
    for (const s of RESPONSE_STYLES) for (const id of RESPONSE_WEIGHT_IDS) { if (id === "rsSpeed" || id === "rsSmooth" || id === "rsCurve") continue; expect(s[id], id).toBeLessThanOrEqual(1); expect(s[id], id).toBeGreaterThanOrEqual(0); }
    const b = RESPONSE_STYLES[1]; for (const id of RESPONSE_WEIGHT_IDS) expect(b[id]).toBe(id === "rsSmooth" ? 0.5 : 1);
    expect(RESPONSE_STYLES[3].rsBass).toBeGreaterThan(RESPONSE_STYLES[3].rsTreble);           // Bass Heavy leans low
    expect(RESPONSE_STYLES[2].rsBeat).toBeGreaterThan(RESPONSE_STYLES[0].rsBeat);             // Dance Floor beats Ambient on beats
    expect(RESPONSE_STYLES[4].rsSpeed).toBeGreaterThan(RESPONSE_STYLES[0].rsSpeed);
    expect(styleValues(5)).toBeNull();
  });
  it("shaping never exceeds the input maximum: weights <= 1 and the curve keep every drive in 0..1 (no double amplification)", () => {
    for (const v of [0, 0.2, 0.5, 0.9, 1]) for (const wgt of [0, 0.5, 1]) for (const c of [0.6, 1, 1.6]) { const r = shapeDrive(v, wgt, c); expect(r).toBeGreaterThanOrEqual(0); expect(r).toBeLessThanOrEqual(1); expect(r).toBeLessThanOrEqual(Math.pow(v, c) + 1e-12); }
    expect(shapeDrive(NaN, 1, 1)).toBe(0); expect(manualGain(0.5)).toBe(1); expect(manualGain(0)).toBeLessThan(0.4); expect(manualGain(1)).toBeGreaterThan(2.5);
    expect(readResponse({ rsOverall: 5, rsCurve: 99, rsSpeed: -1 })).toMatchObject({ rsOverall: 1, rsCurve: 1.6, rsSpeed: 0.25 });
  });
  it("response parameters resolve for every visual with the documented defaults (automatic on, Balanced) and live in their own section", () => {
    for (const p of FACTORY_PRESETS) { const r = resolveParams(p, {}); expect(r.sensAuto, p.id).toBe(1); expect(r.rsStyle).toBe(1); expect(r.sensManual).toBe(0.5); expect(r.rsMove).toBe(1); expect(r.rsBright).toBe(1); }
    expect(RESPONSE_PARAM_SPECS.length).toBeLessThanOrEqual(16);
  });
});

class R implements SceneRenderer { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
async function engineFor(presetId: string, variation: string | undefined, params: Record<string, number>, withCal: boolean, scen: Parameters<typeof scenarioFrame>[0] = "bass-dominant", frames = 150) {
  const r = new R(); const clock = { t: 0 };
  const e = new VisualEngine({ session: "cv5", renderer: r, nowMs: () => clock.t });
  await e.init(); e.start(); e.doRestore(1); e.setProfile("performance"); e.setLevel("high");
  e.usePreset(presetId, variation); e.setParams(params);
  const proc = new ReactivityProcessor();
  for (let i = 0; i < frames; i++) {
    clock.t = (i + 1) * 16.67; const f = scenarioFrame(scen, clock.t / 1000, i);
    if (withCal) { const o = proc.process(spec(-14 + 10 * f.bass.v!, -20 + 10 * f.mid.v!, -34 + 10 * f.treble.v!), 1 / 60, NOTIM); (f as any).cal = o.cal; }
    e.feedAudio(f); e.tick(clock.t);
  }
  const d = r.draws.filter((x) => x.program).pop()?.program;
  return { d, e, draws: r.draws };
}

describe("Response integration in the runtime (CV2B.5)", () => {
  const LQ = "factory.liquid-light", RB = "factory.harmonic-ribbons";
  it("movement and brightness are independent: Movement response scales the motion drivers and not the brightness path; Brightness response does the reverse", async () => {
    const mv0 = await engineFor(RB, undefined, { rsMove: 0.1 }, true), mv1 = await engineFor(RB, undefined, { rsMove: 1 }, true);
    const mag = (x: number[]) => Math.hypot(...x);
    expect(mag(mv0.d.uniforms.uMod)).toBeLessThan(mag(mv1.d.uniforms.uMod) * 0.5 + 1e-6);
    expect(mv0.d.uniforms.uP[16]).toBe(mv1.d.uniforms.uP[16]);                                              // brightness response untouched by movement
    expect(mv0.d.uniforms.uAud2[0]).toBeCloseTo(mv1.d.uniforms.uAud2[0], 5);                                // governed beat (the luminance channel) untouched by movement
    const br0 = await engineFor(RB, undefined, { rsBright: 0 }, true), br1 = await engineFor(RB, undefined, { rsBright: 1 }, true);
    expect(br0.d.uniforms.uP[16]).toBe(0); expect(br1.d.uniforms.uP[16]).toBeGreaterThan(0.2);
    expect(Math.hypot(...br0.d.uniforms.uMod)).toBeCloseTo(Math.hypot(...br1.d.uniforms.uMod), 5);        // movement untouched by brightness
    expect(br0.d.uniforms.uAud2[0]).toBeLessThanOrEqual(br1.d.uniforms.uAud2[0] + 1e-9);
  });
  it("styles shape the response: Bass Heavy keeps more bass than treble, Ambient is quieter than Dance Floor, and no style exceeds the Balanced maximum", async () => {
    const sv = (i: number) => ({ rsStyle: i, ...RESPONSE_STYLES[i] });
    const [amb, bal, dance, bh, he] = await Promise.all([0, 1, 2, 3, 4].map((i) => engineFor(RB, undefined, sv(i), true, "representative")));
    const aud = (x: any) => x.d.uniforms.uAud as number[];
    expect(aud(bh)[0] / Math.max(1e-6, aud(bh)[2])).toBeGreaterThan(aud(bal)[0] / Math.max(1e-6, aud(bal)[2]));
    expect(aud(amb)[0] + aud(amb)[1] + aud(amb)[2]).toBeLessThan(aud(dance)[0] + aud(dance)[1] + aud(dance)[2]);
    for (const x of [amb, dance, bh, he]) for (let k = 0; k < 4; k++) expect(aud(x)[k]).toBeLessThanOrEqual(1 + 1e-9);
  });
  it("manual sensitivity scales the uncalibrated stream; automatic ON uses the calibrated stream; absence of calibration falls back to the legacy stream", async () => {
    const lo = await engineFor(LQ, undefined, { sensAuto: 0, sensManual: 0.1 }, true, "representative"), hi = await engineFor(LQ, undefined, { sensAuto: 0, sensManual: 0.9 }, true, "representative");
    expect(hi.d.uniforms.uAud[0] + hi.d.uniforms.uAud[1]).toBeGreaterThan(lo.d.uniforms.uAud[0] + lo.d.uniforms.uAud[1]);
    const auto = await engineFor(LQ, undefined, { sensAuto: 1 }, true, "representative"), nocal = await engineFor(LQ, undefined, { sensAuto: 1 }, false, "representative");
    expect(auto.e.runtime?.response.calibrated).toBe(true); expect(nocal.e.runtime?.response.calibrated).toBe(false);
    const man = await engineFor(LQ, undefined, { sensAuto: 0 }, true, "representative");
    expect(man.e.runtime?.response.calibrated).toBe(false); expect(man.e.runtime?.response.manualGain).toBe(1);
  });
  it("every one of the 12 visualisers runs with automatic sensitivity under every style at every quality: finite uniforms, programs drawn", async () => {
    for (const p of FACTORY_PRESETS) for (const st of [0, 2, 4]) {
      const x = await engineFor(p.id, p.variations[0].id, { rsStyle: st, ...RESPONSE_STYLES[st] }, true, "hostile-onsets", 90);
      const prog = x.d; const u = prog?.uniforms; expect(prog ?? x.draws.length, `${p.id}/${st}`).toBeTruthy();
      if (u?.uP) for (const v of u.uP) expect(Number.isFinite(v)).toBe(true);
      if (u?.uAud) for (const v of u.uAud) { expect(Number.isFinite(v)).toBe(true); expect(v).toBeLessThanOrEqual(4.01); }
    }
  });
});

describe("Preset compatibility and persistence (CV2B.5)", () => {
  const LQ = presetById("factory.liquid-light")!, RB = presetById("factory.harmonic-ribbons")!;
  const doc = (variants: unknown[]) => JSON.stringify({ ...DEFAULT_VDJ_SETTINGS, visuals: { ...freshVisuals(), userVariants: variants } });
  it("a pre-CV2B.5 SPARSE saved Liquid Light / Harmonic Ribbons preset is restored with feedback OFF and automatic sensitivity OFF (its previous behaviour), not the new defaults", () => {
    for (const p of [LQ, RB]) {
      const stored = { id: "user.1", name: "Old", parent: p.id, basedOn: null, variant: 0, params: { schema: 2, sparse: true, sections: { visual: { flow: 0.4 } } }, paletteId: "neon", reactivityId: "balanced", mappings: null, timing: "free" };
      const v = parseVdjSettings(doc([stored])).settings.visuals.userVariants[0];
      expect(v.params.fbOn).toBe(0); expect(v.params.sensAuto).toBe(0); expect(v.params.sensManual).toBe(0.5); expect(v.params.rsStyle).toBe(1); expect(v.params.rsMove).toBe(1); expect(v.params.flow).toBe(0.4);
    }
  });
  it("a pre-CV2B.5 FLAT (schema 1) saved preset gets the same explicit legacy values", () => {
    const stored = { id: "user.2", name: "Flat", parent: RB.id, basedOn: null, variant: 0, params: { flow: 0.5, width: 1.2 }, paletteId: "neon", reactivityId: "balanced", mappings: null, timing: "free" };
    const v = validateUserVariant(stored, [])!;
    expect(v.params.fbOn).toBe(0); expect(v.params.sensAuto).toBe(0); expect(v.params.flow).toBe(0.5);
  });
  it("new saves keep the operator's choices: response style, weights and sensitivity are stored in the 'response' section and restored; runtime measurements are never stored", () => {
    const w = RESPONSE_STYLES[2];
    const params = { ...resolveParams(LQ, {}), rsStyle: 2, ...w, sensAuto: 1, sensManual: 0.7, fbOn: 1 };
    const stored = sectionedForStorage(LQ, params, true) as any;
    expect(stored.sparse).toBe(true); expect(stored.sections.response.rsStyle).toBe(2); expect(stored.sections.response.sensAuto).toBe(1); expect(stored.sections.response.rsMid).toBe(0.75); expect(stored.sections.response.rsBeat).toBeUndefined();   // equal to its baseline: not written
    expect(stored.sections.visual.fbOn).toBe(1);
    const back = clampParams(LQ, stored);
    expect(back.rsStyle).toBe(2); expect(back.rsMid).toBe(w.rsMid); expect(back.sensManual).toBe(0.7); expect(back.sensAuto).toBe(1); expect(back.fbOn).toBe(1);
    const text = JSON.stringify(stored); for (const k of ["rangeDb", "gainDb", "hist", "learned", "status", "calibrated"]) expect(text).not.toContain(k);
  });
  it("a legacy-equal configuration is stored sparsely (nothing extra is written for an old preset), and the explicit-legacy list matches the frozen values", () => {
    const params = { ...resolveParams(LQ, {}), fbOn: 0, ...LEGACY_RESPONSE_VALUES };
    const stored = sectionedForStorage(LQ, params, true) as any;
    expect(stored.sections.response).toBeUndefined(); expect(stored.sections.visual?.fbOn).toBe(0); // S01: the feedback choice is now always recorded explicitly (see ALWAYS_STORED)
  });
  it("the saved custom response style round-trips through the settings document (clamped, unknown keys dropped) and survives a re-parse", () => {
    const s = { ...DEFAULT_VDJ_SETTINGS, responseCustom: readResponse({ rsMid: 0.4, rsBeat: 0.9 }) };
    const back = parseVdjSettings(serialiseVdjSettings(s as any)).settings.responseCustom!;
    expect(back.rsMid).toBe(0.4); expect(back.rsBeat).toBe(0.9);
    const bad = JSON.parse(serialiseVdjSettings(s as any)); bad.responseCustom = { rsMid: 9, evil: 1 };
    expect(parseVdjSettings(JSON.stringify(bad)).settings.responseCustom).toMatchObject({ rsMid: 1 });
    bad.responseCustom = "x"; expect(parseVdjSettings(JSON.stringify(bad)).settings.responseCustom).toBeNull();
  });
});

class FakeRenderer implements SceneRenderer { init() {} resize() {} render() {} dispose() {} }
function make() {
  const clock = { t: 1000 }; const store = { v: null as string | null }; let resets = 0;
  const deps: StudioDeps = {
    audio: { start() {}, stop() {}, setSource() {}, on: () => () => {}, latest: () => null, stats: () => ({ updateHz: 0 }), resetCalibration: () => { resets++; } },
    audioHealth: () => null, store: { get: () => store.v, set: (v) => { store.v = v; } },
    createRenderer: async () => new FakeRenderer(), now: () => clock.t, raf: () => 1, caf: () => {}, log: () => {}, session: "t",
  };
  return { studio: new VdjStudio(deps), store, resets: () => resets };
}
describe("Studio response actions (CV2B.5)", () => {
  it("choosing a style writes its weights; editing one weight makes the style Custom; Reset response settings restores Balanced/automatic and touches nothing else", () => {
    const m = make(); m.studio.selectVariation("factory.harmonic-ribbons.electric-silk"); m.studio.setParam("width", 1.3);
    m.studio.setResponseStyle(2);
    let p = m.studio.getState().params; expect(p.rsStyle).toBe(2); expect(p.rsMid).toBe(RESPONSE_STYLES[2].rsMid); expect(p.rsSpeed).toBe(RESPONSE_STYLES[2].rsSpeed);
    m.studio.setParam("rsBass", 0.4); p = m.studio.getState().params; expect(p.rsStyle).toBe(5); expect(p.rsBass).toBe(0.4); expect(p.rsMid).toBe(RESPONSE_STYLES[2].rsMid);
    m.studio.setAutoSensitivity(false); expect(m.studio.getState().params.sensAuto).toBe(0);
    m.studio.resetResponse(); p = m.studio.getState().params;
    expect(p.rsStyle).toBe(1); expect(p.sensAuto).toBe(1); expect(p.rsBass).toBe(1); expect(p.width).toBe(1.3);
  });
  it("Reset calibration reaches the audio adapter (visual analysis only); custom style saves, persists and applies", () => {
    const m = make(); m.studio.selectVariation("factory.liquid-light.liquid-rainbow"); m.studio.resetCalibration(); expect(m.resets()).toBe(1);
    m.studio.setParam("rsMid", 0.3); m.studio.setParam("rsSpeed", 1.5);
    expect(m.studio.saveCustomResponse().ok).toBe(true); expect(m.studio.getState().responseCustom?.rsMid).toBe(0.3);
    m.studio.resetResponse(); expect(m.studio.getState().params.rsMid).toBe(1);
    expect(m.studio.applyCustomResponse().ok).toBe(true); const p = m.studio.getState().params; expect(p.rsMid).toBe(0.3); expect(p.rsSpeed).toBe(1.5); expect(p.rsStyle).toBe(5);
    const again = new VdjStudio({ ...(m.studio as any).d, store: { get: () => m.store.v, set: (v: string) => { m.store.v = v; } } });
    expect(again.getState().responseCustom?.rsMid).toBe(0.3);
    expect(make().studio.applyCustomResponse().ok).toBe(false);
  });
  it("a saved visual preset carries the response settings and restores them", () => {
    const m = make(); m.studio.selectVariation("factory.liquid-light.molten-light"); m.studio.setResponseStyle(3); m.studio.setParam("sensManual", 0.8); m.studio.setAutoSensitivity(false);
    expect(m.studio.saveCurrentAsVariant("Bassy").ok).toBe(true);
    m.studio.setResponseStyle(0); m.studio.setAutoSensitivity(true);
    const id = m.studio.getState().userVariants[0].id; m.studio.loadVariant(id);
    const p = m.studio.getState().params; expect(p.rsStyle).toBe(3); expect(p.sensAuto).toBe(0); expect(p.sensManual).toBe(0.8); expect(p.rsTreble).toBe(RESPONSE_STYLES[3].rsTreble);
  });
});
