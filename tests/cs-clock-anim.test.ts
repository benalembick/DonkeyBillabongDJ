import { describe, expect, it } from "vitest";
import { ClockFollower, VisualClock, beatsAt, validateClock } from "../src/vdj/layers/visualClock";
import { ease, EASE_IDS } from "../src/vdj/layers/easing";
import { ANIM_PROPS, applyAnim, emptyAnim, evalAnim, moveKey, neighbourKey, quantisePos, removeKey, sanitiseAnim, upsertKey, type LayerAnim } from "../src/vdj/layers/animation";
import { makeLayer, validateComposition, emptyComposition, addLayer, type Layer } from "../src/vdj/layers/types";
import { slideAtTime } from "../src/vdj/layers/slideshow";
import { keyPixel } from "../src/vdj/layers/chroma";
import { resolveTokens } from "../src/vdj/layers/textTemplate";
import { svgToPoints, hitShape } from "../src/vdj/layers/shapes";

let T = 0; const now = () => T; const ORIGIN = 1_000_000;

describe("visual clock", () => {
  it("runs, pauses, seeks and changes rate against a monotonic source", () => {
    T = 0; const c = new VisualClock(now, ORIGIN);
    expect(c.pos()).toBe(0); c.play(); T = 1000; expect(c.pos()).toBe(1000);
    c.pause(); T = 5000; expect(c.pos()).toBe(1000); c.seek(250); expect(c.pos()).toBe(250);
    c.setRate(2); c.play(); T = 5500; expect(c.pos()).toBe(1250);
    c.stop(); expect(c.pos()).toBe(0);
  });
  it("follower tracks the owner within the update interval and slews small drift", () => {
    T = 0; const o = new VisualClock(now, ORIGIN); const f = new ClockFollower(now, ORIGIN);
    o.play(); f.apply(o.state());
    for (let i = 0; i < 50; i++) { T += 100; f.apply(o.state()); expect(Math.abs(f.pos() - o.pos())).toBeLessThan(2); }
    expect(f.stats().hardSets).toBe(1);                       // only the first update was a hard set
    T += 100; const s = o.state(); s.pos += 20; f.apply(s);   // 20 ms of owner jump → slewed, not snapped
    expect(f.stats().slews).toBeGreaterThan(40);
  });
  it("hard-sets on large drift, pause and reconnection, and reports stale when silent", () => {
    T = 0; const o = new VisualClock(now, ORIGIN); const f = new ClockFollower(now, ORIGIN);
    o.play(); f.apply(o.state()); T = 10_000; f.apply(o.state()); expect(Math.abs(f.pos() - o.pos())).toBeLessThan(2);
    o.pause(); f.apply(o.state()); T += 5000; expect(f.pos()).toBe(o.pos());
    expect(f.stats().stale).toBe(true);
    o.seek(123456); f.apply(o.state()); expect(f.pos()).toBe(123456);
  });
  it("ignores malformed and out-of-order updates", () => {
    T = 0; const o = new VisualClock(now, ORIGIN); const f = new ClockFollower(now, ORIGIN);
    expect(f.apply({ v: 2 })).toBe(false); expect(f.apply(null)).toBe(false); expect(validateClock({ v: 1, seq: 1, run: true, rate: 99, pos: 5, ts: 1, mono: 1, on: 0, anchors: { "bad id!": { at: 0, idx: 0, tIn: 0 } } })!.rate).toBe(4);
    o.play(); const a = o.state(); o.seek(500); const b = o.state(); expect(f.apply(b)).toBe(true); expect(f.apply(a)).toBe(false);
  });
  it("anchors are bounded and pruned; tempo yields beats", () => {
    T = 0; const o = new VisualClock(now, ORIGIN); for (let i = 0; i < 50; i++) o.anchor(`l${i}`, { at: i });
    expect(Object.keys(o.state().anchors).length).toBeLessThanOrEqual(32);
    o.keepOnly(new Set(["l49"])); expect(Object.keys(o.state().anchors)).toEqual(["l49"]);
    o.setTempo(120, 0); expect(beatsAt(o.tempo, 500)).toBeCloseTo(1, 6); expect(beatsAt({ bpm: 0, bt: 0 }, 500)).toBeNull();
  });
});

