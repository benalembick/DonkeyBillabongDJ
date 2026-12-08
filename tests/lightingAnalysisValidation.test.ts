/**
 * Musical event validation on decoded audio — Phase L4 §45, extended in Phase L5 §5–7.
 *
 * Arrangements are composed from the repository's example sample pack (tests/DonkeyBillabongDJ_Example_Sample_Pack,
 * MP3s decoded through ffmpeg-static). The pack is itself SYNTHESISED, so none of this is real-music validation and
 * the user's music library is never read. See tests/helpers/eventValidation.ts.
 *
 *   A  the original 116-second L4 arrangement — kept as the regression fixture and used to TUNE the L5 rules;
 *   B  held out (128 BPM, background hiss, drum-only, bass removal, vocal-only, a gap, an abrupt quiet second track);
 *   C  held out, as five variants: normal · loud and heavily compressed · quiet (−24 dB) · variable tempo (±8 %) ·
 *      crossfader dip + one-bar bass-stem mute inside the drops.
 *
 * Reported (console): correct / missed / false, precision, recall, detection delay, confidence, candidates.
 * Asserted: what must always hold (silence, noise, labelling, candidates never acted on, a crossfader dip or a
 * one-bar mute is not a breakdown) plus a regression guard on A. Detection RATES on B / C are reported, not asserted:
 * synthetic material can't prove reliable detection.
 *
 * Baseline (L3 rules, recorded 2026-12-08): A — 0 / 4 correct, 4 false "build" events. L5 results: see
 * docs/architecture/dj-lighting-integration.md "Musical event detection".
 */
import { describe, expect, it } from "vitest";
import { defaultIntelligence } from "../src/lighting/intelligence/config";
import type { AnalysedSection } from "../src/lighting/intelligence/structure";
import { A_EXPECTED, A_SECTIONS, analyse, B_EXPECTED, B_QUIET, B_SPEED, composeA, composeB, composeC, fmt, pack, packAvailable, report, score, type CVariant, type Pack } from "./helpers/eventValidation";

const BAR = 2;

describe.skipIf(!packAvailable)("musical event validation on decoded sample-pack audio (synthetic material — not proof of reliability)", { timeout: 120_000 }, () => {
  const p = pack as Pack;
  const a = packAvailable ? composeA(p) : new Float32Array(0);

  it("A (regression fixture, tuning set) — inferred path: report; nothing in silence; labels; candidates never in events", () => {
    const run = analyse(a, null);
    const sc = score(A_EXPECTED, run.events);
    console.log(report("A — L4 §45 arrangement, live inference (tuning set)", sc, run.candidates));
    for (const s of run.events) {
      expect(s.e.source).toBe("inferred");
      expect(s.e.timing).toBe("detected");
      expect(s.e.tier).toBe("inferred");
      expect(s.e.confidence).toBeGreaterThanOrEqual(defaultIntelligence().director.eventConfidence);
    }
    for (const c of run.candidates) {
      expect(c.e.tier).toBe("candidate");
      expect(c.e.confidence).toBeLessThan(defaultIntelligence().director.eventConfidence);
    }
    expect(run.events.filter((s) => s.t > 96.5 && s.t < 100)).toEqual([]); // silence
    expect(run.levels.filter((l) => l.t > 97 && l.t < 99.5).every((l) => !l.signal)).toBe(true);
    expect(run.levels.filter((l) => l.t > 40 && l.t < 54).some((l) => l.level === "high" || l.level === "peak")).toBe(true);
    // Regression guard (L5): the L3 rules found 0 / 4 with 4 false; the L5 rules must stay at least this good.
    expect(sc.correct).toBeGreaterThanOrEqual(3);
    expect(sc.falses.length).toBeLessThanOrEqual(1);
  });

  it("A — known-structure path: drops anticipated before they happen and marked 'at' on time", () => {
    const known: AnalysedSection[] = A_SECTIONS.filter((s) => s.kind !== "silence").map((s) => ({ kind: s.kind, start: s.start, end: s.end, confidence: 0.8 }));
    const { events } = analyse(a, known);
    const at = events.filter((s) => s.e.timing === "at");
    const ant = events.filter((s) => s.e.timing === "anticipated");
    console.log(["A — known-structure path (analysed sections supplied):", ...ant.map((s) => `  anticipated: ${fmt(s)} — ${s.e.detail}`), ...at.map((s) => `  at: ${fmt(s)}`)].join("\n"));
    for (const drop of A_SECTIONS.filter((x) => x.kind === "drop")) {
      expect(ant.find((s) => s.t < drop.start && s.t >= drop.start - 8 * BAR - 0.1), `anticipation before ${drop.label}`).toBeDefined();
      expect(at.find((s) => s.e.type === "drop" && Math.abs(s.t - drop.start) <= 0.1), `"at" event for ${drop.label}`).toBeDefined();
    }
    for (const s of events) {
      expect(s.e.source).toBe("analysed");
      expect(["analysed", "anticipated"]).toContain(s.e.tier);
    }
  });

  it("B (held out, 128 BPM): report; background hiss and the quiet second track raise nothing", () => {
    const pcm = composeB(p);
    const run = analyse(pcm, null, 120 * B_SPEED);
    const sc = score(B_EXPECTED, run.events);
    console.log(report("B — held out: hiss · drum-only · bass removal · vocal-only · gap · quiet second track (128 BPM)", sc, run.candidates));
    for (const [from, to] of B_QUIET) expect(run.events.filter((s) => s.t >= from && s.t < to).map(fmt), `nothing between ${from.toFixed(1)} and ${to.toFixed(1)} s`).toEqual([]);
  });

  for (const v of ["normal", "compressed", "quiet", "tempo", "crossfader"] as CVariant[]) {
    it(`C (held out) — ${v}: report${v === "crossfader" ? "; a crossfader dip or a one-bar bass mute is not a breakdown" : ""}`, () => {
      const c = composeC(p, v);
      const run = analyse(c.pcm, null);
      const sc = score(c.expected, run.events);
      console.log(report(`C — held out, ${v}`, sc, run.candidates));
      for (const [from, to] of c.quiet) expect(run.events.filter((s) => s.e.type === "breakdown" && s.t >= from && s.t < to).map(fmt)).toEqual([]);
      for (const s of run.events) expect(s.e.tier).toBe("inferred");
    });
  }
});
