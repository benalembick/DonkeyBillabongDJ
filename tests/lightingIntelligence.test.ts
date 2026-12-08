/**
 * Phase L3 unit tests: spectrum analysis, source selection, stems, timing / structure, energy and events, the
 * reactive mapping engine, the rule-based Director, styles, configuration sanitising and the flash guard.
 * Everything is synthetic (fake ports, generated spectra) — no audio or lighting hardware.
 */
import { describe, expect, it } from "vitest";
import { BandAnalyser, sanitiseEdges, bandPowers } from "../src/lighting/intelligence/spectrum";
import { MusicAnalysis } from "../src/lighting/intelligence/MusicAnalysis";
import { classifyEnergy, EventDetector, ENERGY_THRESHOLDS } from "../src/lighting/intelligence/energy";
import { phraseOf, structureAt, trackSections, TimingTracker } from "../src/lighting/intelligence/structure";
import { applyCurve, DEFAULT_MAPPING, MappingEngine, resolveConflicts, SAFE_ATTACK_MS, sanitiseMapping, shapeInput, BUILT_IN_MAPPING_PRESETS } from "../src/lighting/intelligence/mapping";
import { alternativeLevels, decide } from "../src/lighting/intelligence/director";
import { BUILT_IN_STYLES, DEFAULT_STYLE_ID, sanitiseStyle } from "../src/lighting/intelligence/styles";
import { atStartup, defaultIntelligence, sanitiseIntelligence, sanitiseTrackLighting } from "../src/lighting/intelligence/config";
import { DEFAULT_BAND_EDGES, DEFAULT_BAND_SETTINGS, type AnalysisFrame, type IntelligenceConfig, type ReactiveMapping } from "../src/lighting/intelligence/types";
import { DEFAULT_FLASH_GUARD, FlashGuard } from "../src/lighting/flashGuard";
import { deckSnap, envelopes, fakePorts, music, silence, timingAt, tone } from "./helpers/musicPorts";

const cfgWith = (patch: Partial<IntelligenceConfig> = {}): IntelligenceConfig => ({ ...defaultIntelligence(), ...patch });
const DT = 1 / 40;

/** Run an analysis for `seconds` at 40 Hz; returns the last frame. */
function run(a: MusicAnalysis, ports: ReturnType<typeof fakePorts>, cfg: IntelligenceConfig, seconds: number, t0 = { t: 0 }): AnalysisFrame {
  let f!: AnalysisFrame;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    ports.advance(DT);
    t0.t += DT * 1000;
    f = a.update(t0.t, DT, cfg);
  }
  return f;
}

function mapping(over: Partial<ReactiveMapping> = {}): ReactiveMapping {
  return sanitiseMapping({ ...DEFAULT_MAPPING, id: over.id ?? `m${Math.random()}`, name: "test", ...over })!;
}