describe("easing", () => {
  it("every curve starts at 0, ends at 1 (except step start) and is bounded", () => {
    for (const id of EASE_IDS) { expect(ease(id, 0, [0.25, 0.1, 0.25, 1])).toBeCloseTo(0, 2); expect(ease(id, 1, [0.25, 0.1, 0.25, 1])).toBeCloseTo(1, 2); for (let p = 0; p <= 1; p += 0.05) { const y = ease(id, p, [0.2, -2, 0.8, 9]); expect(y).toBeGreaterThanOrEqual(-0.36); expect(y).toBeLessThanOrEqual(1.36); } }
  });
  it("monotonic eases are monotonic", () => { for (const id of ["in-quad", "out-cubic", "inout-sine", "in-expo"] as const) { let p0 = -1; for (let p = 0; p <= 1; p += 0.05) { const y = ease(id, p); expect(y).toBeGreaterThanOrEqual(p0 - 1e-9); p0 = y; } } });
});

describe("animation", () => {
  const view = (pos: number, extra: Partial<{ on: number; bpm: number; bt: number; anchors: Record<string, { at: number; idx: number; tIn: number }> }> = {}) => ({ mono: pos, pos, run: true, rate: 1, on: 0, bpm: 0, bt: 0, anchors: {}, ...extra });
  const fade: LayerAnim = emptyAnim({ dur: 1000, tracks: [{ id: "t", prop: "opacity", keys: [{ t: 0, v: 0, ease: "linear" }, { t: 1000, v: 1, ease: "linear" }] }] });
  it("interpolates, holds and resets", () => {
    expect(evalAnim(fade, view(500), undefined)!.num.opacity).toBeCloseTo(0.5, 6);
    expect(evalAnim(fade, view(5000), undefined)!.num.opacity).toBe(1);
    expect(evalAnim({ ...fade, hold: "reset" }, view(5000), undefined)).toBeNull();
  });
  it("loops, ping-pongs and counts repeats", () => {
    const loop = { ...fade, loop: "loop" as const }; expect(evalAnim(loop, view(1500), undefined)!.num.opacity).toBeCloseTo(0.5, 6);
    const pp = { ...fade, loop: "pingpong" as const }; expect(evalAnim(pp, view(1500), undefined)!.num.opacity).toBeCloseTo(0.5, 6); expect(evalAnim(pp, view(1250), undefined)!.num.opacity).toBeCloseTo(0.75, 6);
    const two = { ...fade, loop: "loop" as const, repeat: 2, hold: "reset" as const }; expect(evalAnim(two, view(2500), undefined)).toBeNull();
  });
  it("a triggered animation waits for its anchor; delay holds the first values", () => {
    const manual = { ...fade, trigger: "manual" as const };
    expect(evalAnim(manual, view(9000), undefined)!.num.opacity).toBe(0);
    expect(evalAnim(manual, view(9500), { at: 9000, idx: 0, tIn: 0 })!.num.opacity).toBeCloseTo(0.5, 6);
    expect(evalAnim({ ...fade, delay: 500 }, view(300), undefined)!.num.opacity).toBe(0);
  });
  it("beat units follow tempo, with a manual fallback", () => {
    const a = emptyAnim({ units: "beats", dur: 4, tracks: [{ id: "t", prop: "scale", keys: [{ t: 0, v: 1, ease: "linear" }, { t: 4, v: 2, ease: "linear" }] }] });
    expect(evalAnim(a, view(1000, { bpm: 120 }), undefined)!.num.scale).toBeCloseTo(1.5, 6);   // 2 beats at 120 bpm
    expect(evalAnim(a, view(1000), undefined)!.num.scale).toBeCloseTo(1.5, 6);                 // fallback 120
    expect(quantisePos({ bpm: 120, bt: 0 }, 120, "beat")).toBe(500);
    expect(quantisePos({ bpm: 120, bt: 0 }, 120, "bar")).toBe(2000);
  });
  it("very fast loops are slowed so beat/animation timing cannot be used to strobe", () => {
    const strobe = emptyAnim({ dur: 100, loop: "loop", tracks: [{ id: "t", prop: "opacity", keys: [{ t: 0, v: 0, ease: "linear" }, { t: 100, v: 1, ease: "linear" }] }] });
    // 100 ms cycle would be 10 Hz; the evaluator stretches it to ≥ 333 ms, so at t=100 it is only ~30 % through
    expect(evalAnim(strobe, view(100), undefined)!.num.opacity).toBeLessThan(0.4);
  });
  it("sanitises untrusted data and clamps values to the property range", () => {
    const a = sanitiseAnim({ dur: 1e12, loop: "evil", tracks: [{ prop: "opacity", keys: [{ t: -5, v: 99, ease: "nope" }, { t: 10, v: -9 }] }, { prop: "__proto__", keys: [] }, { prop: "opacity", keys: [{ t: 0, v: 0 }] }] })!;
    expect(a.loop).toBe("once"); expect(a.dur).toBeLessThanOrEqual(3_600_000); expect(a.tracks).toHaveLength(1);
    expect(a.tracks[0].keys.every((k) => k.v >= ANIM_PROPS.opacity.lo && k.v <= ANIM_PROPS.opacity.hi)).toBe(true);
  });
  it("edits keyframes", () => {
    let a = emptyAnim(); a = upsertKey(a, "x", { t: 0, v: 0.2, ease: "linear" }); a = upsertKey(a, "x", { t: 1000, v: 0.8, ease: "out-cubic" }); a = upsertKey(a, "x", { t: 1000, v: 0.7, ease: "linear" });
    expect(a.tracks[0].keys).toHaveLength(2); expect(a.tracks[0].keys[1].v).toBe(0.7);
    expect(neighbourKey(a, 0, 1)).toBe(1000); expect(neighbourKey(a, 1000, -1)).toBe(0);
    a = moveKey(a, "x", 1000, 1500); expect(a.tracks[0].keys[1].t).toBe(1500); a = removeKey(removeKey(a, "x", 0), "x", 1500); expect(a.tracks).toHaveLength(0);
  });
  it("precedence: keyframes replace static values; the layer is copied, not mutated", () => {
    const l = makeLayer("text", { opacity: 0.3 }) as Layer; const r = applyAnim(l, { num: { opacity: 0.9, scale: 2, brightness: 1.1, size: 0.2, reveal: 0.5, hue: 30 }, col: { color: "#112233" } });
    expect(r.layer.opacity).toBe(0.9); expect(r.layer.transform.scale).toBe(2); expect(r.layer.fx.brightness).toBe(1.1); expect((r.layer as { size: number }).size).toBe(0.2); expect((r.layer as { color: string }).color).toBe("#112233");
    expect(r.hue).toBe(30); expect(r.reveal).toBe(0.5); expect(l.opacity).toBe(0.3);
  });
  it("round-trips through composition validation and old compositions are unaffected", () => {
    let c = emptyComposition(); const t = makeLayer("shape", { anim: fade }) as Layer; c = addLayer(c, t);
    const v = validateComposition(JSON.parse(JSON.stringify(c))); expect(v.ok).toBe(true); if (v.ok) { expect(v.comp.layers[1].anim?.tracks[0].prop).toBe("opacity"); expect(v.comp.layers[0].anim).toBeUndefined(); }
  });
});

