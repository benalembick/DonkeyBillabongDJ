/**
 * R3A: waveform payload, playhead timing model, client cache, grid/marker maths, snapshot additions, preferences.
 * Pure tests: no browser, no audio and no network (the cache test injects a fetcher).
 */
import { describe, expect, it } from "vitest";
import { WAVE_DETAIL_FPS, bandsAt, decodeWaveform, encodeWaveform, fnv1a, unq, type WaveSource } from "../src/remote/waveform";
import { Playhead, SNAP_SECONDS } from "../src/remote/web/playhead";
import { WaveStore } from "../src/remote/web/waveStore";
import { HOTCUE_FALLBACK, beatsIn, isPhraseBeat, visibleSections } from "../src/remote/web/waveDraw";
import { HOTCUE_COLORS } from "../src/ui/layout";
import { DEFAULT_PREFS, sanitizePrefs } from "../src/remote/web/prefs";
import { buildAutoDj, buildDeck, buildTicks, type SnapshotInput } from "../src/remote/snapshot";

/** 150 fps analysis of a synthetic track: a kick every 0.5 s (low), hats (high), and a loud second half. */
function synth(seconds = 60, fps = 150): WaveSource & { sections: { kind: string; start: number; end: number; confidence: number }[] } {
  const n = Math.ceil(seconds * fps);
  const low = new Float32Array(n), mid = new Float32Array(n), high = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fps, beat = (t % 0.5) / 0.5, gain = t > seconds / 2 ? 1 : 0.5;
    low[i] = gain * Math.max(0, 1 - beat * 3) * 0.9; mid[i] = gain * 0.25 * (1 + Math.sin(t * 7)) / 2; high[i] = gain * ((t % 0.25) < 0.02 ? 0.4 : 0.05);
  }
  return { fps, low, mid, high, sections: [{ kind: "intro", start: 0, end: 8, confidence: 0.8 }, { kind: "drop", start: 30, end: 45, confidence: 0.9 }, { kind: "section", start: 45, end: 50, confidence: 0.9 }, { kind: "build", start: 20, end: 30, confidence: 0.2 }] };
}