describe("spectrum analysis", () => {
  it("splits energy into the eight configurable bands", () => {
    const edges = [...DEFAULT_BAND_EDGES];
    const p = bandPowers(tone([{ hz: 100, db: -10 }]), edges);
    const loudest = [...p].indexOf(Math.max(...p));
    expect(loudest).toBe(1); // 60–250 Hz = "bass"
    const hi = bandPowers(tone([{ hz: 8000, db: -10 }]), edges);
    expect([...hi].indexOf(Math.max(...hi))).toBe(6); // 6–12 kHz = "high"
  });

  it("sanitises band edges: ascending, bounded, never throws", () => {
    expect(sanitiseEdges("junk")).toEqual([...DEFAULT_BAND_EDGES]);
    expect(sanitiseEdges([1, 2, 3])).toEqual([...DEFAULT_BAND_EDGES]);
    const e = sanitiseEdges([30, 20, 300, 600, 2000, 4000, 7000, 12000, 99999]);
    for (let i = 1; i < e.length; i++) expect(e[i]).toBeGreaterThan(e[i - 1]);
  });

  it("auto-gain: a quiet and a loud version of the same music normalise to similar levels", () => {
    const quiet = new BandAnalyser();
    const loud = new BandAnalyser();
    for (let i = 0; i < 400; i++) {
      quiet.update(music(-24), DEFAULT_BAND_SETTINGS, DT);
      loud.update(music(0), DEFAULT_BAND_SETTINGS, DT);
    }
    expect(Math.abs(quiet.frame.bass.level - loud.frame.bass.level)).toBeLessThan(0.15);
    expect(loud.frame.bass.level).toBeGreaterThan(0.5);
  });

  it("silence and noise below the floor read as zero", () => {
    const a = new BandAnalyser();
    for (let i = 0; i < 200; i++) a.update(silence(), DEFAULT_BAND_SETTINGS, DT);
    for (const b of Object.values(a.frame)) expect(b.level).toBeLessThan(0.01);
    const n = new BandAnalyser();
    for (let i = 0; i < 200; i++) n.update(tone([{ hz: 1000, db: -110, width: 400 }], 0.00001), DEFAULT_BAND_SETTINGS, DT);
    expect(n.frame.mid.level).toBeLessThan(0.05);
  });

  it("no signal path decays to zero (never stale values)", () => {
    const a = new BandAnalyser();
    for (let i = 0; i < 100; i++) a.update(music(), DEFAULT_BAND_SETTINGS, DT);
    expect(a.frame.bass.level).toBeGreaterThan(0.3);
    for (let i = 0; i < 200; i++) a.update(null, DEFAULT_BAND_SETTINGS, DT);
    expect(a.frame.bass.level).toBeLessThan(0.01);
  });
});

describe("audio source selection", () => {
  it("defaults to the master output", () => {
    expect(defaultIntelligence().source).toBe("master");
  });

  it("a deck that plays but is faded out doesn't drive the lights (audible mode)", () => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true, outputGain: 0 });
    ports.state.spectra.set(0, music());
    const a = new MusicAnalysis(ports);
    const f = run(a, ports, cfgWith({ source: "deck0" }), 2);
    expect(f.sourceIssue).toMatch(/not on air/);
    expect(f.bands.bass.level).toBeLessThan(0.01);
    // Raw mode: the deck's own audio is analysed even while faded out.
    const raw = run(new MusicAnalysis(ports), ports, cfgWith({ source: "deck0", audibility: "raw" }), 2);
    expect(raw.bands.bass.level).toBeGreaterThan(0.3);
  });

  it("dominant deck: an inaudible deck never dominates; switching needs 1 s of being clearly louder", () => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true, outputGain: 1 });
    ports.state.decks[1] = deckSnap({ playing: true, outputGain: 0 });
    ports.state.spectra.set(0, music(-12));
    ports.state.spectra.set(1, music(0));
    const a = new MusicAnalysis(ports);
    let f = run(a, ports, cfgWith({ source: "dominant" }), 1);
    expect(f.sourceDetail).toMatch(/Deck A/);
    // B comes up on the fader: louder, but only takes over after a second.
    ports.state.decks[1].outputGain = 1;
    f = run(a, ports, cfgWith({ source: "dominant" }), 0.5);
    expect(f.sourceDetail).toMatch(/Deck A/);
    f = run(a, ports, cfgWith({ source: "dominant" }), 1);
    expect(f.sourceDetail).toMatch(/Deck B/);
  });

  it("combined: sums on-air decks weighted by what reaches the master; the cue-only deck is excluded", () => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true, outputGain: 1 });
    ports.state.decks[1] = deckSnap({ playing: true, outputGain: 0 }); // previewing in headphones only
    ports.state.spectra.set(0, music());
    ports.state.spectra.set(1, music());
    const f = run(new MusicAnalysis(ports), ports, cfgWith({ source: "combined" }), 1);
    expect(f.sourceDetail).toBe("Combined: Deck A");
  });

  it("external sources report a missing signal path instead of inventing values", () => {
    const ports = fakePorts();
    const f = run(new MusicAnalysis(ports), ports, cfgWith({ source: "mic" }), 0.5);
    expect(f.sourceIssue).toMatch(/microphone/i);
    expect(f.playback).toBe("no-analysis");
    expect(f.signal).toBe(false);
  });
});

