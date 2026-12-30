import { describe, expect, it } from "vitest";
import { SHOW_TEMPLATES, ShowRunner, ShowStore, emptyShow, eventsBetween, prepareShow, sanitiseShow, sceneAt, validateShow, type ShowHost, type VisualShow } from "../src/vdj/show/visualShow";

const ctx = (live = true, have: string[] = ["s1", "s2", "s3"]) => ({ live, hasScene: (id: string) => have.includes(id) });
function showWith(scenes: [string, number][], extra: Partial<VisualShow> = {}): VisualShow {
  const s = emptyShow("T"); s.durMs = 60_000;
  s.tracks[0].clips = scenes.map(([ref, t], i) => ({ id: `c${i}`, kind: "scene" as const, t, dur: 5000, label: `S${i}`, ref })); return { ...s, ...extra };
}
function host() { const calls: string[] = []; let bo = false; const h: ShowHost = { prepareScene: (id) => calls.push(`prep:${id}`), takePrepared: () => calls.push("take"), trigger: (t) => calls.push(`trig:${t}`), blackoutActive: () => bo, say: () => {} }; return { h, calls, setBo: (v: boolean) => { bo = v; } }; }

describe("show validation + snapshot", () => {
  it("accepts a valid show and produces a frozen, time-ordered snapshot", () => {
    const r = prepareShow(showWith([["s2", 10_000], ["s1", 2000]]), ctx());
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.snapshot.events.map((e) => e.t)).toEqual([2000, 10_000]);
    expect(Object.isFrozen(r.snapshot)).toBe(true); expect(Object.isFrozen(r.snapshot.events)).toBe(true);
  });
  it("is isolated from later edits to the source show", () => {
    const sh = showWith([["s1", 1000]]); const r = prepareShow(sh, ctx()); if (!r.ok) throw new Error("x");
    sh.tracks[0].clips[0].t = 9000; sh.tracks[0].clips.push({ id: "z", kind: "scene", t: 20, dur: 1, label: "z", ref: "s2" });
    expect(r.snapshot.events.length).toBe(1); expect(r.snapshot.events[0].t).toBe(1000);
  });
  it("refuses missing scenes, unassigned scenes in live and sub-334ms scene changes", () => {
    expect(prepareShow(showWith([["gone", 1000]]), ctx()).ok).toBe(false);
    expect(prepareShow(showWith([[null as unknown as string, 1000]]), ctx(true)).ok).toBe(false);
    expect(prepareShow(showWith([[null as unknown as string, 1000]]), ctx(false)).ok).toBe(true);
    const fast = prepareShow(showWith([["s1", 1000], ["s2", 1200]]), ctx()); expect(fast.ok).toBe(false);
    expect(validateShow(showWith([["s1", 1000], ["s2", 2000]]), ctx()).some((i) => i.level === "warning")).toBe(true);
  });
  it("sanitises hostile documents", () => {
    expect(sanitiseShow({ v: 2 })).toBeNull(); expect(sanitiseShow(null)).toBeNull();
    const s = sanitiseShow({ v: 1, id: "../x", name: "<b>x</b>".repeat(50), durMs: 1e15, tracks: [{ clips: [{ kind: "scene", t: -5, dur: 1e12, ref: "a b" }, 7, null] }], markers: [{ t: "x" }] })!;
    expect(s.durMs).toBeLessThanOrEqual(4 * 3600_000); expect(s.id).toMatch(/^[A-Za-z0-9._:~-]+$/); expect(s.name).not.toMatch(/[<>]/);
    expect(s.tracks[0].clips[0].t).toBe(0); expect(s.tracks[0].clips[0].ref).toBeNull();
  });
  it("every template validates in preview and round-trips through sanitise", () => {
    expect(SHOW_TEMPLATES.length).toBe(8);
    for (const t of SHOW_TEMPLATES) { const sh = t.build(); expect(prepareShow(sh, ctx(false)).ok, t.name).toBe(true); expect(sanitiseShow(JSON.parse(JSON.stringify(sh)))?.tracks[0].clips.length).toBe(sh.tracks[0].clips.length); }
  });
});

