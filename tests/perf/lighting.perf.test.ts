/**
 * Phase L1 + L2 main-thread costs (serial "perf" group, npm run test:perf). Lighting runs on the renderer's main thread
 * (40 Hz output loop) and never on the audio thread; the deck worklet is unchanged by Phase L1. These are
 * simulated measurements (fake bridge, no network or USB) — not physical fixture response times.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createLightingRig, type LightingRig } from "../helpers/lightingHarness";
import { PROFILE_IDS } from "../../src/controllers/launchpad/profiles";
import type { PatchedFixture } from "../../src/lighting/fixtures";
import { IntelligentLighting } from "../../src/lighting/intelligence/IntelligentLighting";
import { FlashGuard } from "../../src/lighting/flashGuard";
import { deckSnap, envelopes, fakePorts, music, timingAt } from "../helpers/musicPorts";
import { ShowStudio } from "../../src/lighting/show/ShowStudio";
import { newClip, target } from "../../src/lighting/show/model";
import { DjLightingIntegration, type AutoDjSnapshot, type DjDeckSnapshot } from "../../src/lighting/integration/DjLightingIntegration";
import { CombinedRecorder } from "../../src/lighting/integration/CombinedRecorder";
import { DEFAULT_INTEGRATION } from "../../src/lighting/integration/types";
import { LaunchpadPerformance } from "../../src/controllers/launchpad/LaunchpadPerformance";
import { createPerformanceHost } from "../../src/controllers/launchpad/host";
import { MemoryStorage } from "../helpers/launchpadHarness";

let r: LightingRig;

/** A big rig: 64 RGBW PARs over two universes (6 channels each). */
const BIG: PatchedFixture[] = Array.from({ length: 64 }, (_, i) => ({ id: `p${i}`, name: `PAR ${i + 1}`, defId: "generic/rgbw-par", mode: "6-channel (dimmer + RGBW + strobe)", universe: i < 32 ? 1 : 2, address: (i % 32) * 6 + 1, channelCount: 6 }));

function time(n: number, fn: (i: number) => void): number {
  for (let i = 0; i < Math.min(100, n); i++) fn(i);
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn(i);
  return ((performance.now() - t0) / n) * 1000;
}

beforeEach(async () => {
  r = await createLightingRig({ fixtures: [] });
  r.svc.addUniverse();
  r.svc.setIo(2, { output: "sacn" });
  for (const f of BIG) r.svc.saveFixture(f, true);
  for (let g = 0; g < 8; g++) r.lx.createGroup(`G${g + 1}`, BIG.slice(g * 8, g * 8 + 8).map((f) => f.id));
  r.svc.arm();
});

describe("Phase L1 lighting main-thread budget (64 fixtures, 2 universes)", () => {
  it("a colour pad press, end to end (Launchpad input → controller → performance layer)", () => {
    r.lp.selectProfile(PROFILE_IDS.lightingPerformance);
    r.lx.selectAll();
    const us = time(1000, (i) => {
      r.lp.input(`pad:0:${i % 8}`, true, "hardware");
      r.lp.input(`pad:0:${i % 8}`, false, "hardware");
    });
    console.log(`lighting colour pad press: ${us.toFixed(1)} µs`);
    expect(us).toBeLessThan(5000);
  });

  it("a level change on all 64 fixtures (state update + layer render)", () => {
    r.lx.selectAll();
    r.lx.setColour("white");
    const us = time(1000, (i) => r.lx.setLevel((i % 100) / 100));
    console.log(`lighting level update (64 fixtures): ${us.toFixed(1)} µs`);
    expect(us).toBeLessThan(5000);
  });

  it("scene recall (64 fixtures)", () => {
    r.lx.selectAll();
    r.lx.setPalette("festival");
    r.lx.setLevel(0.8);
    r.lx.captureScene(1);
    r.lx.release("all");
    const us = time(500, () => r.lx.launchScene(1));
    console.log(`lighting scene recall (64 fixtures): ${us.toFixed(1)} µs`);
    expect(us).toBeLessThan(5000);
  });

  it("one 40 Hz output tick (compute 2 universes, diff, send) stays far below its 25 ms period", () => {
    r.lx.selectAll();
    r.lx.setColour("red");
    const us = time(2000, (i) => {
      if (i % 2) r.lx.setLevel((i % 50) / 50); // a change every other tick: frames go out
      r.tick();
    });
    const frames = r.bridge.frames.length;
    console.log(`lighting output tick incl. level change: ${us.toFixed(1)} µs (${((us / 25000) * 100).toFixed(2)}% of a 25 ms tick); ${frames} frames sent`);
    expect(us).toBeLessThan(5000);
  });

  it("an LED frame on each lighting profile", () => {
    for (const id of [PROFILE_IDS.lightingPerformance, PROFILE_IDS.lightingColours, PROFILE_IDS.lightingDimmer, PROFILE_IDS.lightingScenes, PROFILE_IDS.lightingDiagnostics]) {
      r.lp.selectProfile(id);
      const us = time(500, (i) => {
        r.lx.setLevel((i % 10) / 10);
        r.lp.refreshNow();
      });
      console.log(`LED frame ${id}: ${us.toFixed(1)} µs`);
      expect(us).toBeLessThan(10000);
    }
  });
});