describe("slideshow clock", () => {
  const show = makeLayer("slideshow", { items: [{ assetId: "a", kind: "image", durationMs: 2000 }, { assetId: "b", kind: "image", durationMs: 2000 }, { assetId: "c", kind: "image", durationMs: 2000 }], repeat: true }) as Extract<Layer, { kind: "slideshow" }>;
  it("position is a pure function of elapsed time", () => {
    expect(slideAtTime(show, 0, 0, 0).idx).toBe(0); expect(slideAtTime(show, 0, 0, 2500)).toMatchObject({ idx: 1, tIn: 500 });
    expect(slideAtTime(show, 0, 0, 6500)).toMatchObject({ idx: 0, tIn: 500 });       // wrapped
    expect(slideAtTime(show, 1, 500, 100)).toMatchObject({ idx: 1, tIn: 600 });
    expect(slideAtTime({ ...show, playing: false }, 1, 500, 99999)).toMatchObject({ idx: 1, tIn: 500 });
    expect(slideAtTime({ ...show, repeat: false }, 0, 0, 99999)).toMatchObject({ idx: 2, done: true });
  });
  it("two windows given the same clock agree exactly", () => { for (const ms of [0, 1999, 2000, 12345, 86_400_000]) expect(slideAtTime(show, 0, 0, ms)).toEqual(slideAtTime(show, 0, 0, ms)); });
});