describe("stems", () => {
  it("unavailable stems are reported, never fabricated", () => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true, stemReadiness: "not-prepared" });
    ports.state.spectra.set("master", music());
    const f = run(new MusicAnalysis(ports), ports, cfgWith(), 1);
    expect(f.stems.drums.availability).toBe("not-prepared");
    expect(f.stems.drums.level).toBeNull();
  });

  it("audible-stem awareness: a muted stem reads silent; raw mode ignores the mute", () => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true, stemsEnabled: true, stemReadiness: "ready", stemsAtPlayhead: true, stemGains: [1, 0, 1, 1], stemMuted: [false, true, false, false] });
    ports.state.envelopes[0] = envelopes(() => 0.8);
    ports.state.spectra.set("master", music());
    const f = run(new MusicAnalysis(ports), ports, cfgWith(), 2);
    expect(f.stems.drums.muted).toBe(true);
    expect(f.stems.drums.level ?? 0).toBeLessThan(0.05);
    expect(f.stems.vocals.level ?? 0).toBeGreaterThan(0.3);
    const raw = run(new MusicAnalysis(ports), ports, cfgWith({ audibility: "raw" }), 2);
    expect(raw.stems.drums.level ?? 0).toBeGreaterThan(0.3);
  });

  it("a faded-out deck's stems don't drive the lights", () => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true, outputGain: 0, stemsEnabled: true, stemReadiness: "ready", stemsAtPlayhead: true });
    ports.state.envelopes[0] = envelopes(() => 0.8);
    ports.state.spectra.set("master", silence());
    const f = run(new MusicAnalysis(ports), ports, cfgWith(), 2);
    expect(f.stems.vocals.level ?? 0).toBeLessThan(0.05);
  });
});

describe("timing, phrases and structure", () => {
  it("phrases of 4 / 8 / 16 / 32 bars from the anchor", () => {
    expect(phraseOf(17, 8, null)).toEqual({ phrase: 2, pos: 1 / 8 });
    expect(phraseOf(17, 16, 1)).toEqual({ phrase: 1, pos: 0 });
    expect(phraseOf(3, 4, null).phrase).toBe(0);
    expect(phraseOf(64, 32, null).phrase).toBe(2);
  });

  it("no beat grid → zero confidence (estimated grid, labelled)", () => {
    const t = new TimingTracker();
    const f = t.update(timingAt(0, 10, 128, true, "none"), DT, { phraseBars: 8, phraseAnchor: null, gridKey: null });
    expect(f.confidence).toBe(0);
    const g = new TimingTracker().update(timingAt(0, 10, 128, true, "analysed"), DT, { phraseBars: 8, phraseAnchor: null, gridKey: "x" });
    expect(g.confidence).toBeGreaterThan(0.5);
    expect(g.phraseSource).not.toBe("user");
  });

  it("a jump breaks continuity (no fake phrase boundary)", () => {
    const t = new TimingTracker();
    t.update(timingAt(0, 10), DT, { phraseBars: 8, phraseAnchor: null, gridKey: "k" });
    const f = t.update(timingAt(0, 100), DT, { phraseBars: 8, phraseAnchor: null, gridKey: "k" });
    expect(f.discontinuity).toBe(true);
  });

  it("structure priority: user-confirmed › analysed", () => {
    const s = trackSections([{ label: "drop", start: 60, end: 90 }], [{ kind: "breakdown", start: 60, end: 90, confidence: 0.7 }, { kind: "intro", start: 0, end: 60, confidence: 0.6 }]);
    const at70 = structureAt(0, s, 70, 128);
    expect(at70.current?.label).toBe("drop");
    expect(at70.current?.source).toBe("user");
    const at10 = structureAt(0, s, 10, 128);
    expect(at10.current?.source).toBe("analysed");
    expect(at10.next?.label).toBe("drop");
  });
});

