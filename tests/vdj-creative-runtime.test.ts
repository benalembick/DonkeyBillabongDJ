import { describe, expect, it } from "vitest";
import { VisualEngine, type SceneRenderer } from "../src/vdj/engine/engine";
import { scenarioFrame, type ScenarioId } from "../src/vdj/audio/syntheticFrame";
import { presetById } from "../src/vdj/presets/registry";

class R implements SceneRenderer { draws: any[] = []; init() {} resize() {} dispose() {} render(d: any) { this.draws.push(d); } onContextLost() {} onContextRestored() {} }
async function rig(id: string, params: Record<string, number>, seconds = 3, sc: ScenarioId = "representative") {
  const r = new R(); const clock = { t: 0 }; const e = new VisualEngine({ session: "cr", renderer: r, nowMs: () => clock.t });
  await e.init(); e.start(); e.doRestore(1); e.setProfile("performance"); e.usePreset(id, presetById(id)!.variations[0].id); e.setParams(params);
  const last = () => r.draws.filter((x) => x.program).pop().program.uniforms;
  const run = (s: number, from = 0) => { for (let i = 0; i < s * 60; i++) { clock.t += 1000 / 60; e.feedAudio(scenarioFrame(sc, clock.t / 1000, from + i)); e.tick(clock.t); } };
  run(seconds); return { e, last, run, r };
}
const MAG = "factory.magnetic-universe";
describe("Magnetic Universe creative evolution reaches the renderer (regression: parameters must not be silently dropped)", () => {
  it("formation, strength, colour and accent values arrive as uniforms", async () => {
    const off = await rig(MAG, {}), on = await rig(MAG, { formation: 4, formAmt: 0.8, colOn: 1, colMode: 3, colSpeed: 3, waveOn: 1, waveType: 2, waveAmt: 2, waveCool: 0.3 }, 12, "beat-events");
    expect(off.last().uForm[3]).toBeGreaterThan(0.99); expect(off.last().uForm[1]).toBe(0);   // the default is the free field: formation 0, nothing is gathered
    const u = on.last(); expect(u.uForm[1]).toBe(4); expect(u.uForm[3]).toBeCloseTo(0.8, 5); expect(Math.abs(u.uFxB[0])).toBeGreaterThan(0.001); expect(u.uFxB[3]).toBe(1);
    let sawAccent = false; for (let i = 0; i < 600 && !sawAccent; i++) { on.run(0.05, 1000 + i); sawAccent = on.last().uFxA[1] > 0.05; } expect(sawAccent).toBe(true);
  });
  it("Hold keeps the formation, Continuous changes it without a beat grid, Next advances", async () => {
    const held = await rig(MAG, { formation: 2, formAuto: 2, formSecs: 5, formLock: 1, formMorph: 1 }, 14, "silence"); expect(held.last().uForm[1]).toBe(2);
    const cont = await rig(MAG, { formation: 2, formAuto: 2, formSecs: 5, formMorph: 1 }, 14, "silence"); expect(cont.last().uForm[1]).not.toBe(2);
    const nx = await rig(MAG, { formation: 2 }, 1, "silence"); nx.e.setParams({ formNext: 1 }); nx.run(7, 100); expect(nx.last().uForm[1]).toBe(3);
  });
  it("colour lock holds the hue; camera and formation seeds are independent", async () => {
    const a = await rig(MAG, { colOn: 1, colMode: 3, colSpeed: 3, formation: 3 }, 6, "silence"); const h1 = a.last().uFxB[0]; a.e.setParams({ colLock: 1 }); a.run(0.2, 500); const h2 = a.last().uFxB[0]; a.run(5, 900); expect(a.last().uFxB[0]).toBeCloseTo(h2, 6); expect(h2).toBeGreaterThan(h1 - 0.01);
    const s1 = await rig(MAG, { camSeed: 7, evoSeed: 7, formation: 3, camMode: 3 }, 4, "silence"), s2 = await rig(MAG, { camSeed: 7, evoSeed: 400, formation: 3, camMode: 3 }, 4, "silence"), s3 = await rig(MAG, { camSeed: 400, evoSeed: 7, formation: 3, camMode: 3 }, 4, "silence");
    expect(s2.last().uFxB[2]).not.toBeCloseTo(s1.last().uFxB[2], 3);   // the formation seed reaches the formation
    expect(s2.last().uCamA.slice(0, 3)).toEqual(s1.last().uCamA.slice(0, 3));   // ...without moving the camera
    expect(s3.last().uFxB[2]).toBeCloseTo(s1.last().uFxB[2], 6);       // the camera seed does not change the formation
  });
});