/** Phase L2: n fixtures = (n − 8) RGBW PARs + 8 calibrated moving heads, 32 fixtures per universe. */
async function rigOf(n: number): Promise<LightingRig> {
  const q = await createLightingRig({ fixtures: [] });
  const fixtures: PatchedFixture[] = [];
  for (let i = 0; i < n; i++) {
    const u = Math.floor(i / 32) + 1;
    const head = i >= n - 8;
    fixtures.push(head ? { id: `h${i}`, name: `Head ${i}`, defId: "generic/moving-head", mode: "11-channel", universe: u, address: (i % 32) * 12 + 1, channelCount: 11 } : { id: `p${i}`, name: `PAR ${i}`, defId: "generic/rgbw-par", mode: "6-channel (dimmer + RGBW + strobe)", universe: u, address: (i % 32) * 12 + 1, channelCount: 6 });
  }
  for (let u = 2; u <= Math.ceil(n / 32); u++) {
    q.svc.addUniverse();
    q.svc.setIo(u, { output: "sacn" });
  }
  for (const f of fixtures) q.svc.saveFixture(f, true);
  for (const f of fixtures.filter((x) => x.id.startsWith("h"))) q.lx.saveCalibration(f.id, { enabled: true, maxSpeed: 1 });
  q.svc.arm();
  return q;
}

describe("Phase L2 effects main-thread budget", () => {
  for (const n of [16, 64, 128]) {
    it(`one 40 Hz tick with colour + brightness + movement effects (${n} fixtures)`, async () => {
      const q = await rigOf(n);
      q.lx.selectAll();
      q.lx.setColour("red");
      expect(q.lx.startEffect("rainbow")).toBeNull();
      expect(q.lx.startEffect("chase")).toBeNull();
      expect(q.lx.startEffect("circle")).toBeNull();
      const us = time(1000, () => {
        q.h.timers.advance(25);
        q.tick();
      });
      console.log(`L2 effects tick (${n} fixtures, 3 effects): ${us.toFixed(1)} µs (${((us / 25000) * 100).toFixed(2)}% of a 25 ms tick)`);
      expect(us).toBeLessThan(n <= 64 ? 5000 : 10000);
    });
  }

  it("an LED frame on each L2 profile (64 fixtures, effects running)", async () => {
    const q = await rigOf(64);
    q.lx.selectAll();
    q.lx.startEffect("pulse");
    for (const id of [PROFILE_IDS.lightingEffects, PROFILE_IDS.lightingFxMixer, PROFILE_IDS.lightingMixer, PROFILE_IDS.fixtureParameters, PROFILE_IDS.movingHeadPosition, PROFILE_IDS.movingHeadPatterns]) {
      q.lp.selectProfile(id);
      const us = time(300, () => {
        q.h.timers.advance(25);
        q.tick();
        q.lp.refreshNow();
      });
      console.log(`LED frame + tick ${id}: ${us.toFixed(1)} µs`);
      expect(us).toBeLessThan(15000);
    }
  });
});