describe("energy and events", () => {
  it("classification uses hysteresis (no flapping at a boundary)", () => {
    const edge = ENERGY_THRESHOLDS.high;
    expect(classifyEnergy(edge + 0.01, null, 0.04)).toBe("high");
    expect(classifyEnergy(edge - 0.02, "high", 0.04)).toBe("high");
    expect(classifyEnergy(edge - 0.06, "high", 0.04)).toBe("medium");
  });

  it("energy follows loud vs quiet music and stays put on brief changes (dwell)", () => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true });
    ports.state.timing = timingAt(0, 30);
    ports.state.spectra.set("master", music(0, -8));
    const a = new MusicAnalysis(ports);
    const cfg = cfgWith();
    const loud = run(a, ports, cfg, 20);
    expect(["medium", "high", "peak"]).toContain(loud.energy.level);
    ports.state.spectra.set("master", tone([{ hz: 3000, db: -70 }], 0.001));
    const brief = run(a, ports, cfg, 0.5);
    expect(brief.energy.level).toBe(loud.energy.level);
    const later = run(a, ports, cfg, 25);
    expect(["ambient", "low"]).toContain(later.energy.level);
  });

  it("known structure: drop anticipated (labelled 'anticipated') then 'at' the section; cooldown respected", () => {
    const det = new EventDetector();
    const base = { dtS: DT, energy: { instant: 0.5, smoothed: 0.5, trendShort: 0, trendLong: 0, level: "medium" as const, trend: "steady" as const, confidence: 0.8, track: null }, bass: 0.5, signal: true, settings: { confidence: 0.6, cooldownS: 8 } };
    const timing = new TimingTracker().update(timingAt(0, 50), DT, { phraseBars: 8, phraseAnchor: null, gridKey: "k" });
    const sections = trackSections(null, [{ kind: "build", start: 40, end: 60, confidence: 0.8 }, { kind: "drop", start: 60, end: 90, confidence: 0.8 }]);
    const ev1 = det.update({ ...base, now: 1000, structure: structureAt(0, sections, 50, 128), timing });
    const anticipated = ev1.find((e) => e.timing === "anticipated");
    expect(anticipated?.type).toBe("build");
    expect(anticipated?.detail).toMatch(/expected/);
    const ev2 = det.update({ ...base, now: 2000, structure: structureAt(0, sections, 61, 128), timing });
    expect(ev2.find((e) => e.type === "drop")?.timing).toBe("at");
    // The same section never fires twice.
    const ev3 = det.update({ ...base, now: 2100, structure: structureAt(0, sections, 62, 128), timing });
    expect(ev3.find((e) => e.type === "drop")).toBeUndefined();
  });

  it("inferred events are labelled as inferred and need sustained conditions", () => {
    const det = new EventDetector();
    const timing = new TimingTracker().update(timingAt(0, 50), DT, { phraseBars: 8, phraseAnchor: null, gridKey: "k" });
    const none = structureAt(null, [], null, 128);
    const e = (level: "high" | "low", instant: number) => ({ instant, smoothed: instant, trendShort: 0, trendLong: 0, level, trend: "steady" as const, confidence: 0.8, track: null });
    const all: string[] = [];
    let now = 0;
    const step = (secs: number, level: "high" | "low", bass: number) => {
      for (let i = 0; i < secs / DT; i++) {
        now += DT * 1000;
        for (const ev of det.update({ dtS: DT, now, energy: e(level, level === "high" ? 0.75 : 0.1), bass, signal: true, structure: none, timing, settings: { confidence: 0.6, cooldownS: 8 } })) all.push(`${ev.type}:${ev.source}:${ev.timing}`);
      }
    };
    step(0.2, "low", 0.1); // one short dip: nothing
    expect(all.filter((x) => !x.startsWith("phrase"))).toEqual([]);
    step(10, "high", 0.8);
    step(6, "low", 0.1);
    expect(all).toContain("breakdown:inferred:detected");
    step(1, "high", 0.9);
    expect(all).toContain("drop:inferred:detected");
  });
});