describe("waveform payload (host analysis, repacked)", () => {
  const src = synth(60);
  const enc = encodeWaveform(src, 60)!;
  it("encodes compactly at 75 fps and round-trips", () => {
    expect(enc.frames).toBe(Math.ceil(60 * WAVE_DETAIL_FPS));
    expect(enc.bytes.length).toBeLessThan(60 * WAVE_DETAIL_FPS * 3 + 480 * 3 + 600);
    const w = decodeWaveform(enc.bytes)!;
    expect(w.duration).toBeCloseTo(60, 3);
    expect(w.levels[0].low.length).toBe(enc.frames);
    expect(w.levels.length).toBeGreaterThan(5);
    expect(w.overview.low.length).toBe(480);
  });
  it("revision is a content hash: identical analyses share it, any change gets a new one", () => {
    expect(encodeWaveform(synth(60), 60)!.rev).toBe(enc.rev);
    const changed = synth(60); (changed.low as Float32Array)[1000] = 0.77;
    expect(encodeWaveform(changed, 60)!.rev).not.toBe(enc.rev);
    expect(enc.rev).toBe(fnv1a(enc.bytes));
  });
  it("keeps the loudest point at 1.0 and quiet sections quieter, with kicks in the low band", () => {
    const w = decodeWaveform(enc.bytes)!;
    const quiet = bandsAt(w, 5, 5.5), loud = bandsAt(w, 35, 35.5);
    expect(Math.max(...loud)).toBeGreaterThan(Math.max(...quiet));
    expect(Math.max(...loud)).toBeGreaterThan(0.8);
    expect(loud[0]).toBeGreaterThan(loud[2]); // low band carries the kick
  });
  it("pyramid levels never lose a peak when zoomed out", () => {
    const w = decodeWaveform(enc.bytes)!;
    const fine = bandsAt(w, 31, 31.02), whole = bandsAt(w, 0, 60);
    expect(whole[0]).toBeGreaterThanOrEqual(fine[0]);
    expect(unq(255)).toBe(1);
  });
  it("sections: only structural ones above the confidence floor are shown, and they stay suggestions", () => {
    const w = decodeWaveform(enc.bytes)!;
    expect(w.sections.map((s) => s.kind)).toContain("intro");
    expect(visibleSections(w.sections).map((s) => s.kind).sort()).toEqual(["drop", "intro"]); // generic "section" and the 0.2 build are hidden
  });
  it("rejects malformed, truncated, oversized or foreign payloads instead of throwing", () => {
    const bad = (u: Uint8Array) => decodeWaveform(u);
    expect(bad(new Uint8Array(0))).toBeNull();
    expect(bad(new Uint8Array(64))).toBeNull();
    expect(bad(enc.bytes.slice(0, enc.bytes.length - 3))).toBeNull();
    const wrongMagic = enc.bytes.slice(); wrongMagic[0] = 0x58; expect(bad(wrongMagic)).toBeNull();
    const wrongVer = enc.bytes.slice(); wrongVer[4] = 9; expect(bad(wrongVer)).toBeNull();
    const huge = enc.bytes.slice(); new DataView(huge.buffer).setUint32(16, 0x7fffffff, true); expect(bad(huge)).toBeNull();
    const nan = enc.bytes.slice(); new DataView(nan.buffer).setFloat32(8, NaN, true); expect(bad(nan)).toBeNull();
    expect(encodeWaveform({ fps: 150, low: [], mid: [], high: [] }, 10)).toBeNull();
    expect(encodeWaveform(src, 0)).toBeNull();
  });
  it("contains no file paths or text other than section kinds", () => {
    const text = new TextDecoder("latin1").decode(enc.bytes);
    expect(text).not.toMatch(/[A-Za-z]:\\|\/Users\//);
  });
  it("payload size scales with duration, not with source resolution", () => {
    const ten = encodeWaveform(synth(600), 600)!;
    expect(ten.bytes.length).toBeLessThan(150_000); // 10 minutes ≈ 135 kB raw before gzip
  });
});

describe("playhead model", () => {
  it("advances at the host rate between ticks", () => {
    const p = new Playhead(); p.update(10, true, 1.05, 1000);
    expect(p.at(2000)).toBeCloseTo(10 + 1.05, 3);
  });
  it("compensates the estimated one-way latency and clamps a wild estimate", () => {
    const p = new Playhead(); p.update(10, true, 1, 0, 0.04); expect(p.at(0)).toBeCloseTo(10.04, 3);
    const q = new Playhead(); q.update(10, true, 1, 0, 5); expect(q.at(0)).toBeCloseTo(10.3, 3);
  });
  it("does not run while paused", () => {
    const p = new Playhead(); p.update(10, false, 1, 0); expect(p.at(5000)).toBeCloseTo(10, 5);
  });
  it("snaps at once to a seek, hot-cue jump or loop wrap, then continues from the new place", () => {
    const p = new Playhead(); p.update(10, true, 1, 0); p.update(10.08, true, 1, 80);
    p.update(42, true, 1, 160); // cue jump
    expect(p.at(160)).toBeCloseTo(42, 3); expect(p.stats.snaps).toBe(1);
  });
  it("snaps on play/pause changes", () => {
    const p = new Playhead(); p.update(10, true, 1, 0); p.update(10.1, false, 1, 100);
    expect(p.at(100)).toBeCloseTo(10.1, 3); expect(p.at(3000)).toBeCloseTo(10.1, 3);
  });
  it("slews a small error away smoothly (no visible jump) and never accumulates", () => {
    const p = new Playhead(); p.update(10, true, 1, 0);
    const before = p.at(100); // 10.1
    p.update(10.14, true, 1, 100); // host is 40 ms ahead of what we showed
    expect(p.at(100)).toBeCloseTo(before, 3); // no jump at the instant of the tick
    expect(p.at(100 + 800)).toBeCloseTo(10.14 + 0.8, 1); // converged
    // A steady 30 ms of jitter on every tick: error stays bounded.
    const q = new Playhead(); let t = 0, pos = 0;
    for (let i = 0; i < 400; i++) { t += 80; pos += 0.08; q.update(pos + (i % 2 ? 0.03 : -0.03), true, 1, t); }
    expect(q.errorMs().max).toBeLessThan(80);
    expect(Math.abs(q.at(t) - pos)).toBeLessThan(0.1);
  });
  it("clock drift between the phone and the host is corrected on every tick", () => {
    const p = new Playhead(); let t = 0, pos = 0;
    for (let i = 0; i < 300; i++) { t += 80; pos += 0.08 * 1.002; p.update(pos, true, 1, t); } // host runs 0.2% fast vs the phone clock
    expect(Math.abs(p.at(t) - pos)).toBeLessThan(0.02);
  });
  it("snap threshold is the documented constant", () => { expect(SNAP_SECONDS).toBe(0.25); });
  it("listening view shifts by the audio delay gradually, never as a jump, and only while playing", () => {
    const p = new Playhead(); p.update(100, true, 1, 0);
    expect(p.at(0, 0)).toBeCloseTo(100, 3);
    const first = p.at(10, 0.2); // asked for -0.2 s
    expect(first).toBeGreaterThan(99.9); // slewing, not jumping
    expect(p.at(1000, 0.2)).toBeCloseTo(101 - 0.2, 2); // settled
    p.update(101, false, 1, 1000); expect(p.at(1100, 0.2)).toBeGreaterThan(100.7); // paused: moving back toward the host position
    expect(p.at(4000, 0.2)).toBeCloseTo(101, 2);
  });
  it("reading the host position (times, commands) never disturbs the listening shift used for drawing", () => {
    const p = new Playhead(); p.update(100, true, 1, 0);
    for (let t = 0; t <= 2000; t += 16) { p.hostAt(t); p.at(t, 0.2); }
    expect(p.hostAt(2000) - p.at(2000, 0.2)).toBeCloseTo(0.2, 2);
  });
  it("host view is exactly the host position (no audio shift)", () => {
    const p = new Playhead(); p.update(50, true, 1, 0); expect(p.at(500, 0)).toBeCloseTo(50.5, 3);
  });
});

describe("waveform cache (phone)", () => {
  const payload = (n: number) => { const e = encodeWaveform(synth(20 + n), 20 + n)!; return e.bytes.buffer.slice(e.bytes.byteOffset, e.bytes.byteOffset + e.bytes.byteLength) as ArrayBuffer; };
  it("fetches once for the same track and revision, however many decks ask, and then serves from memory", async () => {
    let calls = 0; const urls: string[] = [];
    const s = new WaveStore(async (u) => { calls++; urls.push(u); await new Promise((r) => setTimeout(r, 5)); return { ok: true, status: 200, arrayBuffer: async () => payload(0) }; });
    const [a, b] = await Promise.all([s.load("track123", "abcd1234"), s.load("track123", "abcd1234")]);
    expect(a).toBe(b); expect(calls).toBe(1);
    await s.load("track123", "abcd1234"); expect(calls).toBe(1);
    expect(s.getStats().hits).toBe(2); expect(s.getStats().misses).toBe(1);
    expect(urls[0]).toBe("/api/waveform/track123?rev=abcd1234");
  });
  it("a new revision (re-analysis) is a different entry", async () => {
    let calls = 0; const s = new WaveStore(async () => { calls++; return { ok: true, status: 200, arrayBuffer: async () => payload(0) }; });
    await s.load("t1", "aaaaaaaa"); await s.load("t1", "bbbbbbbb"); expect(calls).toBe(2);
    expect(s.get("t1", "aaaaaaaa")).not.toBeNull();
  });
  it("memory is bounded (oldest tracks are dropped)", async () => {
    const s = new WaveStore(async () => ({ ok: true, status: 200, arrayBuffer: async () => payload(0) }));
    for (let i = 0; i < 20; i++) await s.load(`track${i}`, "abcd1234");
    expect(s.getStats().entries).toBeLessThanOrEqual(8);
    expect(s.get("track19", "abcd1234")).not.toBeNull(); expect(s.get("track0", "abcd1234")).toBeNull();
  });
  it("corrupt or missing data fails quietly and is not retried in a hot loop", async () => {
    let calls = 0; let t = 0;
    const s = new WaveStore(async () => { calls++; return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(40).buffer }; }, () => t);
    expect(await s.load("bad", "abcd1234")).toBeNull(); expect(await s.load("bad", "abcd1234")).toBeNull(); expect(calls).toBe(1);
    t = 20_000; expect(await s.load("bad", "abcd1234")).toBeNull(); expect(calls).toBe(2);
    const m = new WaveStore(async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }));
    expect(await m.load("gone", "abcd1234")).toBeNull(); expect(m.getStats().failures).toBe(1);
  });
  it("aborts the request when the last deck showing the track lets go", async () => {
    let aborted = false;
    const s = new WaveStore((_u, init) => new Promise((_res, rej) => { init.signal.addEventListener("abort", () => { aborted = true; rej(Object.assign(new Error("x"), { name: "AbortError" })); }); }));
    const p = s.load("slow", "abcd1234"); s.release("slow", "abcd1234");
    expect(await p).toBeNull(); expect(aborted).toBe(true); expect(s.getStats().aborted).toBe(1);
  });
  it("two decks sharing a track keep the request alive until both leave", async () => {
    let aborted = false;
    const s = new WaveStore((_u, init) => new Promise((_res, rej) => { init.signal.addEventListener("abort", () => { aborted = true; rej(Object.assign(new Error("x"), { name: "AbortError" })); }); }));
    void s.load("shared", "abcd1234"); void s.load("shared", "abcd1234");
    s.release("shared", "abcd1234"); expect(aborted).toBe(false);
    s.release("shared", "abcd1234"); expect(aborted).toBe(true);
  });
});