/**
 * Phase L3: music-reactive lighting on top of L2 — the same rig and effects, measured without and then with the
 * analysis (synthetic spectra, 40 Hz), six reactive mappings and the Director in Automatic. Fake ports: the FFT
 * itself is the browser's AnalyserNode (native), so only the JavaScript side is measured here.
 */
describe("Phase L3 reactive main-thread budget", () => {
  const setupIntel = (q: LightingRig) => {
    const ports = fakePorts();
    ports.state.decks[0] = deckSnap({ playing: true, stemsEnabled: true, stemReadiness: "ready", stemsAtPlayhead: true });
    ports.state.envelopes[0] = envelopes((s, t) => 0.3 + 0.3 * Math.sin(t * (s.length + 3)));
    ports.state.timing = timingAt(0, 30);
    const loud = music(0, -8);
    const quiet = music(-12, -20);
    let k = 0;
    ports.spectrum = (tap) => (tap === "master" || tap === 0 ? (k++ % 16 < 8 ? loud : quiet) : null);
    const intel = new IntelligentLighting({ lx: q.lx, host: q.svc, ports, now: () => q.h.timers.now() });
    return { intel, ports };
  };

  for (const n of [16, 64, 128]) {
    it(`one 40 Hz tick: L2 effects vs + analysis, 6 mappings and the Director (${n} fixtures)`, async () => {
      const q = await rigOf(n);
      q.lx.selectAll();
      q.lx.setColour("red");
      q.lx.startEffect("rainbow");
      q.lx.startEffect("chase");
      q.lx.startEffect("circle");
      const tickOnce = () => {
        q.h.timers.advance(25);
        q.tick();
      };
      const l2 = time(1000, tickOnce);
      const { intel, ports } = setupIntel(q);
      const all = { groups: ["all"], fixtures: [] as string[] };
      intel.createMapping({ ...all, source: { kind: "band", id: "bass", audio: null }, target: "dimmer" });
      intel.createMapping({ ...all, source: { kind: "band", id: "mid", audio: null }, target: "hue" });
      intel.createMapping({ ...all, source: { kind: "band", id: "high", audio: null }, target: "fxSpeed" });
      intel.createMapping({ ...all, source: { kind: "stem", id: "drums", audio: null }, target: "fxIntensity" });
      intel.createMapping({ ...all, source: { kind: "stem", id: "vocals", audio: null }, target: "white", priority: 1 });
      intel.createMapping({ ...all, source: { kind: "energy", audio: null }, target: "colourIntensity" });
      intel.setReactive(true);
      intel.setMode("automatic");
      const l3 = time(1000, () => {
        ports.advance(0.025);
        tickOnce();
      });
      console.log(`L3 tick (${n} fixtures): L2 ${l2.toFixed(1)} µs → with analysis + 6 mappings + Director ${l3.toFixed(1)} µs (+${(l3 - l2).toFixed(1)} µs; ${((l3 / 25000) * 100).toFixed(2)}% of a 25 ms tick)`);
      expect(intel.currentLook()).not.toBeNull();
      expect(l3).toBeLessThan(n <= 64 ? 6000 : 12000);
    });
  }

  it("analysis frame alone (master source, bands, stems, energy, events)", async () => {
    const q = await rigOf(16);
    const { intel, ports } = setupIntel(q);
    const cfg = intel.config;
    let t = 0;
    const us = time(4000, () => {
      ports.advance(0.025);
      t += 25;
      intel.analysis.update(t, 0.025, cfg);
    });
    console.log(`L3 analysis frame: ${us.toFixed(1)} µs`);
    expect(us).toBeLessThan(1000);
  });

  it("final-output flash guard on a full universe", () => {
    const g = new FlashGuard();
    const frame = new Uint8Array(512);
    g.reset(1, frame);
    const us = time(4000, (i) => {
      for (let c = 0; c < 512; c++) frame[c] = (i * 7 + c) & 255;
      g.apply(1, frame, null, 0.025);
    });
    console.log(`flash guard (512 channels): ${us.toFixed(1)} µs`);
    expect(us).toBeLessThan(1000);
  });

  it("an LED frame on each L3 profile (64 fixtures, analysis running)", async () => {
    const q = await rigOf(64);
    const { intel, ports } = setupIntel(q);
    const lp = q.makeLaunchpad(intel);
    intel.createMapping({ groups: ["all"], fixtures: [] });
    intel.setReactive(true);
    for (const id of [PROFILE_IDS.spectrumReactive, PROFILE_IDS.stemReactive, PROFILE_IDS.musicalStructure, PROFILE_IDS.intelligentLighting, PROFILE_IDS.reactiveMixer, PROFILE_IDS.reactivePerformance]) {
      lp.selectProfile(id);
      const us = time(300, () => {
        ports.advance(0.025);
        q.h.timers.advance(25);
        q.tick();
        lp.refreshNow();
      });
      console.log(`LED frame + tick ${id}: ${us.toFixed(1)} µs`);
      expect(us).toBeLessThan(15000);
    }
  });
});