describe("reactive mapping engine", () => {
  it("curves are monotonic and bounded", () => {
    for (const c of ["linear", "exponential", "logarithmic", "sCurve", "step"] as const) {
      let prev = -1;
      for (let x = 0; x <= 1.0001; x += 0.05) {
        const y = applyCurve(x, c);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(1);
        expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = y;
      }
    }
  });

  it("threshold / input window / invert", () => {
    const m = mapping({ threshold: 0.3 });
    expect(shapeInput(0.2, m)).toBe(0);
    expect(shapeInput(1, m)).toBeGreaterThan(0.9);
    expect(shapeInput(1, { ...m, invert: true })).toBeLessThan(0.1);
  });

  it("conflicts resolve deterministically: priority, then list order — never additive", () => {
    const a = mapping({ id: "a", priority: 0, groups: ["all"] });
    const b = mapping({ id: "b", priority: 2, groups: ["all"] });
    const c = mapping({ id: "c", priority: 2, groups: ["all"] });
    const w = resolveConflicts([a, b, c], () => ["f1", "f2"]);
    expect(w.get("f1")!.get("dimmer")!.id).toBe("b");
    const w2 = resolveConflicts([a, c, b], () => ["f1"]);
    expect(w2.get("f1")!.get("dimmer")!.id).toBe("c");
  });

  it("flash-safe: brightness attack is never faster than the safe minimum", () => {
    const eng = new MappingEngine();
    const m = mapping({ id: "fast", attackMs: 0, releaseMs: 0, outMin: 0, source: { kind: "band", id: "bass", audio: null } });
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true });
    ports.state.spectra.set("master", silence());
    const a = new MusicAnalysis(ports);
    let f = run(a, ports, cfgWith(), 1);
    eng.evaluate([m], f, { dtS: DT, flashSafe: true });
    ports.state.spectra.set("master", music(0, -6));
    f = run(a, ports, cfgWith({ bands: { ...DEFAULT_BAND_SETTINGS, attackMs: 0, releaseMs: 0, smoothing: 0 } }), DT);
    eng.evaluate([m], f, { dtS: DT, flashSafe: true });
    // With an 80 ms minimum attack, one 25 ms step can't exceed 1 − e^(−25/80) ≈ 0.27.
    expect(eng.value("fast")!).toBeLessThanOrEqual(1 - Math.exp(-25 / SAFE_ATTACK_MS) + 0.02);
  });

  it("missing stems use an explicitly labelled fallback, or do nothing", () => {
    const eng = new MappingEngine();
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true });
    ports.state.spectra.set("master", music());
    const f = run(new MusicAnalysis(ports), ports, cfgWith(), 1);
    const none = mapping({ id: "n", source: { kind: "stem", id: "drums", audio: null }, fallback: "neutral" });
    const band = mapping({ id: "b", source: { kind: "stem", id: "drums", audio: null }, fallback: "band", fallbackBand: "bass" });
    eng.evaluate([none, band], f, { dtS: DT, flashSafe: false });
    expect(eng.value("n")).toBeNull();
    expect(eng.onFallback("b")).toBe(true);
    expect(eng.value("b")).not.toBeNull();
  });

  it("sanitising never throws and drops junk", () => {
    expect(sanitiseMapping(null)).toBeNull();
    expect(sanitiseMapping({ target: "laser" })).toBeNull();
    const m = sanitiseMapping({ ...DEFAULT_MAPPING, id: "x", name: "y", sensitivity: 99, depth: -4 })!;
    expect(m.sensitivity).toBeLessThanOrEqual(1);
    expect(m.depth).toBeGreaterThanOrEqual(0);
  });

  it("built-in presets cover spectrum and stems", () => {
    expect(BUILT_IN_MAPPING_PRESETS.length).toBe(10);
    expect(BUILT_IN_MAPPING_PRESETS.filter((p) => p.mappings.some((m) => m.source.kind === "stem")).length).toBe(4);
  });
});

