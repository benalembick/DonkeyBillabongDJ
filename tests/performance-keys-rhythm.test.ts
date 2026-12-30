import { describe, expect, it } from "vitest";
import { PerformanceKeys } from "../src/performance-keys";
import type { NoteEvent } from "../src/performance-keys";
import { DEFAULT_RHYTHM, LOOKAHEAD_MS, RhythmEngine, sanitiseRhythm, type ClockReading, type GeneratedNote, type RhythmConfig } from "../src/performance-keys/rhythm/engine";
import { arpSequence, DIVISION_BEATS, DIVISIONS, FACTORY_PATTERNS, mulberry, patternById, sanitisePattern, STYLES, toneToPitch } from "../src/performance-keys/rhythm/patterns";

/** Fake world: wall time t (ms) and a deck whose beat position follows it. */
function world(opts: { bpm?: number; beat0?: number } = {}) {
  const w = { t: 1000, bpm: opts.bpm ?? 120, beat: opts.beat0 ?? 0.1, playing: true, reliable: true, deck: 0 as number | null, notes: [] as (GeneratedNote & { at: number; beatAt: number })[] };
  const clock = (): ClockReading => ({ beats: w.beat, bpm: w.bpm, playing: w.playing, reliable: w.reliable, deck: w.deck });
  const eng = new RhythmEngine({ clock, now: () => w.t, seed: 1, play: (n) => w.notes.push({ ...n, at: w.t + n.delayMs, beatAt: w.beat + (n.delayMs * w.bpm) / 60000 }) });
  /** Advance wall time in 15 ms ticks, moving the deck's beat as a playing deck would. */
  const run = (ms: number) => { for (let e = 0; e < ms; e += 15) { w.t += 15; if (w.playing) w.beat += (15 * w.bpm) / 60000; eng.pump(); } };
  return { w, eng, run };
}
const cfg = (e: RhythmEngine, p: Partial<RhythmConfig>) => e.update(p);
const MAJ = [60, 64, 67];

describe("patterns and styles", () => {
  it("subdivisions have the right lengths, triplets included", () => {
    expect(DIVISION_BEATS).toMatchObject({ "1/1": 4, "1/2": 2, "1/4": 1, "1/8": 0.5, "1/16": 0.25, "1/32": 0.125 });
    expect(DIVISION_BEATS["1/8T"] * 3).toBeCloseTo(1); expect(DIVISION_BEATS["1/4T"] * 3).toBeCloseTo(2); expect(DIVISION_BEATS["1/16T"] * 6).toBeCloseTo(1);
    expect(DIVISIONS.length).toBe(9);
  });
  it("every factory pattern and style is valid and every style's parts exist", () => {
    for (const p of FACTORY_PATTERNS) { expect(p.steps.length).toBeGreaterThan(0); expect(sanitisePattern(p)).not.toBeNull(); expect(p.steps.some((s) => !s.rest)).toBe(true); }
    expect(STYLES.map((s) => s.id)).toEqual(["house", "disco", "trance", "dance", "pop", "funk", "rock", "ambient", "cinematic", "buildup", "breakdown"]);
    for (const st of STYLES) for (const part of st.parts) expect(patternById(part.pattern)).toBeDefined();
  });
  it("arpeggio orderings", () => {
    const flat = (m: Parameters<typeof arpSequence>[0], n: number, o = 1) => arpSequence(m, n, o).map((x) => x.join("+")).join(",");
    expect(flat("up", 3)).toBe("0,1,2"); expect(flat("down", 3)).toBe("2,1,0"); expect(flat("updown", 3)).toBe("0,1,2,1"); expect(flat("downup", 3)).toBe("2,1,0,1");
    expect(flat("chord", 3)).toBe("0+1+2"); expect(flat("up", 3, 2)).toBe("0,1,2,3,4,5"); expect(flat("played", 2)).toBe("0,1");
    expect(flat("octaves", 3, 2)).toBe("0,3,6,3");
    expect(flat("updown", 1)).toBe("0"); expect(flat("updown", 2)).toBe("0,1");
  });
  it("tone indices wrap upward by octaves and down for negatives", () => {
    expect(toneToPitch(MAJ, 0, 0)).toBe(60); expect(toneToPitch(MAJ, 3, 0)).toBe(72); expect(toneToPitch(MAJ, 4, 1)).toBe(88); expect(toneToPitch(MAJ, -1, 0)).toBe(55);
  });
  it("hostile pattern data is cleaned, not trusted", () => {
    expect(sanitisePattern(null)).toBeNull(); expect(sanitisePattern({ id: "a", name: "b", steps: [] })).toBeNull();
    const p = sanitisePattern({ id: "a", name: "b", division: "bad", swing: 99, steps: [{ tones: [999, "x", 2], vel: 5, gate: -1, prob: 7, oct: 40 }] })!;
    expect(p.division).toBe("1/8"); expect(p.swing).toBe(1); expect(p.steps[0]).toMatchObject({ tones: [24, 2], vel: 1, gate: 0.05, prob: 1, oct: 3 });
  });
  it("random is deterministic for a seed", () => { const a = mulberry(5), b = mulberry(5); expect([a(), a(), a()]).toEqual([b(), b(), b()]); });
  it("config sanitising never lets a saved config start sounding or break", () => {
    const c = sanitiseRhythm({ mode: "nope", quantise: 5, manualBpm: 9999, arpOctaves: 99, ranges: [{ low: 1, high: 2, styleId: "nope" }], custom: [1, null] }, sanitisePattern);
    expect(c.mode).toBe("off"); expect(c.manualBpm).toBe(220); expect(c.arpOctaves).toBe(4); expect(c.ranges).toEqual([]); expect(c.custom).toEqual([]);
  });
});