describe("beat grid, bar and phrase markers (the canonical grid, drawn)", () => {
  const g = { bpm: 120, first: 0.25, phrase: null as number | null, reliable: true };
  it("places beats every 60/bpm from the first beat", () => {
    const b = beatsIn(g, 0, 3);
    expect(b.map((x) => x.t)).toEqual([0.25, 0.75, 1.25, 1.75, 2.25, 2.75]);
    expect(b[0].k).toBe(0); expect(b[4].k).toBe(4);
  });
  it("keeps beat numbering stable when scrolled (bar lines are every 4th beat from the first beat)", () => {
    const b = beatsIn(g, 10, 12); expect(b.map((x) => x.k)).toEqual([20, 21, 22, 23]); // 10.25 = beat 20 = a bar line
  });
  it("a hand-edited grid is simply a different first beat / bpm", () => {
    const moved = beatsIn({ ...g, first: 0.3 }, 0, 1); expect(moved[0].t).toBeCloseTo(0.3, 6);
    expect(beatsIn({ ...g, bpm: 0 }, 0, 10)).toEqual([]);
  });
  it("is bounded however far out the zoom", () => { expect(beatsIn(g, 0, 100_000).length).toBeLessThanOrEqual(600); });
  it("phrase markers only exist where the host has a hand-set phrase anchor", () => {
    expect(isPhraseBeat(g, 0.25)).toBe(false);
    const withAnchor = { ...g, phrase: 0.25 };
    expect(isPhraseBeat(withAnchor, 0.25)).toBe(true);
    expect(isPhraseBeat(withAnchor, 0.25 + 16)).toBe(true); // 8 bars at 120 bpm = 16 s
    expect(isPhraseBeat(withAnchor, 0.25 + 8)).toBe(false);
  });
});