describe("Lighting Director rules", () => {
  const baseFrame = (): AnalysisFrame => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true });
    ports.state.timing = timingAt(0, 30);
    ports.state.spectra.set("master", music());
    return run(new MusicAnalysis(ports), ports, cfgWith(), 3);
  };
  const style = BUILT_IN_STYLES.find((s) => s.id === DEFAULT_STYLE_ID)!;
  const settings = defaultIntelligence().director;

  it("is deterministic and explains itself", () => {
    const f = baseFrame();
    const a = decide({ frame: f, style, settings, sectionLooks: {}, track: null, canMove: false, recent: [], now: 1000 });
    const b = decide({ frame: f, style, settings, sectionLooks: {}, track: null, canMove: false, recent: [], now: 1000 });
    expect(a).toEqual(b);
    expect(a.reasons.length).toBeGreaterThan(0);
    expect(a.reasons.join(" ")).not.toMatch(/\bAI\b/);
  });

  it("only uses existing effect types and never strobe", () => {
    const f = baseFrame();
    for (const s of BUILT_IN_STYLES)
      for (const lvl of ["ambient", "low", "medium", "high", "peak"] as const) {
        const look = decide({ frame: f, style: s, settings, sectionLooks: {}, track: null, canMove: true, recent: [], now: 0, levelOverride: lvl });
        for (const e of look.effects) expect(e.type).not.toMatch(/strobe/i);
      }
  });

  it("no movement without calibrated heads, or when the track says no movement", () => {
    const f = baseFrame();
    const moving = BUILT_IN_STYLES.find((s) => s.complexity === 3 && s.movement > 0.3)!;
    const noHeads = decide({ frame: f, style: moving, settings, sectionLooks: {}, track: null, canMove: false, recent: [], now: 0 });
    expect(noHeads.effects.some((e) => e.settings.movement)).toBe(false);
    const off = decide({ frame: f, style: moving, settings, sectionLooks: {}, track: { movement: "off" }, canMove: true, recent: [], now: 0 });
    expect(off.effects.some((e) => e.settings.movement)).toBe(false);
  });

  it("a known section's assigned look wins; a recent drop is urgent", () => {
    const f = baseFrame();
    f.structure = { ...f.structure, deck: 0, current: { label: "chorus", start: 0, end: 60, confidence: 0.9, source: "user" } };
    const look = decide({ frame: f, style, settings, sectionLooks: { chorus: { scene: "s1", effectPreset: null, palette: null, timing: "bar", intensity: null, fadeMs: 1000 } }, track: null, canMove: false, recent: [], now: 0 });
    expect(look.scene).toBe("s1");
    const g = baseFrame();
    const drop = decide({ frame: g, style, settings, sectionLooks: {}, track: null, canMove: false, recent: [{ type: "drop", timing: "at", source: "analysed", confidence: 0.9, at: 1000, detail: "" }], now: 1100 });
    expect(drop.label).toBe("Drop");
    expect(drop.urgent).toBe(true);
  });

  it("alternative suggestions are the other energy levels, nearest first", () => {
    expect(alternativeLevels("medium").slice(0, 2).sort()).toEqual(["high", "low"]);
  });
});

describe("styles and configuration", () => {
  it("14 built-in styles with unique ids", () => {
    expect(BUILT_IN_STYLES.length).toBe(14);
    expect(new Set(BUILT_IN_STYLES.map((s) => s.id)).size).toBe(14);
    expect(sanitiseStyle({ name: "" })).toBeNull();
  });

  it("sanitising never throws on junk and start-up is always safe", () => {
    for (const junk of [null, 42, "x", [], { director: { mode: "automatic" }, reactiveOn: true, mappings: [{}, null] }]) {
      const c = atStartup(sanitiseIntelligence(junk));
      expect(c.reactiveOn).toBe(false);
      expect(c.director.mode).toBe("manual");
    }
    // Stored settings otherwise survive.
    const c = atStartup(sanitiseIntelligence({ source: "deck1", director: { mode: "automatic", style: "builtin:ambient" } }));
    expect(c.source).toBe("deck1");
    expect(c.director.style).toBe("builtin:ambient");
    // Movement is never allowed by default.
    expect(defaultIntelligence().director.automatic.movement).toBe(false);
    expect(defaultIntelligence().stopped.behaviour).not.toBe("blackout");
  });

  it("track lighting preferences are sanitised", () => {
    expect(sanitiseTrackLighting(null)).toBeNull();
    const t = sanitiseTrackLighting({ energyAdjust: 5, sections: [{ label: "drop", start: 10, end: 5 }, { label: "nope", start: 0, end: 1 }, { label: "intro", start: 0, end: 10 }] })!;
    expect(t.energyAdjust).toBe(0.3);
    expect(t.sections).toEqual([{ label: "intro", start: 0, end: 10 }]);
  });
});