describe("arpeggiator on the beat", () => {
  it("steps through held notes on 16ths, aligned to the grid, each once", () => {
    const { w, eng, run } = world({ beat0: 0.1 });
    cfg(eng, { mode: "arp", arpMode: "up", arpDivision: "1/16", startAt: "step" });
    eng.press("k1", 1, 60, MAJ, 100);
    run(1500);
    const first = w.notes[0]!;
    expect(first.pitches).toEqual([60]);
    expect(Math.abs((first.beatAt * 4) % 1) < 1e-6 || Math.abs((first.beatAt * 4) % 1 - 1) < 1e-6).toBe(true); // lands on a 16th line
    expect(w.notes.slice(0, 6).map((n) => n.pitches[0])).toEqual([60, 64, 67, 60, 64, 67]);
    const gaps = w.notes.slice(1).map((n, i) => n.at - w.notes[i]!.at);
    for (const g of gaps) expect(Math.abs(g - 125)).toBeLessThan(2); // 16ths at 120 BPM
    expect(new Set(w.notes.map((n) => n.beatAt.toFixed(4))).size).toBe(w.notes.length); // no duplicate steps
  });
  it("gate length sets the note length and swing delays every second step", () => {
    const { w, eng, run } = world({ beat0: 0.1 });
    cfg(eng, { mode: "arp", arpDivision: "1/8", arpGate: 0.5, arpSwing: 1, startAt: "step" });
    eng.press("k", 1, 60, MAJ, 100); run(2200);
    expect(w.notes[0]!.durMs).toBeCloseTo(0.5 * 250, 0);
    const g = w.notes.slice(1, 6).map((n, i) => n.at - w.notes[i + 1 - 1]!.at);
    expect(g[0]).toBeGreaterThan(g[1]!); // odd step arrives late, the next gap is short
    expect(g[0]! + g[1]!).toBeCloseTo(500, -1);
  });
  it("modes: down, up-down, chord repeat, octaves", () => {
    const seq = (mode: RhythmConfig["arpMode"], oct = 1, ms = 3000) => { const { w, eng, run } = world(); cfg(eng, { mode: "arp", arpMode: mode, arpOctaves: oct, startAt: "step", arpDivision: "1/16" }); eng.press("k", 1, 60, MAJ, 100); run(ms); return w.notes.map((n) => n.pitches.join("+")); };
    expect(seq("down").slice(0, 3)).toEqual(["67", "64", "60"]);
    expect(seq("updown").slice(0, 4)).toEqual(["60", "64", "67", "64"]);
    expect(seq("chord").slice(0, 2)).toEqual(["60+64+67", "60+64+67"]);
    expect(seq("up", 2).slice(0, 6)).toEqual(["60", "64", "67", "72", "76", "79"]);
  });
  it("random stays inside the held notes and the octave range", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "arp", arpMode: "random", arpOctaves: 2, startAt: "step" }); eng.press("k", 1, 60, MAJ, 100); run(4000);
    const ok = new Set([60, 64, 67, 72, 76, 79]); expect(w.notes.length).toBeGreaterThan(10); for (const n of w.notes) expect(ok.has(n.pitches[0]!)).toBe(true);
  });
  it("as-played keeps the order the keys went down", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "arp", arpMode: "played", startAt: "step" });
    eng.press("a", 1, 67, [67], 100); eng.press("b", 2, 60, [60], 100); eng.press("c", 3, 64, [64], 100); run(1200);
    expect(w.notes.slice(0, 3).map((n) => n.pitches[0])).toEqual([67, 60, 64]);
  });
  it("added notes join the running arpeggio without restarting its phase", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "arp", startAt: "step", retrigger: "continue" });
    eng.press("a", 1, 60, [60], 100); run(600); eng.press("b", 2, 64, [64], 100); run(600);
    expect(new Set(w.notes.map((n) => n.pitches[0]))).toEqual(new Set([60, 64]));
    expect(new Set(w.notes.map((n) => n.beatAt.toFixed(4))).size).toBe(w.notes.length);
  });
  it("without latch, releasing the keys stops it; with latch it keeps going until you toggle it off", () => {
    let a = world(); cfg(a.eng, { mode: "arp", startAt: "step" }); a.eng.press("k", 1, 60, MAJ, 100); a.run(500); const n0 = a.w.notes.length; a.eng.release("k"); a.run(600);
    expect(a.w.notes.length).toBe(n0);
    a = world(); cfg(a.eng, { mode: "arp", startAt: "step", latch: true }); a.eng.press("k", 1, 60, MAJ, 100); a.run(400); a.eng.release("k"); const m0 = a.w.notes.length; a.run(500);
    expect(a.w.notes.length).toBeGreaterThan(m0 + 2);
    a.eng.press("k", 2, 60, MAJ, 100); const m1 = a.w.notes.length; a.run(500); expect(a.w.notes.length).toBe(m1); // same key again = stop
    expect(a.eng.state().running).toBe(false);
  });
  it("latch: a different chord replaces the latched one", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "arp", startAt: "step", latch: true });
    eng.press("a", 1, 60, [60], 100); run(300); eng.release("a"); eng.press("b", 2, 72, [72], 100); run(400);
    const late = w.notes.filter((n) => n.at > w.t - 200).map((n) => n.pitches[0]); expect(new Set(late)).toEqual(new Set([72]));
  });
  it("fixed velocity and accent on the first step", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "arp", arpVelocity: "fixed", arpFixedVel: 80, startAt: "step" }); eng.press("k", 1, 60, MAJ, 100); run(800);
    expect(w.notes[1]!.velocity).toBe(80); expect(w.notes[0]!.velocity).toBeGreaterThan(80);
  });
});

