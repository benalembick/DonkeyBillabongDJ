/** LS6: live laser performance service + Launchpad laser actions/profile. Simulated clocks; nothing emits. */
import { describe, expect, it } from "vitest";
import { LaserPerformance, type PerfDeps, type Quantise } from "../src/laser/performance";
import { effectPresets } from "../src/laser/effects/presets";
import type { EffectDoc } from "../src/laser/effects/model";
import type { EvalState } from "../src/laser/effects/evaluator";
import { PadActionRegistry, DEFAULT_COLOURS } from "../src/controllers/launchpad/registry";
import { registerLaserActions } from "../src/controllers/launchpad/laserActions";
import { factoryProfileList, PROFILE_IDS } from "../src/controllers/launchpad/profiles";
import { LaserLiveDriver } from "../src/laser/liveOutput";
import { DmxEngine, LAYER_LASER } from "../src/lighting/DmxEngine";
import { PES_MULTI_ID } from "../src/laser/pes";

const presets = Object.fromEntries(effectPresets(0).map((p) => [p.id, p.doc]));
const ids = Object.keys(presets);

function rig(q: Quantise = "off") {
  const t = { now: 100, bpm: 120, beat: 0, hasClock: true };
  const outputs: { st: EvalState | null; physical: boolean }[] = [];
  let saved: unknown = null;
  const deps: PerfDeps = {
    effect: (id) => (presets[id] as EffectDoc) ?? null,
    now: () => t.now,
    clock: () => (t.hasClock ? { bpm: t.bpm, beat: t.beat } : null),
    output: (st, physical) => outputs.push({ st, physical }),
    load: () => (saved as never) ?? { quantise: q },
    save: (v) => { saved = v; },
  };
  const perf = new LaserPerformance(deps, 1e9); // huge tick: tests drive tick() themselves
  /** advance wall clock and beat together. */
  const adv = (sec: number) => { t.now += sec; t.beat += sec * t.bpm / 60; };
  return { perf, t, adv, outputs, saved: () => saved };
}

describe("LS6 performance service", () => {
  it("hold: active while held, gone on release; empty slot refuses", () => {
    const { perf } = rig(); perf.assign(0, ids[0]);
    expect(perf.trigger(1, "hold")).toBe(false);
    expect(perf.trigger(0, "hold")).toBe(true);
    expect(perf.status().active).toEqual([0]); expect(perf.status().overriding).toBe(true);
    expect(perf.current()).not.toBeNull();
    perf.release(0);
    expect(perf.status().active).toEqual([]); expect(perf.current()).toBeNull(); expect(perf.status().overriding).toBe(false);
  });
  it("latch toggles; newest trigger wins; effects are never merged", () => {
    const { perf } = rig(); perf.assign(0, ids[0]); perf.assign(1, ids[1]);
    perf.trigger(0, "latch"); expect(perf.status().active).toEqual([0]);
    perf.trigger(1, "latch"); expect(perf.status().active).toEqual([0, 1]);
    perf.trigger(0, "latch"); expect(perf.status().active).toEqual([1]);
    perf.stopAll(); expect(perf.status().active).toEqual([]);
  });
  it("blackout overrides everything (hold and latch) and stop clears it", () => {
    const { perf } = rig(); perf.assign(0, ids[0]); perf.trigger(0, "latch");
    perf.blackout(true); expect(perf.current()?.params.blackout).toBe(true); perf.blackout(false); expect(perf.current()?.params.blackout).not.toBe(true);
    perf.toggleBlackout(); expect(perf.status().blackout).toBe(true); perf.stopAll(); expect(perf.status().blackout).toBe(false);
  });
  it("quantise: a trigger waits for the next beat / bar and only then becomes active", () => {
    const { perf, adv, t } = rig("beat"); perf.assign(0, ids[0]);
    adv(0.1); // 0.2 beats in
    perf.trigger(0, "latch");
    expect(perf.status().pending).toEqual([0]); expect(perf.status().active).toEqual([]);
    adv(0.3); perf.current(); expect(perf.status().pending).toEqual([0]); // 0.8 beats: not yet
    adv(0.15); perf.current(); expect(perf.status().active).toEqual([0]); expect(perf.status().pending).toEqual([]);
    perf.stopAll(); perf.setQuantise("bar"); t.beat = 1.5;
    perf.trigger(0, "latch");
    adv(1.0); perf.current(); expect(perf.status().active).toEqual([]); // beat 3.5: waiting for beat 4
    adv(0.6); perf.current(); expect(perf.status().active).toEqual([0]);
  });
  it("a held pad released before its quantised start never fires; without a clock triggers start at once", () => {
    const { perf, adv, t } = rig("bar"); perf.assign(0, ids[0]); adv(0.1);
    perf.trigger(0, "hold"); perf.release(0); adv(3); perf.current(); expect(perf.status().active).toEqual([]);
    t.hasClock = false; perf.trigger(0, "hold"); expect(perf.status().active).toEqual([0]);
  });
  it("assignments and quantise persist", () => {
    const { perf, saved } = rig(); perf.assign(3, ids[2]); perf.setQuantise("bar");
    expect(saved()).toMatchObject({ quantise: "bar" }); expect((saved() as { slots: unknown[] }).slots[3]).toBe(ids[2]);
  });
  it("physical output is a separate switch: default off, only setPhysical turns it on, pads/triggers never do", () => {
    const { perf, outputs } = rig(); perf.assign(0, ids[0]);
    expect(perf.status().physical).toBe(false);
    perf.trigger(0, "hold"); perf.tick();
    expect(outputs.every((o) => o.physical === false)).toBe(true);
    perf.release(0); perf.releaseHolds(); perf.stopAll(); perf.toggleBlackout();
    expect(perf.status().physical).toBe(false);
    perf.setPhysical(true); perf.trigger(0, "hold"); perf.tick();
    expect(outputs.at(-1)?.physical).toBe(true);
  });
  it("a controller going away ends its holds but not latches or the physical switch", () => {
    const { perf } = rig(); perf.assign(0, ids[0]); perf.assign(1, ids[1]); perf.setPhysical(true);
    perf.trigger(0, "hold"); perf.trigger(1, "latch"); perf.blackout(true);
    perf.releaseHolds();
    expect(perf.status().active).toEqual([1]); expect(perf.status().blackout).toBe(false); expect(perf.status().physical).toBe(true);
  });
  it("recording → an editable show with one time clip per segment; overlaps use extra lanes", () => {
    const { perf, adv } = rig(); perf.assign(0, ids[0]); perf.assign(1, ids[1]);
    perf.startRecording();
    adv(1); perf.trigger(0, "hold"); adv(2); perf.trigger(1, "hold"); adv(1); perf.release(0); adv(1); perf.release(1);
    adv(0.5); expect(perf.stopRecording()).toHaveLength(2);
    const show = perf.toShow("x", "Rec", 120, 5)!;
    expect(show.clips).toHaveLength(2);
    expect(show.clips.every((c) => c.unit === "time")).toBe(true);
    expect(show.clips[0].start).toBeCloseTo(1); expect(show.clips[0].duration).toBeCloseTo(3);
    expect(show.clips[1].start).toBeCloseTo(3); expect(show.lanes.length).toBe(2); // overlapped 3–4 s → second lane
    expect(perf.toShow("x", "Empty", null, 1)).not.toBeNull();
  });
  it("stopping with nothing recorded returns no show", () => {
    const { perf } = rig(); perf.startRecording(); perf.stopRecording(); expect(perf.toShow("x", "E", null, 1)).toBeNull();
  });
});