/** Count flashes (pairs of opposite swings ≥ thr) in a sequence — an independent checker for the guard. */
function flashes(values: number[], thr: number): number {
  let dir = 0;
  let peak = values[0] ?? 0;
  let turns = 0;
  for (const v of values) {
    if (dir === 0) {
      if (v - peak >= thr) (dir = 1), (peak = v);
      else if (peak - v >= thr) (dir = -1), (peak = v);
    } else if (dir > 0) {
      if (v > peak) peak = v;
      else if (peak - v >= thr) (dir = -1), (peak = v), turns++;
    } else {
      if (v < peak) peak = v;
      else if (v - peak >= thr) (dir = 1), (peak = v), turns++;
    }
  }
  return turns / 2;
}

/** Max flashes in any 1 s window. */
function maxRate(values: number[], thr: number, hz = 40): number {
  let worst = 0;
  for (let s = 0; s + hz <= values.length; s += 5) worst = Math.max(worst, flashes(values.slice(s, s + hz), thr));
  return worst;
}

describe("flash guard (final output)", () => {
  const thr = Math.round(255 * DEFAULT_FLASH_GUARD.threshold);
  const drive = (fn: (t: number) => number[], seconds: number, mask: boolean[] | null = null, channels = [0]) => {
    const g = new FlashGuard();
    const out: number[][] = channels.map(() => []);
    const means: number[] = [];
    for (let k = 0; k < seconds * 40; k++) {
      const frame = new Uint8Array(512);
      fn(k / 40).forEach((v, i) => (frame[channels[i]] = v));
      if (k === 0) g.reset(1, frame);
      else g.apply(1, frame, mask, 1 / 40);
      channels.forEach((c, i) => out[i].push(frame[c]));
      if (mask) {
        let s = 0;
        let n = 0;
        mask.forEach((m, i) => {
          if (m) (s += frame[i]), n++;
        });
        means.push(s / n);
      }
    }
    return { out, means };
  };

  it("full 0 ↔ 255 square wave at 10 Hz: below 3 flashes a second", () => {
    const { out } = drive((t) => [Math.floor(t * 20) % 2 ? 255 : 0], 4);
    expect(maxRate(out[0], thr)).toBeLessThan(3);
  });

  it("repeated PARTIAL changes (30 % at 6 Hz) are limited too", () => {
    const { out } = drive((t) => [100 + (Math.floor(t * 12) % 2 ? 77 : 0)], 4);
    expect(maxRate(out[0], thr)).toBeLessThan(3);
  });

  it("alternating colours (red ↔ blue at the same brightness) are limited on each channel", () => {
    const { out } = drive((t) => (Math.floor(t * 10) % 2 ? [255, 0] : [0, 255]), 4, null, [0, 2]);
    expect(maxRate(out[0], thr)).toBeLessThan(3);
    expect(maxRate(out[1], thr)).toBeLessThan(3);
  });

  it("many fixtures each below the channel threshold but flashing together are limited as a whole", () => {
    const channels = Array.from({ length: 16 }, (_, i) => i);
    const mask = Array.from({ length: 512 }, (_, i) => i < 16);
    const small = Math.round(255 * 0.15); // below the 20 % per-channel threshold
    const { means } = drive((t) => channels.map(() => 60 + (Math.floor(t * 12) % 2 ? small : 0)), 4, mask, channels);
    expect(maxRate(means, 255 * DEFAULT_FLASH_GUARD.aggregateThreshold)).toBeLessThan(3);
  });

  it("slow musical changes pass unchanged (no over-limiting)", () => {
    const wave = (t: number) => [Math.round(127 + 120 * Math.sin(2 * Math.PI * 0.5 * t))];
    const { out } = drive(wave, 4);
    for (let k = 1; k < out[0].length; k++) expect(Math.abs(out[0][k] - wave(k / 40)[0])).toBeLessThanOrEqual(1);
  });

  it("non-light channels (pan / tilt / gobo) are never touched", () => {
    const mask = Array.from({ length: 512 }, (_, i) => i === 0);
    const { out } = drive((t) => [Math.floor(t * 20) % 2 ? 255 : 0, Math.floor(t * 20) % 2 ? 255 : 0], 2, mask, [0, 1]);
    expect(out[1].filter((v, k) => v !== (Math.floor((k / 40) * 20) % 2 ? 255 : 0)).length).toBe(0);
  });
});