describe("start alignment", () => {
  it("startAt bar waits for the next bar line", () => {
    const { w, eng, run } = world({ beat0: 5.3 }); cfg(eng, { mode: "arp", startAt: "bar" }); eng.press("k", 1, 60, MAJ, 100); run(2200);
    expect(w.notes[0]!.beatAt).toBeCloseTo(8, 1); expect(w.notes.filter((n) => n.beatAt < 7.99).length).toBe(0);
  });
});

describe("tempo, seeking, loops, decks, grid", () => {
  it("follows a tempo change: gaps shrink at the new BPM, nothing doubles", () => {
    const { w, eng, run } = world({ bpm: 120 }); cfg(eng, { mode: "arp", arpDivision: "1/8", startAt: "step" }); eng.press("k", 1, 60, MAJ, 100);
    run(1000); const n1 = w.notes.length; w.bpm = 150; run(1500);
    const late = w.notes.slice(n1 + 2).map((n, i, a) => (i ? n.at - a[i - 1]!.at : 0)).slice(1);
    for (const g of late) expect(Math.abs(g - 200)).toBeLessThan(3);
    expect(new Set(w.notes.map((n) => n.beatAt.toFixed(3))).size).toBe(w.notes.length);
  });
  it("a seek does not burst, double or hang: it re-aligns to the next grid line", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "arp", startAt: "step" }); eng.press("k", 1, 60, MAJ, 100); run(1000);
    const before = w.notes.length; w.beat += 100.37; run(60); // jump 100 beats ahead
    expect(w.notes.length - before).toBeLessThanOrEqual(2); run(1000);
    expect(eng.state().stats.resyncs).toBe(1);
    const after = w.notes.slice(before); expect(new Set(after.map((n) => n.beatAt.toFixed(3))).size).toBe(after.length);
    for (const n of after) { const q = (n.beatAt * 4) % 1; expect(Math.min(q, 1 - q)).toBeLessThan(0.02); }
  });
  it("a loop wrap (position jumps back) is handled the same way", () => {
    const { w, eng, run } = world({ beat0: 31.9 }); cfg(eng, { mode: "arp", startAt: "step" }); eng.press("k", 1, 60, MAJ, 100); run(300);
    w.beat = 16.0; const n0 = w.notes.length; run(1000);
    expect(eng.state().stats.resyncs).toBe(1); expect(w.notes.length - n0).toBeGreaterThan(3); expect(w.notes.length - n0).toBeLessThan(12);
  });
  it("stopping the deck pauses with a reason and resumes cleanly", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "arp", startAt: "step" }); eng.press("k", 1, 60, MAJ, 100); run(500);
    w.playing = false; const n = w.notes.length; run(500);
    expect(w.notes.length).toBe(n); expect(eng.state().status).toBe("paused"); expect(eng.state().message).toMatch(/not playing/);
    w.playing = true; run(600); expect(w.notes.length).toBeGreaterThan(n); expect(eng.state().status).toBe("running");
  });
  it("changing the master deck re-aligns instead of playing both", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "arp", startAt: "step" }); eng.press("k", 1, 60, MAJ, 100); run(500);
    w.deck = 1; w.beat = 40.2; const n = w.notes.length; run(500);
    expect(eng.state().stats.resyncs).toBe(1); expect(new Set(w.notes.slice(n).map((x) => x.beatAt.toFixed(3))).size).toBe(w.notes.length - n);
  });
  it("an unreliable beat grid pauses; free-run keeps going at the manual tempo", () => {
    const a = world(); cfg(a.eng, { mode: "arp", startAt: "step" }); a.eng.press("k", 1, 60, MAJ, 100); a.run(300); a.w.reliable = false; const n = a.w.notes.length; a.run(500);
    expect(a.w.notes.length).toBe(n); expect(a.eng.state().message).toMatch(/not reliable/);
    cfg(a.eng, { onNoGrid: "free-run", manualBpm: 100 }); a.run(800); expect(a.w.notes.length).toBeGreaterThan(n + 3);
  });
  it("manual tempo ignores the deck completely", () => {
    const { w, eng, run } = world(); w.playing = false; cfg(eng, { mode: "arp", tempoSource: "manual", manualBpm: 150, arpDivision: "1/8", startAt: "step" }); eng.press("k", 1, 60, MAJ, 100); run(1200);
    expect(w.notes.length).toBeGreaterThan(4); expect(Math.abs(w.notes[2]!.at - w.notes[1]!.at - 200)).toBeLessThan(3);
  });
  it("a stalled app does not replay a backlog", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "arp", startAt: "step" }); eng.press("k", 1, 60, MAJ, 100); run(300); const n = w.notes.length;
    w.t += 3000; w.beat += 6; eng.pump(); eng.pump();
    expect(w.notes.length - n).toBeLessThanOrEqual(2);
  });
});

