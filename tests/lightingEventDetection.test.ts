/**
 * Phase L5A: musical event detection corrections (spec §5–6). Absolute vs relative evidence, the silence gate and
 * gain freeze, bass absence that automatic gain can't hide, false-trigger prevention and confidence tiers.
 * Synthetic spectra only (tests/helpers/musicPorts) — decoded-audio validation is in lightingAnalysisValidation.
 */
import { describe, expect, it } from "vitest";
import { BandAnalyser } from "../src/lighting/intelligence/spectrum";
import { EventDetector, type EventEvidence } from "../src/lighting/intelligence/energy";
import { MusicAnalysis } from "../src/lighting/intelligence/MusicAnalysis";
import { defaultIntelligence } from "../src/lighting/intelligence/config";
import { DEFAULT_BAND_SETTINGS, type EnergyFrame } from "../src/lighting/intelligence/types";
import { structureAt, TimingTracker } from "../src/lighting/intelligence/structure";
import { deckSnap, fakePorts, music, silence, timingAt, tone } from "./helpers/musicPorts";

const DT = 1 / 40;
const settings = { ...DEFAULT_BAND_SETTINGS, edges: [...DEFAULT_BAND_SETTINGS.edges] };
const feed = (a: BandAnalyser, read: ReturnType<typeof music>, secs: number) => {
  for (let i = 0; i < secs / DT; i++) a.update(read, settings, DT);
};

describe("absolute evidence vs automatic gain (BandAnalyser)", () => {
  it("bass that stops is reported absent even after the automatic gain has adapted (the L4 §45 defect)", () => {
    const a = new BandAnalyser();
    feed(a, music(0, -20), 20); // a full mix with bass
    expect(a.bassEvidence().present).toBe(true);
    feed(a, music(0, -70), 12); // the bass instrument stops (−50 dB); everything else continues
    // The normalised (auto-gained) bass level can still read noticeably above zero…
    expect(a.frame.bass.level).toBeGreaterThanOrEqual(0);
    // …but the absolute evidence says the bass is gone.
    expect(a.bassEvidence().present).toBe(false);
    expect(a.bassEvidence().presence).toBeLessThan(0.2);
    feed(a, music(0, -20), 2);
    expect(a.bassEvidence().present).toBe(true);
  });

  it("silence gate: below it the source is silent, levels read 0 and the references freeze", () => {
    const a = new BandAnalyser();
    feed(a, music(0, -20), 10);
    const ref = a.frame.bass.refDb!;
    feed(a, silence(), 10);
    expect(a.silent).toBe(true);
    expect(a.level).toBeLessThan(0.01);
    expect(a.frame.bass.refDb).toBe(ref); // frozen: silence never re-normalises the references
  });

  it("background noise below the gate never becomes apparent musical activity, however long it lasts", () => {
    const a = new BandAnalyser();
    const hiss = tone([{ hz: 6000, db: -95, width: 200 }, { hz: 80, db: -95, width: 4 }], 0.0005); // ≈ −66 dBFS
    feed(a, hiss, 30);
    expect(a.silent).toBe(true);
    expect(a.level).toBeLessThan(0.01);
    for (const b of Object.values(a.frame)) expect(b.raw).toBe(0);
    expect(a.bassEvidence().present).toBe(false);
  });

  it("gaps between notes don't count as silence (the gate falls 60 dB/s); a real stop does within ~1 s", () => {
    const a = new BandAnalyser();
    for (let k = 0; k < 20; k++) {
      feed(a, music(-10, -20), 0.2);
      feed(a, silence(), 0.1);
      expect(a.silent).toBe(false);
    }
    feed(a, silence(), 1.2);
    expect(a.silent).toBe(true);
  });

  it("baseline recovery: after a gap of ≥ 3 s the references re-learn from the new material", () => {
    const a = new BandAnalyser();
    feed(a, music(0, -10), 20); // loud track
    feed(a, silence(), 4);
    feed(a, music(-24, -34), 6); // a much quieter next track
    expect(a.bassEvidence().present).toBe(true); // its bass counts as present against ITS level, not the old track's
  });
});

const energy = (level: EnergyFrame["level"], instant: number, trendShort = 0): EnergyFrame => ({ instant, smoothed: instant, trendShort, trendLong: 0, level, trend: trendShort > 0.06 ? "building" : "steady", confidence: 0.8, track: null });
const timing = new TimingTracker().update(timingAt(0, 50, 120), DT, { phraseBars: 8, phraseAnchor: null, gridKey: "k" });
const none = structureAt(null, [], null, 120);
const ev = (o: Partial<EventEvidence>): EventEvidence => ({ bassPresence: 1, bassPresent: true, levelRel: 0.8, onsetRate: 2, flux: 0.1, silent: false, levelDb: -12, lowRiseDb: 0, hfDb: -40, ...o });

function drive(det: EventDetector, steps: { secs: number; e: EnergyFrame; x: EventEvidence }[], confidence = 0.6) {
  const out: { type: string; tier?: string; t: number }[] = [];
  const cands: { type: string; tier?: string }[] = [];
  let now = 0;
  for (const s of steps)
    for (let i = 0; i < s.secs / DT; i++) {
      now += DT * 1000;
      for (const e of det.update({ dtS: DT, now, energy: s.e, bass: s.x.bassPresence, signal: !s.x.silent, structure: none, timing, settings: { confidence, cooldownS: 8 }, evidence: s.x })) if (e.type !== "phrase") out.push({ type: e.type, tier: e.tier, t: now / 1000 });
      cands.push(...det.candidates.map((c) => ({ type: c.type, tier: c.tier })));
    }
  return { out, cands };
}

