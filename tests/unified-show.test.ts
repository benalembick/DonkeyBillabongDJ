import { describe, expect, it } from "vitest";
import { emptyShow, prepareShow, resizeClip, sanitiseShow, ShowRunner, snapMs, splitClip, validateShow, type ShowClip, type ShowHost, type VisualShow, type LxEvent } from "../src/vdj/show/visualShow";
import { applyLx, lxHas, type ShowLxDeps } from "../src/unified/showHost";

const clip = (o: Partial<ShowClip> & { kind: ShowClip["kind"] }): ShowClip => ({ id: "c" + Math.random().toString(36).slice(2, 8), t: 0, dur: 4000, label: o.kind, ref: "x", ...o });
const showWith = (...cs: ShowClip[]): VisualShow => { const s = emptyShow("T"); s.tracks[0].clips = cs; return s; };
const ctx = (live = true, has = true) => ({ live, hasScene: () => true, has: () => has });

describe("Unified clip kinds", () => {
  it("round-trip through sanitise; unknown kinds fall back; values and transitions are bounded", () => {
    const s = sanitiseShow(showWith(clip({ kind: "intensity", value: 9, ref: "g1" }), clip({ kind: "uscene", tr: { kind: "dissolve", ms: 99999 } }), { ...clip({ kind: "scene" }), kind: "bogus" as never, tr: { kind: "evil" as never, ms: 1 } }))!;
    const [a, b, c] = s.tracks[0].clips; expect(a.value).toBe(1); expect(b.tr).toEqual({ kind: "dissolve", ms: 3000 }); expect(c.kind).toBe("scene"); expect(c.tr).toBeUndefined();
  });
  it("lighting clips need an assignment live, and a target that exists", () => {
    expect(validateShow(showWith(clip({ kind: "lscene", ref: null })), ctx(true)).some((i) => i.level === "error")).toBe(true);
    expect(validateShow(showWith(clip({ kind: "lscene", ref: null })), ctx(false)).every((i) => i.level !== "error")).toBe(true);
    expect(validateShow(showWith(clip({ kind: "palette" })), ctx(true, false)).some((i) => /no longer exists/.test(i.message))).toBe(true);
  });
  it("scene-change and intensity flash-rate gaps are enforced", () => {
    expect(validateShow(showWith(clip({ kind: "uscene", t: 0 }), clip({ kind: "lscene", t: 200 })), ctx()).some((i) => /apart/.test(i.message) && i.level === "error")).toBe(true);
    expect(validateShow(showWith(clip({ kind: "intensity", ref: "g", t: 0 }), clip({ kind: "intensity", ref: "g", t: 100 })), ctx()).some((i) => /Intensity/.test(i.message) && i.level === "error")).toBe(true);
    expect(validateShow(showWith(clip({ kind: "intensity", ref: "g", t: 0 }), clip({ kind: "intensity", ref: "h", t: 100 })), ctx()).some((i) => /Intensity/.test(i.message))).toBe(false);
  });
});

describe("prepared immutable execution and runner", () => {
  const mkHost = () => { const log: string[] = []; const h: ShowHost = { prepareScene: (id) => log.push("prep:" + id), takePrepared: () => log.push("take"), trigger: () => {}, blackoutActive: () => bo.on, say: () => {}, lx: (e: LxEvent, m) => { log.push(`lx:${e.op}:${e.ref}:${m}`); return "ok"; }, transition: (tr) => log.push("tr:" + (tr ? tr.kind : "-")) }; return { h, log }; };
  const bo = { on: false };
  it("freezes the snapshot: later edits change nothing", () => {
    const sh = showWith(clip({ kind: "uscene", ref: "u1", t: 1000 })); const r = prepareShow(sh, ctx()); if (!r.ok) throw new Error("x");
    sh.tracks[0].clips[0].ref = "changed"; expect((r.snapshot.events[0] as LxEvent).ref).toBe("u1"); expect(Object.isFrozen(r.snapshot.events[0])).toBe(true);
  });
  it("runs scene, combined and lighting clips in time order with per-clip transitions around the take", () => {
    let t = 0; const { h, log } = mkHost(); const run = new ShowRunner(h, () => t);
    const sh = showWith(clip({ kind: "scene", ref: "s1", t: 0, tr: { kind: "dissolve", ms: 800 } }), clip({ kind: "uscene", ref: "u1", t: 1000 }), clip({ kind: "intensity", ref: "g", value: 0.4, t: 2000 }));
    const r = prepareShow(sh, ctx()); if (!r.ok) throw new Error("x"); run.load(r.snapshot, "live"); run.play(); for (let k = 0; k < 150; k++) { t += 30; run.tick(); }
    expect(log).toEqual(["prep:s1", "tr:dissolve", "take", "tr:-", "lx:uscene:u1:live", "lx:intensity:g:live"]);
  });
  it("a blackout holds lighting clips and the show never releases it", () => {
    let t = 0; bo.on = true; const { h, log } = mkHost(); const run = new ShowRunner(h, () => t);
    const r = prepareShow(showWith(clip({ kind: "lscene", ref: "l1", t: 0 })), ctx()); if (!r.ok) throw new Error("x"); run.load(r.snapshot, "live"); run.play(); for (let k = 0; k < 10; k++) { t += 30; run.tick(); }
    expect(log).toEqual([]); expect(run.state().log.join(" ")).toMatch(/blackout/); bo.on = false;
  });
  it("a seek chases the last combined scene so lights match the picture", () => {
    let t = 0; const { h, log } = mkHost(); const run = new ShowRunner(h, () => t);
    const r = prepareShow(showWith(clip({ kind: "uscene", ref: "u1", t: 1000 }), clip({ kind: "uscene", ref: "u2", t: 5000 })), ctx()); if (!r.ok) throw new Error("x"); run.load(r.snapshot, "live"); run.seek(7000, true);
    expect(log).toEqual(["lx:uscene:u2:live"]);
  });
});