describe("quantised notes", () => {
  it("queues to the next beat, fires inside the lookahead with an audio-time offset, and only once", () => {
    const { eng, run } = world({ beat0: 1.3 }); cfg(eng, { quantise: "beat" });
    const fired: number[] = []; const id = eng.queueNote("C major", (d) => fired.push(d));
    expect(id).not.toBeNull(); expect(eng.state().queued[0]).toMatchObject({ label: "C major", unit: "beat" });
    expect(eng.state().queued[0]!.beatsAway).toBeGreaterThan(0.5);
    run(1000); expect(fired.length).toBe(1); expect(fired[0]!).toBeLessThanOrEqual(LOOKAHEAD_MS); expect(fired[0]!).toBeGreaterThanOrEqual(0);
    run(2000); expect(fired.length).toBe(1); expect(eng.state().queued.length).toBe(0);
  });
  it("bar and phrase units", () => {
    const { eng } = world({ beat0: 5.2 });
    cfg(eng, { quantise: "bar" }); eng.queueNote("x", () => {}); expect(eng.state().queued[0]!.beatsAway).toBeCloseTo(8 - 5.2, 1);
    cfg(eng, { quantise: "phrase" }); eng.queueNote("y", () => {}); expect(eng.state().queued[1]!.beatsAway).toBeCloseTo(16 - 5.2, 1);
  });
  it("can be cancelled before it fires", () => {
    const { eng, run } = world(); cfg(eng, { quantise: "bar" }); let hit = 0; const id = eng.queueNote("x", () => hit++)!; expect(eng.cancel(id)).toBe(true); run(4000); expect(hit).toBe(0); expect(eng.cancel(id)).toBe(false);
  });
  it("plays immediately when there is no usable clock or quantise is off", () => {
    const { w, eng } = world(); expect(eng.queueNote("x", () => {})).toBeNull(); // quantise off
    cfg(eng, { quantise: "beat" }); w.playing = false; expect(eng.queueNote("x", () => {})).toBeNull();
  });
  it("the queue is capped so events cannot pile up", () => {
    const { eng } = world(); cfg(eng, { quantise: "phrase" }); let ok = 0; for (let i = 0; i < 100; i++) if (eng.queueNote("x", () => {}) !== null) ok++;
    expect(ok).toBe(32);
  });
  it("a tempo change re-times a queued note (targets are beats, not milliseconds)", () => {
    const { w, eng, run } = world({ beat0: 0.5 }); cfg(eng, { quantise: "bar" }); const at: number[] = []; eng.queueNote("x", (d) => at.push(w.t + d)); const t0 = w.t;
    w.bpm = 240; run(2000); expect(at.length).toBe(1); expect(at[0]! - t0).toBeLessThan(1100); // 3.5 beats at 240 BPM ≈ 875 ms, not 1750
  });
  it("losing the clock hands the queue back instead of leaving notes stuck", () => {
    const { w, eng, run } = world(); cfg(eng, { quantise: "bar" }); const reasons: string[] = []; eng.queueNote("x", () => {}, (r) => reasons.push(r)); w.playing = false; run(100);
    expect(reasons).toEqual(["no-clock"]); expect(eng.state().queued.length).toBe(0);
  });
});