describe("chroma, shapes, text", () => {
  const k = { key: "#00ff00", tolerance: 0.35, softness: 0.12, spill: 0.5, invert: false };
  it("keys green and blue screens but keeps skin and red", () => {
    expect(keyPixel(0, 1, 0, 1, k)[3]).toBe(0); expect(keyPixel(0.1, 0.7, 0.1, 1, { ...k, tolerance: 0.6 })[3]).toBe(0);            // dark green still keys (luminance independent)
    expect(keyPixel(0.9, 0.6, 0.5, 1, k)[3]).toBe(1); expect(keyPixel(1, 0, 0, 1, k)[3]).toBe(1);
    expect(keyPixel(0, 0, 1, 1, { ...k, key: "#0000ff" })[3]).toBe(0); expect(keyPixel(0, 1, 0, 1, { ...k, invert: true })[3]).toBe(1);
  });
  it("tokens come from an allow-list, missing values are safe, nothing executes", () => {
    expect(resolveTokens("{artist} — {track|Unknown}", { artist: "A" })).toBe("A — Unknown");
    expect(resolveTokens("x{constructor}{__proto__}{process}y", {})).toBe("xy");
    expect(resolveTokens("{track}", { track: "a\u0007b" })).toBe("ab");
  });
  it("svg import accepts simple geometry and rejects active content", () => {
    const ok = svgToPoints('<svg><polygon points="0,0 10,0 5,10"/></svg>'); expect(ok.ok).toBe(true); if (ok.ok) expect(ok.pts.length).toBe(3);
    expect(svgToPoints('<svg><script>alert(1)</script><path d="M0 0L1 1"/></svg>').ok).toBe(false);
    expect(svgToPoints('<svg onload="x()"><path d="M0 0L1 1"/></svg>').ok).toBe(false);
    expect(svgToPoints('<svg><image href="http://evil/x.png"/></svg>').ok).toBe(false);
    const p = svgToPoints('<svg><path d="M0 0 L10 0 L10 10 Z"/></svg>'); expect(p.ok).toBe(true);
  });
  it("hit-tests shapes", () => {
    const s = makeLayer("shape", { shape: "circle" }) as Extract<Layer, { kind: "shape" }>; expect(hitShape(s, 0, 0)).toBe(true); expect(hitShape(s, 0.45, 0.45)).toBe(false);
    const t = { ...s, shape: "triangle" as const }; expect(hitShape(t, 0, 0.3)).toBe(true); expect(hitShape(t, -0.45, -0.4)).toBe(false);
  });
});

describe("animation anchors survive the clock", () => {
  it("accepts and round-trips the '#a' animation anchor key", () => {
    const c = new VisualClock();
    c.anchor("lay1#a", { at: 100, idx: 1, tIn: 500 });
    expect(c.anchorOf("lay1#a")).toEqual({ at: 100, idx: 1, tIn: 500 });
    const back = validateClock(JSON.parse(JSON.stringify(c.state())));
    expect(back?.anchors["lay1#a"]?.tIn).toBe(500);
  });
});