describe("event classification (EventDetector, Phase L5)", () => {
  it("breakdown needs a full passage, then 2+ bars without bass; the drop needs the bass back AND a level jump", () => {
    const det = new EventDetector();
    const { out } = drive(det, [
      { secs: 12, e: energy("high", 0.75), x: ev({ levelDb: -10 }) },
      { secs: 8, e: energy("low", 0.25), x: ev({ bassPresent: false, bassPresence: 0, levelDb: -20, onsetRate: 0.5 }) },
      { secs: 3, e: energy("high", 0.8), x: ev({ levelDb: -9 }) },
    ]);
    expect(out.map((e) => `${e.type}:${e.tier}`)).toEqual(["breakdown:inferred", "drop:inferred"]);
  });

  it("a quiet kick creeping in (bass returns without a level jump) is not a drop", () => {
    const det = new EventDetector();
    const { out } = drive(det, [
      { secs: 12, e: energy("low", 0.3), x: ev({ bassPresent: false, bassPresence: 0, levelDb: -25 }) },
      { secs: 4, e: energy("low", 0.32), x: ev({ bassPresent: true, levelDb: -24.5 }) },
    ]);
    expect(out.filter((e) => e.type === "drop")).toEqual([]);
  });

  it("nothing is inferred before the signal has been stable for 4 bars (no 'build' because music started)", () => {
    const det = new EventDetector();
    let db = -40;
    const steps = Array.from({ length: 30 }, () => ({ secs: 0.25, e: energy("low", 0.3, 0.2), x: ev({ bassPresent: false, bassPresence: 0, levelDb: (db += 1) }) }));
    expect(drive(det, steps).out).toEqual([]); // 7.5 s < 4 bars (8 s at 120 BPM)
  });

  it("a gradual rise in real level is a build; a sudden jump is not", () => {
    const gradual = new EventDetector();
    let db = -30;
    const steady = { secs: 10, e: energy("medium", 0.45), x: ev({ bassPresent: false, bassPresence: 0, levelDb: -30 }) };
    const ramp = Array.from({ length: 64 }, () => ({ secs: 0.25, e: energy("medium", 0.5, 0.1), x: ev({ bassPresent: false, bassPresence: 0, levelDb: (db += 0.25) }) }));
    expect(drive(gradual, [steady, ...ramp]).out.map((e) => e.type)).toContain("build");
    const jump = new EventDetector();
    expect(drive(jump, [steady, { secs: 8, e: energy("medium", 0.55), x: ev({ bassPresent: false, bassPresence: 0, levelDb: -18 }) }]).out).toEqual([]);
  });

  it("below the confidence threshold a rule only yields a candidate — never an event", () => {
    const det = new EventDetector();
    const { out, cands } = drive(
      det,
      [
        { secs: 12, e: energy("high", 0.75), x: ev({ levelDb: -10 }) },
        { secs: 8, e: energy("low", 0.25), x: ev({ bassPresent: false, bassPresence: 0, levelDb: -20, onsetRate: 0.5 }) },
      ],
      0.95,
    );
    expect(out).toEqual([]);
    expect(cands.some((c) => c.type === "breakdown" && c.tier === "candidate")).toBe(true);
  });

  it("a whole-mix dip (crossfader) with the bass still relatively present is not a breakdown", () => {
    const det = new EventDetector();
    const { out } = drive(det, [
      { secs: 12, e: energy("high", 0.75), x: ev({ levelDb: -10 }) },
      { secs: 6, e: energy("medium", 0.45), x: ev({ levelDb: -22, levelRel: 0.3 }) }, // quieter, bass still there
    ]);
    expect(out).toEqual([]);
  });

  it("3 s of silence or a timing discontinuity resets live inference (no drop across a track change)", () => {
    const det = new EventDetector();
    const { out } = drive(det, [
      { secs: 12, e: energy("high", 0.75), x: ev({ levelDb: -10 }) },
      { secs: 6, e: energy("low", 0.2), x: ev({ bassPresent: false, bassPresence: 0, silent: true, levelDb: -120 }) },
      { secs: 3, e: energy("high", 0.8), x: ev({ levelDb: -9 }) },
    ]);
    expect(out.filter((e) => e.type === "drop" || e.type === "breakdown")).toEqual([]);
  });
});

describe("analysis frame (MusicAnalysis)", () => {
  it("publishes the absolute evidence and candidates separately; signal follows the silence gate", () => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true, position: 0 });
    ports.state.timing = timingAt(0, 0, 120);
    const a = new MusicAnalysis(ports);
    const cfg = defaultIntelligence();
    ports.state.spectra.set("master", music(0, -20));
    let f = a.update(0, DT, cfg);
    for (let i = 1; i < 200; i++) {
      ports.advance(DT);
      f = a.update(i * 25, DT, cfg);
    }
    expect(f.signal).toBe(true);
    expect(f.evidence?.bassPresent).toBe(true);
    expect(Array.isArray(f.candidates)).toBe(true);
    ports.state.spectra.set("master", silence());
    for (let i = 200; i < 260; i++) {
      ports.advance(DT);
      f = a.update(i * 25, DT, cfg);
    }
    expect(f.signal).toBe(false);
    expect(f.evidence?.silent).toBe(true);
  });
});