/**
 * Phase L4: the Show Studio on top of L2 / L3 — shows of 8 / 16 / 64 tracks (colour, brightness with an
 * automation lane, and an effect clip per track, spread over 16 fixture groups) on a 128-fixture rig; transport
 * seek, clip launch, recording overhead and an LED frame on each L4 profile. Same thresholds as L3 (never relaxed).
 */
describe("Phase L4 show studio main-thread budget", () => {
  const studio = async (n: number, tracks: number) => {
    const q = await rigOf(n);
    const ids = q.lx.fixtures().map((f) => f.id);
    const groups: string[] = [];
    for (let g = 0; g < 16; g++) {
      const made = q.lx.createGroup(`S${g + 1}`, ids.filter((_, i) => i % 16 === g));
      if (typeof made === "string") throw new Error(made);
      groups.push(made.id);
    }
    const show = new ShowStudio({ lx: q.lx, host: q.svc, scheduler: q.h.scheduler, log: q.h.log, now: () => q.h.timers.now() });
    const s = show.createShow({ name: `Perf ${tracks}`, tempo: { source: "fixed", bpm: 128 }, duration: 256 }, 0)!;
    for (let t = 0; t < tracks; t++) {
      show.addTrack(s.id, { target: target([groups[t % 16]]), name: `T${t}` });
      const tid = show.show(s.id)!.tracks[t].id;
      const hue = `#${((t * 2654435761) >>> 8).toString(16).padStart(6, "0").slice(0, 6)}`;
      show.addClip(s.id, tid, newClip("colour", 0, 128, { data: { kind: "colour", colour: hue, paletteId: null } }));
      show.addClip(s.id, tid, newClip("brightness", 0, 256, { data: { kind: "brightness", from: 0.2, to: 1, curve: "smooth" }, lanes: [{ id: `l${t}`, param: "dimmer", enabled: true, keyframes: Array.from({ length: 16 }, (_, k) => ({ t: k * 16, v: (k % 4) / 4, interp: "linear" as const })) }] }));
      show.addClip(s.id, tid, newClip("effect", 128, 128, { data: { kind: "effect", type: t % 2 ? "pulse" : "chase", presetId: null, settings: { speed: { unit: "beats", value: 2 } } } }));
      show.assignSlot(s.id, tid, 0, newClip("colour", 0, 8, { data: { kind: "colour", colour: "#ffffff", paletteId: null } }), { quantize: "immediate" });
    }
    return { q, show, s: show.show(s.id)! };
  };
  const tickOnce = (q: LightingRig) => {
    q.h.timers.advance(25);
    q.tick();
  };

  for (const tracks of [8, 16, 64]) {
    it(`one 40 Hz tick: L2 effects vs + a ${tracks}-track show playing (128 fixtures)`, async () => {
      const { q, show, s } = await studio(128, tracks);
      q.lx.selectAll();
      q.lx.setColour("red");
      q.lx.startEffect("rainbow");
      q.lx.startEffect("chase");
      q.lx.startEffect("circle");
      const base = time(600, () => tickOnce(q));
      q.lx.release("all");
      show.play(s.id);
      const us = time(1000, () => tickOnce(q));
      console.log(`L4 tick (${tracks} tracks, 128 fixtures): L2 effects ${base.toFixed(1)} µs → show ${us.toFixed(1)} µs (${((us / 25000) * 100).toFixed(2)}% of a 25 ms tick)`);
      expect(show.transport.playing).toBe(true);
      expect(us).toBeLessThan(12000);
    });
  }

  it("transport seek, clip launch and recording overhead (64 tracks, 128 fixtures)", async () => {
    const { q, show, s } = await studio(128, 64);
    show.play(s.id);
    tickOnce(q);
    const seek = time(500, (i) => {
      show.seek((i * 37) % 256);
      tickOnce(q);
    });
    const launch = time(300, (i) => {
      show.launchSlot(0, i % 8);
      tickOnce(q);
    });
    show.stopAllClips();
    const plain = time(300, (i) => {
      q.lx.selectGroup(q.lx.groups()[i % 16].id);
      q.lx.setColour(i % 2 ? "#ff0000" : "#0000ff", { quantize: "immediate" });
      tickOnce(q);
    });
    expect(show.startRecording("capture")).toBeNull();
    const rec = time(300, (i) => {
      q.lx.selectGroup(q.lx.groups()[i % 16].id);
      q.lx.setColour(i % 2 ? "#ff0000" : "#0000ff", { quantize: "immediate" });
      tickOnce(q);
    });
    show.stopRecording();
    console.log(`L4 seek + tick ${seek.toFixed(1)} µs · launch + tick ${launch.toFixed(1)} µs · colour + tick ${plain.toFixed(1)} µs → while recording ${rec.toFixed(1)} µs (+${(rec - plain).toFixed(1)} µs)`);
    expect(seek).toBeLessThan(12000);
    expect(launch).toBeLessThan(12000);
    expect(rec).toBeLessThan(12000);
  });

  it("an LED frame on each L4 profile (64 fixtures, a 16-track show playing)", async () => {
    const { q, show, s } = await studio(64, 16);
    const lp = q.makeLaunchpad(undefined, show);
    show.play(s.id);
    show.focusLauncher({ showId: s.id });
    for (const id of [PROFILE_IDS.stepSequencer, PROFILE_IDS.patternPerformance, PROFILE_IDS.automation, PROFILE_IDS.clipLauncher, PROFILE_IDS.liveRecorder, PROFILE_IDS.showPerformance]) {
      lp.selectProfile(id);
      const us = time(300, () => {
        tickOnce(q);
        lp.refreshNow();
      });
      console.log(`LED frame + tick ${id}: ${us.toFixed(1)} µs`);
      expect(us).toBeLessThan(15000);
    }
  });
});