describe("LS6 live driver override", () => {
  it("timer-driven writes are skipped while a performance owns the laser layer", async () => {
    const e = new DmxEngine();
    const d = new LaserLiveDriver({ engine: e, isArmed: () => true, getConfig: () => ({ fixtures: [{ id: "L", universe: 1, address: 1, channelCount: 9, defId: PES_MULTI_ID }] }) }, 5);
    const st = { params: { pattern: "", colour: "#ff0000", rotation: 0, flipH: false, flipV: false, posH: 0, posV: 0, size: 0.8, zoom: 0.5, patternAnim: 1, blackout: false }, pattern: null, activeLayers: [], warnings: [], local: 0, phase: 0, beat: 0 } as unknown as EvalState;
    d.setOverride(true); d.start(() => st);
    e.setChannels(LAYER_LASER, 1, [[1, 7]]);
    await new Promise((r) => setTimeout(r, 40));
    expect(e.getLayerValue(LAYER_LASER, 1, 1)).toBe(7); // the timer did not overwrite
    d.setOverride(false);
    await new Promise((r) => setTimeout(r, 40));
    expect(e.getLayerValue(LAYER_LASER, 1, 1)).toBe(96);
    d.stop();
  });
});

describe("LS6 Launchpad laser actions and profile", () => {
  const reg = new PadActionRegistry(); registerLaserActions(reg);
  it("registers the five actions", () => { expect(reg.list().map((a) => a.id).sort()).toEqual(["laser.blackout", "laser.quantise", "laser.record", "laser.slot", "laser.stop"]); });
  it("the factory profile uses only registered actions with valid params", () => {
    const p = factoryProfileList().find((x) => x.id === PROFILE_IDS.laserPerformance)!;
    expect(p).toBeTruthy();
    const env = { deckCount: 4, profileIds: [], commandIds: new Set<string>() };
    for (const a of [...p.banks[0].pads, ...p.banks[0].side]) {
      if (!a) continue;
      const def = reg.get(a.action)!; expect(def, a.action).toBeTruthy();
      expect(reg.validateParams(def, a.params, env)).toEqual([]);
    }
  });
  it("pad press/release reaches the service; actions never enable physical output", () => {
    const { perf } = rig(); perf.assign(0, ids[0]);
    const host = { laser: perf } as never;
    const ctx = (action: string, params: Record<string, string | number>) => ({ host, nav: {} as never, params: reg.resolveParams(reg.get(action)!, params), colours: DEFAULT_COLOURS, colour: null });
    reg.get("laser.slot")!.press(ctx("laser.slot", { slot: 1, mode: "hold" })); expect(perf.status().active).toEqual([0]);
    reg.get("laser.slot")!.release!(ctx("laser.slot", { slot: 1, mode: "hold" })); expect(perf.status().active).toEqual([]);
    expect(reg.get("laser.slot")!.availability(ctx("laser.slot", { slot: 2 }))).toMatch(/no effect/);
    reg.get("laser.blackout")!.press(ctx("laser.blackout", { mode: "latch" })); expect(perf.status().blackout).toBe(true);
    reg.get("laser.stop")!.press(ctx("laser.stop", {})); expect(perf.status().blackout).toBe(false);
    reg.get("laser.record")!.press(ctx("laser.record", {})); expect(perf.recording).toBe(true);
    reg.get("laser.quantise")!.press(ctx("laser.quantise", {})); expect(perf.status().quantise).toBe("beat");
    expect(perf.status().physical).toBe(false);
  });
});