describe("editing helpers", () => {
  it("snaps to the beat grid and to 100 ms without a tempo", () => {
    expect(snapMs(1130, { bpm: 120, bt: 0 }, 1, true)).toBe(1000); expect(snapMs(1260, { bpm: 120, bt: 0 }, 1, true)).toBe(1500); expect(snapMs(1260, { bpm: 120, bt: 0 }, 4, true)).toBe(2000);
    expect(snapMs(1234, null, 1, true)).toBe(1200); expect(snapMs(1234, { bpm: 120, bt: 0 }, 1, false)).toBe(1200);
  });
  it("trims from either edge and never below 100 ms; split makes two adjacent clips", () => {
    const sh = showWith(clip({ kind: "lscene", id: "a", t: 1000, dur: 4000 })); resizeClip(sh, "a", "start", 2000); expect(sh.tracks[0].clips[0]).toMatchObject({ t: 2000, dur: 3000 });
    resizeClip(sh, "a", "end", 2010); expect(sh.tracks[0].clips[0].dur).toBe(100); resizeClip(sh, "a", "end", 6000); expect(sh.tracks[0].clips[0].dur).toBe(4000);
    const id = splitClip(sh, "a", 4000)!; const [x, y] = sh.tracks[0].clips; expect(x.t + x.dur).toBe(y.t); expect(y.id).toBe(id); expect(x.dur + y.dur).toBe(4000); expect(splitClip(sh, "a", 2010)).toBeNull();
  });
});

describe("applyLx (lighting host)", () => {
  const deps = (o: { armed?: boolean; movers?: string[] } = {}) => {
    const calls: string[] = []; const d: ShowLxDeps = {
      unified: { takeCoordinated: (id) => { calls.push("take:" + id); return ["taken"]; }, recallScene: (id, m) => { calls.push(`${m}:${id}`); return []; }, hasScene: (id) => id === "u1", usePalette: (id) => calls.push("pal:" + id), hasPalette: (id) => id === "p1" },
      lx: { fixtures: () => [{ id: "a", type: "par" }, { id: "m", type: "moving-head" }, { id: "z", type: "laser" }], groups: () => [{ id: "g", name: "G", fixtureIds: ["a"] }], scenes: () => [{ id: "l1", slot: 4, name: "L" }], effectPresets: () => [{ id: "e1", name: "E", type: "pulse" }, { id: "mv", name: "M", type: "circle" }],
        launchScene: (n) => { calls.push("scene:" + n); return null; }, automate: (p) => { calls.push(`auto:${p.fixtureIds.join(",")}:${p.effectPreset}`); return null; }, setGroupLevel: (g, v) => { calls.push(`lvl:${g}:${v}`); return null; },
        moveReason: (id) => ((o.movers ?? []).includes(id) ? null : "Not calibrated"), isMovement: (t) => t === "circle", isArmed: () => !!o.armed },
    }; return { d, calls };
  };
  const ev = (op: LxEvent["op"], ref: string, value = 1): LxEvent => ({ t: 0, kind: "lx", op, clipId: "c", ref, value, fadeMs: 0, label: "L" });
  it("references are checked per kind (movement vs non-movement presets are distinct)", () => {
    const { d } = deps(); expect(lxHas(d, "uscene", "u1")).toBe(true); expect(lxHas(d, "leffect", "e1")).toBe(true); expect(lxHas(d, "leffect", "mv")).toBe(false); expect(lxHas(d, "move", "mv")).toBe(true); expect(lxHas(d, "intensity", "g")).toBe(true);
  });
  it("live runs through the lighting layer; lasers are never targeted", () => {
    const { d, calls } = deps(); applyLx(d, ev("lscene", "l1"), "live"); applyLx(d, ev("leffect", "e1"), "live"); applyLx(d, ev("intensity", "g", 0.5), "live"); applyLx(d, ev("palette", "p1"), "live");
    expect(calls).toEqual(["scene:4", "auto:a,m:e1", "lvl:g:0.5", "pal:p1"]);
  });
  it("movement runs only on calibrated heads, else does nothing and says so", () => {
    const a = deps({ movers: ["m"] }); applyLx(a.d, ev("move", "mv"), "live"); expect(a.calls).toEqual(["auto:m:mv"]);
    const b = deps(); expect(applyLx(b.d, ev("move", "mv"), "live")).toMatch(/no calibrated/); expect(b.calls).toEqual([]);
  });
  it("rehearsal prepares the visual only for combined clips and never drives an armed output", () => {
    const a = deps(); applyLx(a.d, ev("uscene", "u1"), "preview"); expect(a.calls).toEqual(["prepare:u1"]);
    const b = deps({ armed: true }); expect(applyLx(b.d, ev("lscene", "l1"), "preview")).toMatch(/ARMED/); expect(b.calls).toEqual([]);
    const c = deps(); applyLx(c.d, ev("lscene", "l1"), "preview"); expect(c.calls).toEqual(["scene:4"]);   // disarmed: shows on the Virtual Stage
  });
});