describe("Phase L5 DJ ↔ lighting integration main-thread budget (same thresholds as L4)", () => {
  const tickOnce = (q: LightingRig) => {
    q.h.timers.advance(25);
    q.tick();
  };
  const setup = async (tracks: number) => {
    const q = await rigOf(128);
    const ids = q.lx.fixtures().map((f) => f.id);
    const groups: string[] = [];
    for (let g = 0; g < 16; g++) {
      const made = q.lx.createGroup(`S${g + 1}`, ids.filter((_, i) => i % 16 === g));
      if (typeof made === "string") throw new Error(made);
      groups.push(made.id);
    }
    const timing = [timingAt(0, 32, 128), timingAt(1, 0, 128)];
    const decks: DjDeckSnapshot[] = ["a", "b"].map((ref) => ({ ready: true, playing: true, ref, title: ref, outputGain: 1, assign: "A", hotcues: [1, 2, 3, 4, null, null, null, null], loop: false, roll: null, slipping: false, stemsMuted: [false, false, false, false] }));
    let snap: AutoDjSnapshot = { status: "ACTIVE", deck: 0, current: "a", next: "b", transition: null, nextSeconds: 20, message: "" };
    const show = new ShowStudio({ lx: q.lx, host: q.svc, scheduler: q.h.scheduler, log: q.h.log, now: () => q.h.timers.now(), ports: { deckTiming: (i) => timing[i] ?? null, deckTrack: (i) => ({ ref: decks[i]?.ref ?? null, title: null }), masterDeck: () => 0, deckCount: () => 2 } });
    const mk = (name: string, ref: string) => {
      const s = show.createShow({ name, mode: "track", trackRef: ref, tempo: { source: "master", bpm: 128 }, duration: 256 }, 0)!;
      for (let t = 0; t < tracks; t++) {
        show.addTrack(s.id, { target: target([groups[t % 16]]), name: `T${t}` });
        const tid = show.show(s.id)!.tracks[t].id;
        show.addClip(s.id, tid, newClip("colour", 0, 128, { data: { kind: "colour", colour: t % 2 ? "#ff2000" : "#0040ff", paletteId: null } }));
        show.addClip(s.id, tid, newClip("brightness", 0, 256, { data: { kind: "brightness", from: 0.2, to: 1, curve: "smooth" }, lanes: [{ id: `l${t}`, param: "dimmer", enabled: true, keyframes: Array.from({ length: 16 }, (_, k) => ({ t: k * 16, v: (k % 4) / 4, interp: "linear" as const })) }] }));
      }
      return show.show(s.id)!;
    };
    const sa = mk("A show", "a");
    const sb = mk("B show", "b");
    const dj = new DjLightingIntegration({ host: q.svc, lx: q.lx, shows: show, now: () => q.h.timers.now(), ports: { decks: () => decks, crossfader: () => 0.5, masterDeck: () => snap.deck, autoDj: () => snap, trackLighting: () => null, setShowFor: (ref) => (ref === "a" ? sa.id : ref === "b" ? sb.id : null), msToBoundary: () => 100, msPerBeat: () => 60000 / 128 } });
    return { q, show, dj, sa, sb, setSnap: (s: AutoDjSnapshot) => (snap = s), getSnap: () => snap };
  };

  it("integration disabled vs absent: minimal overhead (128 fixtures)", async () => {
    const q = await rigOf(128);
    q.lx.selectAll();
    q.lx.setColour("red");
    q.lx.startEffect("chase");
    const show = new ShowStudio({ lx: q.lx, host: q.svc, scheduler: q.h.scheduler, log: q.h.log, now: () => q.h.timers.now() });
    const absent = time(800, () => tickOnce(q));
    const dj = new DjLightingIntegration({ host: q.svc, lx: q.lx, shows: show, now: () => q.h.timers.now(), ports: { decks: () => [], crossfader: () => 0, masterDeck: () => 0, autoDj: () => ({ status: "OFF", deck: 0, current: null, next: null, transition: null, nextSeconds: null, message: "" }), trackLighting: () => null } });
    const disabled = time(800, () => tickOnce(q));
    console.log(`L5 tick, integration absent ${absent.toFixed(1)} µs → present but disabled ${disabled.toFixed(1)} µs (+${(disabled - absent).toFixed(1)} µs)`);
    expect(dj.config().enabled).toBe(false);
    expect(disabled).toBeLessThan(12000);
  });

  for (const tracks of [16, 64]) {
    it(`Auto DJ lighting transition blending two ${tracks}-track set shows + triggers (128 fixtures)`, async () => {
      const { q, dj, setSnap, getSnap } = await setup(tracks);
      dj.update({ enabled: true, triggersEnabled: true, autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "setShow" }, blend: { source: "autodj", curve: "equalPower" } });
      for (let i = 0; i < 8; i++) dj.saveTrigger({ name: `T${i}`, event: "hotcue", cue: i % 4, action: "dim", intensity: 0.8, enabled: true, durationBeats: 2, cooldownMs: 250 });
      setSnap({ ...getSnap(), status: "TRANSITIONING", transition: { outDeck: 0, inDeck: 1, progress: 0, incoming: "b", preparedId: null, seconds: 30 } });
      tickOnce(q);
      const us = time(1000, (i) => {
        setSnap({ ...getSnap(), transition: { ...getSnap().transition!, progress: (i % 1000) / 1000 } });
        if (i % 10 === 0) dj.onCommand({ action: `deck1.hotcue.${(i % 4) + 1}`, value: 1, source: "midi" });
        tickOnce(q);
      });
      console.log(`L5 transition tick (${tracks}-track set shows, 128 fixtures, triggers firing): ${us.toFixed(1)} µs (${((us / 25000) * 100).toFixed(2)}% of a tick) · state ${dj.transition().state}`);
      expect(dj.transition().state).toMatch(/started|progressing/);
      expect(us).toBeLessThan(12000);
    });
  }

  it("rapid DJ triggering: 1000 hot cue presses (trigger processing only)", async () => {
    const { q, dj } = await setup(8);
    dj.update({ enabled: true, triggersEnabled: true });
    for (let i = 0; i < 16; i++) dj.saveTrigger({ name: `T${i}`, event: "hotcue", action: "dim", intensity: 0.8, enabled: true, durationBeats: 1, cooldownMs: 250 });
    tickOnce(q); // the first frame records the decks' hot cues
    const us = time(1000, (i) => {
      dj.onCommand({ action: `deck1.hotcue.${(i % 4) + 1}`, value: 1, source: "midi" });
      if (i % 4 === 0) q.h.timers.advance(30); // ~33 presses / s
    });
    // History is bounded (60): it now holds the latest cooldown rejections. Past the cooldown a press fires again.
    q.h.timers.advance(300);
    dj.onCommand({ action: "deck1.hotcue.1", value: 1, source: "midi" });
    expect(dj.triggers.recent()[0].result).toBe("fired");
    expect(dj.triggers.recent().length).toBeLessThanOrEqual(60);
    console.log(`L5 trigger processing per DJ command (16 triggers): ${us.toFixed(1)} µs · active accents ${dj.triggers.active().length} (cap 12)`);
    expect(dj.triggers.active().length).toBeLessThanOrEqual(12);
    expect(us).toBeLessThan(1000);
  });

  it("combined recording overhead (64-track set show playing, 128 fixtures)", async () => {
    const { q, show, dj, sa } = await setup(64);
    show.followDeckShow(sa.id, 0);
    let timer: (() => void) | null = null;
    const rec = new CombinedRecorder({ dj, shows: show, now: () => q.h.timers.now(), positions: () => [10, 0], every: (fn) => ((timer = fn), () => (timer = null)) });
    const plain = time(500, (i) => {
      q.lx.selectGroup(q.lx.groups()[i % 16].id);
      q.lx.setColour(i % 2 ? "#ff0000" : "#0000ff", { quantize: "immediate" });
      tickOnce(q);
    });
    rec.start();
    const recording = time(500, (i) => {
      q.lx.selectGroup(q.lx.groups()[i % 16].id);
      q.lx.setColour(i % 2 ? "#ff0000" : "#0000ff", { quantize: "immediate" });
      if (i % 10 === 0) (timer as (() => void) | null)?.();
      dj.onCommand({ action: "deck1.beatjump.forward", value: 1, source: "midi" });
      tickOnce(q);
    });
    rec.stop();
    console.log(`L5 colour + tick ${plain.toFixed(1)} µs → while combined-recording ${recording.toFixed(1)} µs (+${(recording - plain).toFixed(1)} µs) · ${rec.sessions()[0].events.length} events`);
    expect(recording).toBeLessThan(12000);
  }, 15_000);

  it("an LED frame on each hybrid profile (64 fixtures, Auto DJ transition running)", async () => {
    const { q, show, dj, setSnap, getSnap } = await setup(16);
    dj.update({ enabled: true, autoDj: { ...DEFAULT_INTEGRATION.autoDj, mode: "hybrid" } });
    setSnap({ ...getSnap(), status: "TRANSITIONING", transition: { outDeck: 0, inDeck: 1, progress: 0.4, incoming: "b", preparedId: null, seconds: 30 } });
    const lp = new LaunchpadPerformance({ host: createPerformanceHost({ bus: q.h.bus, engine: q.h.engine, production: q.h.sampler, workspace: q.h.workspace, lighting: q.lx, show, dj, now: () => q.h.timers.now() }), log: q.h.log, storage: new MemoryStorage(), timers: q.h.timers });
    for (const id of [PROFILE_IDS.djLighting, PROFILE_IDS.autoDjLighting, PROFILE_IDS.stemsLighting, PROFILE_IDS.transitionLighting, PROFILE_IDS.setLighting, PROFILE_IDS.hybridCreative]) {
      lp.selectProfile(id);
      const us = time(300, () => {
        tickOnce(q);
        lp.refreshNow();
      });
      console.log(`LED frame + tick ${id}: ${us.toFixed(1)} µs`);
      expect(us).toBeLessThan(15000);
    }
  }, 10_000);
});