describe("patterns and auto accompaniment", () => {
  it("a bass pattern plays the chord's root low, and chord stabs leave out the bass note", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "accompaniment", styleId: "house", startAt: "step" });
    eng.press("k", 1, 57, [45, 57, 60, 64], 100); run(4200);
    const bass = w.notes.filter((n) => n.tag.includes("bass")), stabs = w.notes.filter((n) => n.tag.includes("stab"));
    expect(bass.length).toBeGreaterThan(3); expect(stabs.length).toBeGreaterThan(3);
    for (const b of bass) { expect(b.pitches.length).toBe(1); expect(b.pitches[0]! % 12).toBe(9); expect(b.pitches[0]!).toBeLessThanOrEqual(60); expect(b.pitches[0]!).toBeGreaterThanOrEqual(28); }
    for (const s of stabs) for (const p of s.pitches) expect(p).toBeGreaterThanOrEqual(57);
  });
  it("styles differ and all eleven run without error", () => {
    const seen = new Set<string>();
    for (const st of STYLES) { const { w, eng, run } = world(); cfg(eng, { mode: "accompaniment", styleId: st.id, startAt: "step" }); eng.press("k", 1, 60, MAJ, 100); run(4000); expect(w.notes.length).toBeGreaterThan(0); seen.add(w.notes.slice(0, 12).map((n) => `${n.tag}${n.pitches}`).join("|")); }
    expect(seen.size).toBe(STYLES.length);
  });
  it("key ranges pick different styles (Single-Key Performance)", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "accompaniment", styleId: "house", ranges: [{ low: 0, high: 50, styleId: "ambient" }], startAt: "step" });
    eng.press("k", 1, 40, MAJ, 100); run(3000); expect(w.notes.some((n) => n.tag.includes("ambient"))).toBe(true); expect(w.notes.some((n) => n.tag.includes("house"))).toBe(false);
  });
  it("the performer controls the start and stop", () => {
    const { w, eng, run } = world(); cfg(eng, { mode: "accompaniment", startAt: "step" }); run(500); expect(w.notes.length).toBe(0);
    eng.press("k", 1, 60, MAJ, 100); run(800); expect(w.notes.length).toBeGreaterThan(0); eng.release("k"); const n = w.notes.length; run(800); expect(w.notes.length).toBe(n);
  });
  it("probability 0 never plays; humanise stays within musical limits", () => {
    const { w, eng, run } = world(); const pat = eng.savePattern({ id: "x", name: "never", role: "custom", division: "1/8", swing: 0, steps: [{ tones: [0], oct: 0, vel: 1, gate: 0.5, prob: 0 }] })!;
    cfg(eng, { mode: "pattern", patternId: pat.id, startAt: "step" }); eng.press("k", 1, 60, MAJ, 100); run(1500); expect(w.notes.length).toBe(0);
    const h = world(); cfg(h.eng, { mode: "arp", humanise: 1, startAt: "step" }); h.eng.press("k", 1, 60, MAJ, 100); h.run(2000);
    for (const n of h.w.notes) { expect(n.velocity).toBeGreaterThanOrEqual(1); expect(n.velocity).toBeLessThanOrEqual(127); expect(n.delayMs).toBeGreaterThanOrEqual(0); }
  });
  it("pattern library: save, duplicate, export, import, delete", () => {
    const { eng } = world();
    const mine = eng.savePattern({ id: "tmp", name: "Mine", role: "custom", division: "1/16", swing: 0.2, steps: [{ tones: [0, 2], oct: 0, vel: 0.9, gate: 0.4, prob: 1, accent: true }, { rest: true, tones: [0], oct: 0, vel: 0.5, gate: 0.5, prob: 1 }] })!;
    expect(mine.id.startsWith("user.")).toBe(true); expect(eng.allPatterns().some((p) => p.id === mine.id)).toBe(true);
    const dup = eng.duplicatePattern(mine.id)!; expect(dup.name).toBe("Mine (copy)"); expect(dup.id).not.toBe(mine.id);
    const text = eng.exportPattern(mine.id)!; expect(JSON.parse(text).format).toBe("dbdj.pk-pattern");
    const imp = eng.importPattern(text); expect(imp.ok).toBe(true);
    expect(eng.importPattern("{").ok).toBe(false); expect(eng.importPattern(JSON.stringify({ format: "other" })).ok).toBe(false);
    eng.deletePattern(mine.id); expect(eng.allPatterns().some((p) => p.id === mine.id)).toBe(false);
    expect(eng.savePattern({ ...FACTORY_PATTERNS[0]! })!.id.startsWith("user.")).toBe(true); // editing a factory pattern saves a copy
  });
  it("settings persist, but it never starts sounding on launch", () => {
    let raw: string | null = null; const store = { get: () => raw, set: (v: string) => { raw = v; return true; } };
    const mk = () => new RhythmEngine({ clock: () => ({ beats: 0, bpm: 120, playing: true, reliable: true, deck: 0 }), play: () => {}, store });
    const a = mk(); a.update({ mode: "arp", arpMode: "down", quantise: "bar" }); const b = mk();
    expect(b.config().arpMode).toBe("down"); expect(b.config().quantise).toBe("bar"); expect(b.config().mode).toBe("off");
    raw = "{broken"; expect(mk().config()).toEqual(DEFAULT_RHYTHM);
  });
});