it("hot cue fallback colours match the desktop's", () => { expect(HOTCUE_FALLBACK).toEqual(HOTCUE_COLORS); });

describe("snapshot additions (R3A)", () => {
  const deck = (over: Record<string, unknown> = {}) => ({ status: "ready", playing: false, previewing: false, track: { ref: "r", title: "T", artist: "A", album: "", duration: 100, bpm: 120 }, duration: 100, tempo: 0, tempoRange: 0.08, rate: 1, sync: false, keylock: false, loop: null, hotcues: [], cueDetails: [], gridStatus: "analysed", beatGrid: { bpm: 120, firstBeat: 0.2, confidence: 2.1, source: "analysis", phraseAnchor: 4.2 }, loadProgress: null, ...over });
  const inp = (decks: unknown[], extra: Partial<SnapshotInput> = {}): SnapshotInput => ({
    engine: { decks, mixer: { channels: [], crossfader: 0, masterLevel: 1, headMix: 0, headLevel: 0 }, masterDeck: 0 } as never, deckCount: 2, deckMode: 2, crossfaderAssign: ["left", "right"], lockPlayingDecks: false, protectMaster: false, tempoDownIsFaster: false,
    tempoSlider: () => 0.5, autoDj: { status: "OFF", upcoming: [], played: [], settings: {}, plan: null, prepared: null, deck: 0, current: null, nextSeconds: null } as never, transition: null, trackFor: () => null, ids: { idFor: () => "abcdefgh12" } as never,
    audible: () => false, automationDecks: [0, 1], ...extra });
  it("publishes the waveform revision only for a ready deck, plus phrase anchor, grid confidence and Auto DJ ownership", () => {
    const d = buildDeck(deck() as never, 0, inp([deck()], { waveRev: () => "deadbeef" }));
    expect(d.wave).toBe("deadbeef"); expect(d.phrase).toBe(4.2); expect(d.gridConf).toBe(2.1); expect(d.autoOwned).toBe(false);
    expect(buildDeck(deck({ status: "loading" }) as never, 0, inp([deck()], { waveRev: () => "deadbeef" })).wave).toBeNull();
    expect(buildDeck(deck() as never, 0, inp([deck()])).wave).toBeNull();
    const auto = buildDeck(deck() as never, 1, inp([deck(), deck()], { autoDj: { status: "ACTIVE", upcoming: [], played: [], settings: {}, plan: null, prepared: null, deck: 0, current: null, nextSeconds: null } as never }));
    expect(auto.autoOwned).toBe(true);
    const idle = buildDeck(deck() as never, 1, inp([deck(), deck()], { autoDj: { status: "PAUSED", upcoming: [], played: [], settings: {}, plan: null, prepared: null, deck: 0, current: null, nextSeconds: null } as never }));
    expect(idle.autoOwned).toBe(false);
  });
  it("a deck without a beat grid has no grid fields", () => {
    const d = buildDeck(deck({ beatGrid: null }) as never, 0, inp([deck()]));
    expect(d.phrase).toBeNull(); expect(d.gridConf).toBeNull();
  });
  it("Auto DJ plan carries the mix regions from the canonical projection", () => {
    const a = { status: "ACTIVE", upcoming: [], played: [], settings: {}, prepared: { id: "p", name: "Echo out" }, deck: 0, current: null, nextSeconds: 12, plan: { kind: "beat-mix", mixOut: 80, mixIn: 8, seconds: 16, sync: true, reason: "" } } as never;
    const out = buildAutoDj(a, inp([deck({ rate: 1 }), deck({ rate: 1.05 })]));
    expect(out.plan?.mixOut).toBe(80); expect(out.plan?.prepared).toBe("Echo out");
    expect(out.plan?.regions).toEqual([{ deck: 0, role: "out", start: 80, end: 96 }, { deck: 1, role: "in", start: 8, end: 24.8 }]);
  });
  it("ticks carry the host's phase error only when it can be compared", () => {
    const e = { decks: [deck({ playing: true }), deck({ playing: true }), deck({ playing: false })] } as never;
    const t = buildTicks(e, 3, () => 5, (i) => (i === 1 ? 0.123456 : null));
    expect(t[0].ph).toBeUndefined(); expect(t[1].ph).toBe(0.123); expect(t[2].ph).toBeUndefined();
  });
});

describe("waveform preferences", () => {
  it("defaults are safe: host view, seek lock on, 8 s zoom", () => {
    expect(DEFAULT_PREFS).toMatchObject({ waveZoom: 8, waveTiming: "host", seekLock: true, waveCollapsed: false, waveHeight: "medium", waveDetail: [] });
  });
  it("sanitises hostile values", () => {
    const p = sanitizePrefs({ waveZoom: 999, waveTiming: "magic", seekLock: "no", waveHeight: "huge", waveDetail: [0, 0, 2, 9, -1, "x", 3], waveCollapsed: 1 });
    expect(p).toMatchObject({ waveZoom: 8, waveTiming: "host", seekLock: true, waveHeight: "medium", waveDetail: [0, 2, 3], waveCollapsed: false });
    expect(sanitizePrefs({ waveZoom: 16, waveTiming: "listening", seekLock: false, waveHeight: "large" })).toMatchObject({ waveZoom: 16, waveTiming: "listening", seekLock: false, waveHeight: "large" });
  });
});