// ── Final cinematic creative refinement (CR1–CR4): every new control must reach the renderer, stay bounded and persist ──
import { WarpBank, DEMO_CONFIGS } from "../src/vdj/presets/creative";
import { paramSection, SECTION_CAPS } from "../src/vdj/presets/library";
const ORG = "factory.electric-organism", COS = "factory.cosmic-drift";
describe("CR1 Electric Organism node, energy and thickness controls reach uCen", () => {
  it("node, pulse, flow and thickness settings arrive in their slots (no overlap with the formation and accent slots)", async () => {
    const a = await rig(ORG, { nodeOn: 1, nodeSize: 2, nodeDensity: 0.9, nodePlace: 3, pulseOn: 1, pulseDir: 2, pulseSpeed: 2, flowAmt: 0.6, coreThick: 0.4, thickVar: 0.7, tipTaper: 0.5, thickMusic: 1.5 }, 2, "silence");
    const c = a.last().uCen;
    expect(c.length).toBe(64); expect(c[31]).toBe(1); expect(c[32]).toBe(2); expect(c[36]).toBe(3); expect(c[39]).toBe(1); expect(c[44]).toBe(2); expect(c[40]).toBe(2); expect(c[46]).toBeCloseTo(0.6, 5); expect(c[48]).toBeCloseTo(0.4, 5); expect(c[52]).toBeCloseTo(0.7, 5); expect(c[53]).toBeCloseTo(0.5, 5); expect(c[54]).toBeCloseTo(1.5, 5);
    expect(c[33]).toBeGreaterThan(0); expect(c[33]).toBeLessThanOrEqual(0.9);   // effective density follows the quality level and never exceeds the request
    const d = await rig(ORG, {}, 2, "silence").then((r) => r.last().uCen); expect(d[31]).toBe(0); expect(d[39]).toBe(0); expect(d[46]).toBe(0); expect(d[52]).toBe(0); expect(d[53]).toBeCloseTo(0.8, 5);   // defaults leave the earlier look unchanged
  });
});
describe("CR2 Cosmic Drift star trails and warp", () => {
  it("trail settings reach uTrail and are zero when off; formations shorten the streaks", async () => {
    const off = await rig(COS, { camMode: 3 }, 3), on = await rig(COS, { camMode: 3, trailOn: 1, trailLen: 1.2, trailThick: 2, trailTaper: 0.3, trailDepth: 0.9, trailInt: 1.3 }, 5);
    expect(off.last().uTrail[0]).toBe(0); expect(off.last().uTrailB[2]).toBe(0);
    const u = on.last(); expect(u.uTrail[0]).toBeGreaterThan(0); expect(u.uTrail[0]).toBeLessThanOrEqual(1.4); expect(u.uTrail[1]).toBe(2); expect(u.uTrail[3]).toBeCloseTo(0.9, 5); expect(u.uTrailB[0]).toBeCloseTo(1.3, 5); expect(u.uTrailB[2]).toBe(1);
    const form = await rig(COS, { camMode: 3, trailOn: 1, trailLen: 1.2, formation: 3, formMorph: 1 }, 5); expect(form.last().uTrail[0]).toBeLessThan(u.uTrail[0]);
  });
  it("warp is bounded between 1 and 4, absent when off, smooth, and never touches playback", () => {
    const w = new WarpBank(); let prev = 1, maxStep = 0, maxF = 1;
    for (let i = 0; i < 1200; i++) { const r = w.step({ dt: 1 / 60, on: true, pulses: true, amount: 2, musical: 2, accel: 1, decel: 1, durS: 2, coolS: 1, beat: i % 30 === 0 ? 1 : 0.1, level: 1, motion: 1 }); maxStep = Math.max(maxStep, Math.abs(r.factor - prev)); prev = r.factor; maxF = Math.max(maxF, r.factor); expect(r.factor).toBeGreaterThanOrEqual(1); expect(r.factor).toBeLessThanOrEqual(4); }
    expect(maxF).toBeGreaterThan(2); expect(maxStep).toBeLessThan(0.1);
    const off = new WarpBank(); for (let i = 0; i < 300; i++) expect(off.step({ dt: 1 / 60, on: false, pulses: true, amount: 2, musical: 2, accel: 1, decel: 1, durS: 2, coolS: 1, beat: 1, level: 1, motion: 1 }).factor).toBe(1);
  });
});
describe("CR3 Magnetic Universe field, ring, energy and centre controls reach the shader", () => {
  it("uMagA..uMagE carry the settings; ring count is bounded; automatic complexity glides", async () => {
    const a = await rig(MAG, { fieldDens: 0.9, fieldSpace: 1.4, fieldVar: 0.5, ringCount: 12, ringSpace: 1.2, ringIncl: 0.6, ringIndep: 1, ringSpeedVar: 0.7, enOn: 1, enStr: 1.1, enSpeed: 2, enLen: 0.6, enFreq: 1.5, enDir: 2, cenN: 4, cenSep: 1.5, cenInter: 1, cenMove: 1, cenBal: -0.5 }, 2, "silence").then((r) => r.last());
    expect(a.uMagA[0]).toBeCloseTo(0.9, 5); expect(a.uMagA[3]).toBe(12); expect(a.uMagB[0]).toBeCloseTo(1.2, 5); expect(a.uMagB[2]).toBeGreaterThan(0.5); expect(a.uMagC[0]).toBeCloseTo(1.1, 5); expect(a.uMagD[0]).toBe(2); expect(a.uMagD[2]).toBe(4); expect(a.uMagE[2]).toBeCloseTo(-0.5, 5);
    const d = await rig(MAG, {}, 2, "silence").then((r) => r.last()); expect(d.uMagC[0]).toBe(0); expect(d.uMagB[2]).toBe(0); expect(d.uMagB[3]).toBe(1);   // off by default; full complexity when automatic complexity is off
    const m = await rig(MAG, { cxAuto: 1, cxMin: 0.2, cxMax: 1 }, 1, "silence"); let prev = m.last().uMagB[3], step = 0; for (let i = 0; i < 400; i++) { m.run(1 / 60, 3000 + i); const v = m.last().uMagB[3]; step = Math.max(step, Math.abs(v - prev)); prev = v; } expect(step).toBeLessThan(0.02);
  });
});
describe("CR4 demonstrations and persistence", () => {
  it("six stable demonstrations use only real parameters inside their ranges", () => {
    expect(DEMO_CONFIGS.map((d) => d.id)).toEqual(["demo.cosmic-geometric", "demo.cosmic-deep-space", "demo.magnetic-symphony", "demo.magnetic-storm", "demo.organism-network", "demo.organism-evolution"]);
    for (const d of DEMO_CONFIGS) { const p = presetById(d.presetId)!; for (const [k, v] of Object.entries(d.params)) { const s = p.params.find((q) => q.id === k); expect(s, `${d.id}.${k}`).toBeTruthy(); expect(v, `${d.id}.${k}`).toBeGreaterThanOrEqual(s!.min); expect(v, `${d.id}.${k}`).toBeLessThanOrEqual(s!.max); } expect(d.sees.length + d.music.length + d.features.length + d.controls.length).toBeGreaterThan(80); }
  });
  it("new groups persist in existing sections with spare capacity (schema 2 unchanged)", () => {
    for (const [id, ids] of [[ORG, ["nodeOn", "pulseOn", "thickVar"]], [COS, ["trailOn", "warpOn"]], [MAG, ["fieldDens", "ringCount", "enOn"]]] as const) { const p = presetById(id)!; for (const k of ids) expect(["organic", "evolution"]).toContain(paramSection(p, k)); }
    expect(SECTION_CAPS.organic + SECTION_CAPS.evolution + SECTION_CAPS.visual + SECTION_CAPS.camera + SECTION_CAPS.global + SECTION_CAPS.response).toBe(224);
    const mag = presetById(MAG)!; expect(mag.params.filter((q) => paramSection(mag, q.id) === "organic").length).toBeLessThanOrEqual(SECTION_CAPS.organic);
  });
});