describe("integration with the key engine", () => {
  const mem = () => { let v: string | null = null; return { get: () => v, set: (x: string) => { v = x; return true; } }; };
  function rig(c: Partial<RhythmConfig>, world0 = world()) {
    const pk = new PerformanceKeys({ store: mem() }); pk.setRhythm(world0.eng); world0.eng["deps"].play = (n) => pk.playGenerated(n);
    Object.assign(world0.eng, {}); cfg(world0.eng, c);
    const ev: NoteEvent[] = []; pk.on("note", (e) => ev.push(e));
    return { pk, ev, ...world0 };
  }
  it("rhythm mode: the key sounds nothing itself; the generated notes carry audio-time offsets and finish by themselves", () => {
    const r = rig({ mode: "arp", startAt: "step" });
    r.pk.virtualNote(true, 60, 100); r.run(600);
    expect(r.ev.some((e) => e.origin !== "generated")).toBe(false);
    const ons = r.ev.filter((e) => e.kind === "on"); const offs = r.ev.filter((e) => e.kind === "off");
    expect(ons.length).toBeGreaterThan(2); expect(offs.length).toBe(ons.length); for (const e of ons) expect(e.delayMs).toBeGreaterThanOrEqual(0);
    for (const o of offs) expect(o.delayMs!).toBeGreaterThan(0);
    r.pk.virtualNote(false, 60, 0); const n = r.ev.length; r.run(500); expect(r.ev.length).toBe(n); expect(r.pk.ownership.count()).toBe(0);
  });
  it("Panic stops the pattern and the queue", () => {
    const r = rig({ mode: "arp", startAt: "step", latch: true });
    r.pk.virtualNote(true, 60, 100); r.pk.virtualNote(false, 60, 0); r.run(300); r.pk.panic(); const n = r.ev.length; r.run(500);
    expect(r.ev.length).toBe(n); expect(r.eng.state().running).toBe(false);
  });
  it("a quantised key does not sound until its beat, and if released first it never sounds", () => {
    const r = rig({ quantise: "bar" });
    r.pk.virtualNote(true, 60, 100); expect(r.ev.length).toBe(0); expect(r.eng.state().queued.length).toBe(1);
    r.pk.virtualNote(false, 60, 0); expect(r.eng.state().queued.length).toBe(0); r.run(3000); expect(r.ev.length).toBe(0);
    r.pk.virtualNote(true, 62, 100); r.run(3000);
    const on = r.ev.filter((e) => e.kind === "on"); expect(on.length).toBe(1); expect(on[0]!.delayMs!).toBeLessThanOrEqual(LOOKAHEAD_MS);
    r.pk.virtualNote(false, 62, 0); expect(r.ev.filter((e) => e.kind === "off").length).toBe(1);
  });
  it("a quantised key released just after being scheduled stops after it starts, not before", () => {
    const r = rig({ quantise: "beat" }); r.w.beat = 0.97; // beat line is 30 ms away: it will be scheduled on the next pump
    r.pk.virtualNote(true, 60, 100); r.run(15); const on = r.ev.find((e) => e.kind === "on")!; expect(on).toBeDefined();
    r.pk.virtualNote(false, 60, 0); const off = r.ev.find((e) => e.kind === "off")!; expect(off.delayMs ?? 0).toBeGreaterThanOrEqual(on.delayMs! - 20);
  });
  it("unplugging the keyboard releases its latched arpeggio", () => {
    const r = rig({ mode: "arp", startAt: "step", latch: true });
    r.pk.input("dev1", "Dev", [0x90, 60, 100]); r.pk.input("dev1", "Dev", [0x80, 60, 0]); r.run(300); expect(r.eng.state().running).toBe(true);
    r.pk.deviceDisconnected("dev1"); expect(r.eng.state().running).toBe(false);
  });
  it("without a clock, keys still play normally", () => {
    const w = world(); w.w.playing = false; const r = rig({ quantise: "beat" }, w);
    r.pk.virtualNote(true, 60, 100); expect(r.ev.filter((e) => e.kind === "on").length).toBe(1);
  });
  it("a Smart Play chord feeds the arpeggio as one group", () => {
    const r = rig({ mode: "arp", startAt: "step", arpMode: "chord" });
    r.pk.setSmartPlay({ map: () => ({ pitches: [60, 64, 67], label: "C" }), resetVoicing() { /* */ } });
    r.pk.virtualNote(true, 48, 100); r.run(400);
    const first = r.ev.filter((e) => e.kind === "on").slice(0, 3).map((e) => e.pitch).sort(); expect(first).toEqual([60, 64, 67]);
  });
});