describe("show runner", () => {
  const snap = (s: VisualShow) => { const r = prepareShow(s, ctx()); if (!r.ok) throw new Error(JSON.stringify(r.issues)); return r.snapshot; };
  it("eventsBetween is half-open so nothing fires twice", () => {
    const s = snap(showWith([["s1", 1000], ["s2", 3000]]));
    expect(eventsBetween(s, 0, 1000).length).toBe(1); expect(eventsBetween(s, 1000, 2000).length).toBe(0); expect(eventsBetween(s, 0, 5000).length).toBe(2);
  });
  it("live takes scenes, preview only prepares", () => {
    for (const mode of ["live", "preview"] as const) {
      let now = 0; const { h, calls } = host(); const r = new ShowRunner(h, () => now); r.load(snap(showWith([["s1", 100]])), mode); r.play();
      for (let i = 0; i < 20; i++) { now += 20; r.tick(); }
      expect(calls.includes("prep:s1")).toBe(true); expect(calls.includes("take")).toBe(mode === "live");
    }
  });
  it("never takes a scene while blackout is on and never releases it", () => {
    let now = 0; const { h, calls, setBo } = host(); setBo(true); const r = new ShowRunner(h, () => now); r.load(snap(showWith([["s1", 100]])), "live"); r.play();
    for (let i = 0; i < 20; i++) { now += 20; r.tick(); }
    expect(calls).not.toContain("take"); expect(r.state().log.join(" ")).toMatch(/blackout/);
  });
  it("holds at a hold marker until Go, and a stalled tab cannot make the show jump", () => {
    let now = 0; const { h, calls } = host(); const sh = showWith([["s1", 100], ["s2", 2000]]); sh.markers = [{ id: "m1", t: 1000, name: "Hold", hold: true }];
    const r = new ShowRunner(h, () => now); r.load(snap(sh), "live"); r.play();
    now += 5000; r.tick(); expect(r.state().pos).toBeLessThanOrEqual(250);      // stall clamp
    for (let i = 0; i < 60; i++) { now += 50; r.tick(); }
    expect(r.state().heldAt).toBe("Hold"); expect(calls).not.toContain("prep:s2");
    r.go(); for (let i = 0; i < 60; i++) { now += 50; r.tick(); } expect(calls).toContain("prep:s2");
  });
  it("seek chases the scene that should be on air and does not replay older events", () => {
    const { h, calls } = host(); const s = snap(showWith([["s1", 1000], ["s2", 5000], ["s3", 9000]]));
    expect(sceneAt(s, 6000)?.sceneId).toBe("s2"); expect(sceneAt(s, 500)).toBeNull();
    const r = new ShowRunner(h, () => 0); r.load(s, "live"); r.seek(6000); expect(calls).toEqual(["prep:s2", "take"]);
  });
  it("stop returns to edit and a finished show reports ended", () => {
    let now = 0; const { h } = host(); const sh = showWith([["s1", 100]]); sh.durMs = 1000; const r = new ShowRunner(h, () => now); r.load(snap(sh), "preview"); r.play();
    for (let i = 0; i < 60; i++) { now += 50; r.tick(); } expect(r.state().ended).toBe(true); r.stop(); expect(r.state().mode).toBe("edit");
  });
});

describe("show store", () => {
  it("persists, duplicates with fresh ids, and survives corrupt storage", () => {
    const mem: Record<string, string> = {}; const st = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; } };
    const a = new ShowStore(st); const s = a.save(emptyShow("A"))!; const d = a.duplicate(s.id)!; expect(d.id).not.toBe(s.id);
    expect(new ShowStore(st).list().length).toBe(2);
    mem["dbdj.visualshows.v1"] = "{{{"; expect(new ShowStore(st).list()).toEqual([]);
  });
});

describe("show runner at t = 0", () => {
  it("fires events placed exactly at 0 on the first tick, once", () => {
    let now = 0; const { h, calls } = host(); const r = new ShowRunner(h, () => now);
    const p = prepareShow(showWith([["s1", 0]]), ctx()); if (!p.ok) throw new Error("x"); r.load(p.snapshot, "live"); r.play();
    for (let i = 0; i < 10; i++) { now += 30; r.tick(); }
    expect(calls.filter((c) => c === "prep:s1").length).toBe(1);
  });
});