describe("hold, toggle and one-shot notes", () => {
  const mem = () => { let v: string | null = null; return { get: () => v, set: (x: string) => { v = x; return true; } }; };
  function rig(c: Partial<RhythmConfig>) { const w = world(); const pk = new PerformanceKeys({ store: mem() }); pk.setRhythm(w.eng); cfg(w.eng, c); const ev: NoteEvent[] = []; pk.on("note", (e) => ev.push(e)); return { pk, ev, ...w }; }
  it("toggle: a press starts it, releasing the key keeps it sounding, a second press stops it", () => {
    const r = rig({ noteStyle: "toggle" });
    r.pk.virtualNote(true, 60, 100); r.pk.virtualNote(false, 60, 0);
    expect(r.ev.filter((e) => e.kind === "on").length).toBe(1); expect(r.ev.filter((e) => e.kind === "off").length).toBe(0); expect(r.pk.ownership.count()).toBe(1);
    r.pk.virtualNote(true, 60, 100); expect(r.ev.filter((e) => e.kind === "off").length).toBe(1); expect(r.pk.ownership.count()).toBe(0);
    r.pk.virtualNote(false, 60, 0); expect(r.ev.filter((e) => e.kind === "on").length).toBe(1);
  });
  it("toggled notes still stop on Panic", () => {
    const r = rig({ noteStyle: "toggle" }); r.pk.virtualNote(true, 60, 100); r.pk.virtualNote(false, 60, 0); r.pk.panic();
    expect(r.ev.filter((e) => e.kind === "off").length).toBe(1); expect(r.pk.ownership.count()).toBe(0);
    r.pk.virtualNote(true, 60, 100); expect(r.ev.filter((e) => e.kind === "on").length).toBe(2); // the toggle memory was cleared, so this starts it
  });
  it("one-shot: the note ends after its set time whether or not you hold the key", () => {
    const r = rig({ noteStyle: "oneshot", oneShotMs: 500 });
    r.pk.virtualNote(true, 60, 100); r.pk.virtualNote(false, 60, 0);
    const offs = r.ev.filter((e) => e.kind === "off"); expect(offs.length).toBe(1); expect(offs[0]!.delayMs).toBe(500);
  });
  it("hold (default) is unchanged", () => {
    const r = rig({}); r.pk.virtualNote(true, 60, 100); expect(r.ev.filter((e) => e.kind === "off").length).toBe(0); r.pk.virtualNote(false, 60, 0); expect(r.ev.filter((e) => e.kind === "off").length).toBe(1);
  });
});

import { LivePresets, type LiveSetup } from "../src/performance-keys/livepresets";
import { DEFAULT_SMART } from "../src/performance-keys/music/smartplay";

describe("saved live setups", () => {
  const setup = (instrument = "factory.house-piano"): LiveSetup => { const { custom: _c, ...r } = DEFAULT_RHYTHM; void _c; return { smart: { ...DEFAULT_SMART, mode: "one-finger" }, rhythm: { ...r, mode: "arp" }, instrument, follow: { kind: "master" }, manualKey: null, timing: "bar" }; };
  it("saves a copy of the setup, loads it back, and never mutates what it stored", () => {
    let cur = setup(); let applied: LiveSetup | null = null; let raw: string | null = null;
    const lp = new LivePresets({ capture: () => cur, apply: (s) => { applied = s; } }, { get: () => raw, set: (v) => { raw = v; return true; } });
    const p = lp.save("House set"); cur.smart.mode = "scale-lock";
    expect(lp.apply(p.id)).toBe(true); expect(applied!.smart.mode).toBe("one-finger");
    expect(new LivePresets({ capture: () => cur, apply: () => {} }, { get: () => raw, set: () => true }).list().map((x) => x.name)).toEqual(["House set"]);
    expect(lp.overwrite(p.id)).toBe(true); lp.apply(p.id); expect(applied!.smart.mode).toBe("scale-lock");
    lp.rename(p.id, "Renamed"); expect(lp.list()[0]!.name).toBe("Renamed"); lp.delete(p.id); expect(lp.list().length).toBe(0); expect(lp.apply(p.id)).toBe(false);
  });
  it("export/import round-trips and rejects junk and damaged files", () => {
    const lp = new LivePresets({ capture: () => setup(), apply: () => {} });
    const p = lp.save("A"); const text = lp.export(p.id)!;
    const r = lp.import(text); expect(r.ok).toBe(true); expect(lp.list().length).toBe(2); expect(lp.list()[0]!.id).not.toBe(lp.list()[1]!.id);
    expect(lp.import("{").ok).toBe(false); expect(lp.import(JSON.stringify({ format: "x" })).ok).toBe(false);
    expect(lp.import(JSON.stringify({ format: "dbdj.pk-liveset", preset: { id: "a", name: "b", setup: {} } })).ok).toBe(false);
  });
  it("corrupt storage loads as empty instead of crashing", () => {
    expect(new LivePresets({ capture: () => setup(), apply: () => {} }, { get: () => "{oops", set: () => true }).list()).toEqual([]);
    expect(new LivePresets({ capture: () => setup(), apply: () => { throw new Error("x"); } }, { get: () => JSON.stringify({ presets: [{ id: "a", name: "n", at: 1, setup: setup() }, { nope: 1 }] }), set: () => true }).list().length).toBe(1);
  });
  it("a failing apply reports false and does not throw", () => {
    const lp = new LivePresets({ capture: () => setup(), apply: () => { throw new Error("bad"); } }); const p = lp.save("x"); expect(lp.apply(p.id)).toBe(false);
  });
});
