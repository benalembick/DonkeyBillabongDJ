/**
 * Live stems (Phase 2B): engine stem layers (mute, solo, momentary holds, trim), the StemPerformance service
 * (readiness, quantised requests, atomic swaps, presets, preparation) and the catalogue actions.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness, MemoryKV, track, type Harness } from "./helpers/launchpadHarness";
import { BUILT_IN_PRESETS, PRESET_SCHEMA, STEM_LEVELS_DB, StemPerformance, gainLevel, levelGain } from "../src/stems/StemPerformance";
import type { BeatGrid } from "../src/core/engine/DJEngine";

let h: Harness;
const stems = (d: number) => h.engine.getState().decks[d].stems;
const gains = (d: number) => h.engine.stemGains(d);
const lastMix = (d: number) => [...h.audio.calls].reverse().find((c) => c.fn === "stemsMix" && c.deck === d)?.args as [boolean, number[], { at: number }[]] | undefined;
const grid = (): BeatGrid => ({ bpm: 120, firstBeat: 0, confidence: 2, source: "analysis" });
const now = (op: Parameters<StemPerformance["request"]>[0]) => h.stems.request(op, { source: "test", quantize: "immediate" });

beforeEach(async () => {
  h = await createHarness({ loadDecks: 4 });
  for (let d = 0; d < 4; d++) h.engine.setBeatGrid(d, grid());
});

describe("stem engine layers", () => {
  it("mute and unmute", () => {
    now({ op: "mute", deck: 0, stem: 0, mode: "mute" });
    expect(gains(0)).toEqual([0, 1, 1, 1]);
    expect(stems(0).enabled).toBe(true);
    now({ op: "mute", deck: 0, stem: 0, mode: "unmute" });
    expect(gains(0)).toEqual([1, 1, 1, 1]);
  });

  it("several solos: only soloed (and unmuted) stems play", () => {
    now({ op: "solo", deck: 0, stem: 1, mode: "toggle" });
    now({ op: "solo", deck: 0, stem: 2, mode: "toggle" });
    expect(gains(0)).toEqual([0, 1, 1, 0]);
    now({ op: "mute", deck: 0, stem: 2, mode: "mute" });
    expect(gains(0)).toEqual([0, 1, 0, 0]);
  });

  it("momentary isolation layers over the mix; release keeps changes made meanwhile", () => {
    h.stems.hold(0, 0, true, "pad1");
    expect(gains(0)).toEqual([1, 0, 0, 0]);
    h.stems.hold(0, 3, true, "pad2"); // second pad held: both
    expect(gains(0)).toEqual([1, 0, 0, 1]);
    now({ op: "mute", deck: 0, stem: 1, mode: "mute" }); // an intentional change while held
    h.stems.hold(0, 0, false, "pad1");
    h.stems.hold(0, 3, false, "pad2");
    expect(gains(0)).toEqual([1, 0, 1, 1]); // drums stay muted: the release didn't overwrite it
    expect(stems(0).held).toEqual([]);
  });

  it("a controller's holds are released when it disconnects (no stuck isolation)", () => {
    h.engine.holdStem(1, 2, true, "launchpad:hardware");
    h.engine.holdStem(1, 0, true, "bus");
    h.engine.releaseStemHolds("launchpad:hardware");
    expect(stems(1).held).toEqual([0]);
  });

  it("restore all: unmuted, unsoloed, full level, holds cleared", () => {
    now({ op: "mute", deck: 0, stem: 0, mode: "mute" });
    now({ op: "solo", deck: 0, stem: 1, mode: "toggle" });
    now({ op: "level", deck: 0, stem: 2, gain: 0.3 });
    h.stems.hold(0, 3, true, "x");
    now({ op: "restore", deck: 0, stem: null });
    expect(gains(0)).toEqual([1, 1, 1, 1]);
    expect(stems(0).held).toEqual([]);
  });

  it("levels use perceptual dB steps, never above full level", () => {
    expect(levelGain(0)).toBe(0);
    expect(levelGain(7)).toBe(1);
    expect(levelGain(5)).toBeCloseTo(Math.pow(10, -6 / 20));
    for (let l = 0; l < 8; l++) expect(gainLevel(levelGain(l))).toBe(l);
    expect(STEM_LEVELS_DB).toHaveLength(8);
    now({ op: "level", deck: 0, stem: 0, gain: 3 });
    expect(stems(0).volume[0]).toBe(1);
  });

  it("gain changes reach the deck worklet as a whole mix (the worklet ramps it: 6 ms)", () => {
    now({ op: "level", deck: 2, stem: 1, gain: 0.5 });
    expect(lastMix(2)?.[1]).toEqual([1, 0.5, 1, 1]);
  });
});

describe("readiness and preparation", () => {
  it("maps STEMS status to readiness", async () => {
    expect(h.stems.readiness(0)).toBe("ready");
    h.engine.setStemStatus(0, { status: "analysing" });
    expect(h.stems.readiness(0)).toBe("preparing");
    h.audio.stemsReady = true;
    expect(h.stems.readiness(0)).toBe("partial");
    h.engine.setStemStatus(0, { status: "error" });
    expect(h.stems.readiness(0)).toBe("failed");
    h.engine.setStemStatus(0, { status: "waiting" });
    expect(h.stems.readiness(0)).toBe("not-prepared");
    h.engine.setStemsSupport(false, "no model");
    expect(h.stems.readiness(0)).toBe("unsupported");
  });

  it("refuses stem changes that couldn't be heard, and asks for preparation on request", () => {
    h.engine.setStemStatus(1, { status: "waiting" });
    const a = now({ op: "mute", deck: 1, stem: 0, mode: "mute" });
    expect(a.status).toBe("rejected");
    expect(a.reason).toMatch(/prepare/);
    expect(gains(1)).toEqual([1, 1, 1, 1]); // never a silently muted deck
    h.engine.setStemStatus(1, { status: "error" });
    expect(now({ op: "solo", deck: 1, stem: 0, mode: "toggle" }).reason).toMatch(/failed/);
    expect(h.stems.prepare(1)).toBe(true);
    expect(h.prepared).toEqual([1]);
    // Restoring always works (it only puts the original back).
    expect(now({ op: "restore", deck: 1, stem: null }).status).toBe("completed");
  });

  it("a queued stem action never applies to a newly loaded track", async () => {
    h.bus.send("deck1.play");
    h.audio.positions[0] = 10.1;
    const a = h.stems.request({ op: "mute", deck: 0, stem: 0, mode: "mute" }, { source: "test", quantize: "1bar" });
    expect(a.status).toBe("queued");
    h.bus.send("deck1.play");
    await h.engine.loadTrack(0, track("next", 120));
    h.engine.setStemStatus(0, { status: "ready" });
    h.play(3000);
    expect(a.status).toBe("cancelled");
    expect(stems(0).muted).toEqual([false, false, false, false]);
  });
});

describe("stem swapping", () => {
  beforeEach(() => {
    h.bus.send("deck1.play");
    h.bus.send("deck2.play");
    h.audio.positions[0] = 10.1;
    h.audio.positions[1] = 20.1;
  });

  it("source per stem: first deck, second, both (−3 dB each) or neither", () => {
    now({ op: "source", pair: "ab", stem: 0, source: "b" });
    expect(gains(0)[0]).toBe(0);
    expect(gains(1)[0]).toBe(1);
    now({ op: "source", pair: "ab", stem: 1, source: "both" });
    expect(gains(0)[1]).toBeCloseTo(0.708, 3);
    expect(gains(1)[1]).toBeCloseTo(0.708, 3);
    now({ op: "source", pair: "ab", stem: 2, source: "none" });
    expect([gains(0)[2], gains(1)[2]]).toEqual([0, 0]);
    expect(h.stems.pairSources("ab")).toEqual({ vocals: "b", drums: "both", bass: "none", instruments: "both" });
  });

  it("a quantised swap changes both decks with ONE audio-clock time on the boundary (atomic)", () => {
    const a = h.stems.request({ op: "source", pair: "ab", stem: 0, source: "b" }, { source: "test", quantize: "1bar" });
    expect(a.status).toBe("queued");
    expect(h.stems.queuedSourceFor("ab", 0)).toBe("b");
    const before = h.audio.calls.length;
    h.play(2500);
    expect(a.status).toBe("completed");
    const mixes = h.audio.calls.slice(before).filter((c) => c.fn === "stemsMix");
    expect(mixes.map((m) => m.deck).sort()).toEqual([0, 1]);
    const at = (m: (typeof mixes)[number]) => (m.args[2] as { at: number }[])[0]?.at;
    expect(at(mixes[0])).toBeDefined();
    expect(at(mixes[0])).toBe(at(mixes[1]));
    expect(h.stems.queuedSourceFor("ab", 0)).toBeNull();
  });

  it("a second press of a queued swap cancels it, changing nothing", () => {
    const op = { op: "source", pair: "ab", stem: 0, source: "b" } as const;
    h.stems.request(op, { source: "test", quantize: "1bar" });
    const c = h.stems.request(op, { source: "test", quantize: "1bar" });
    expect(c.status).toBe("cancelled");
    h.play(2500);
    expect(gains(0)[0]).toBe(1);
  });

  it("swaps refuse unprepared decks and Auto DJ-owned decks, and re-check when the boundary arrives", () => {
    h.engine.setStemStatus(1, { status: "analysing" });
    expect(now({ op: "source", pair: "ab", stem: 0, source: "b" }).status).toBe("rejected");
    h.engine.setStemStatus(1, { status: "ready" });
    const a = h.stems.request({ op: "source", pair: "ab", stem: 0, source: "b" }, { source: "test", quantize: "1bar" });
    h.engine.setPerformanceGuard((d) => (d < 2 ? "Auto DJ is mid-transition on decks A and B" : null));
    h.play(2500);
    expect(a.status).toBe("rejected");
    expect(gains(0)[0]).toBe(1);
  });

  it("warns (without blocking) when the decks aren't beat-matched", () => {
    h.engine.setBeatGrid(1, { bpm: 128, firstBeat: 0, confidence: 2, source: "analysis" });
    now({ op: "source", pair: "ab", stem: 0, source: "b" });
    expect(h.log.all().some((e) => /aren't beat-matched/.test(e.message))).toBe(true);
  });

  it("never touches crossfader, faders, playback or sync", () => {
    const mixer = JSON.stringify(h.engine.getState().mixer);
    const decks = h.engine.getState().decks.map((d) => [d.playing, d.sync, d.rate]);
    now({ op: "blend", pair: "ab", preset: "double-drop" });
    expect(JSON.stringify(h.engine.getState().mixer)).toBe(mixer);
    expect(h.engine.getState().decks.map((d) => [d.playing, d.sync, d.rate])).toEqual(decks);
  });
});

describe("blend presets", () => {
  it("built-ins define real source routing", () => {
    const by = Object.fromEntries(BUILT_IN_PRESETS.map((p) => [p.id, p]));
    expect(by["acapella-blend"].sources).toEqual({ vocals: "a", drums: "b", bass: "b", instruments: "b" });
    expect(by["bass-swap"].sources).toEqual({ vocals: "a", drums: "a", bass: "b", instruments: "a" });
    expect(by["double-drop"].bothGainDb).toBe(-3);
    expect(BUILT_IN_PRESETS.map((p) => p.name)).toEqual(["Acapella Blend", "Bass Swap", "Drum Swap", "Vocal Swap", "Instrumental Blend", "Double Drop", "Clean Stem Transition", "Restore All Stems"]);
  });

  it("applies a preset to both decks atomically; Restore All puts everything back", () => {
    now({ op: "blend", pair: "cd", preset: "acapella-blend" });
    expect(gains(2)).toEqual([1, 0, 0, 0]);
    expect(gains(3)).toEqual([0, 1, 1, 1]);
    now({ op: "blend", pair: "cd", preset: "restore-all" });
    expect(gains(2)).toEqual([1, 1, 1, 1]);
    expect(gains(3)).toEqual([1, 1, 1, 1]);
  });

  it("custom presets: save, duplicate, rename, delete, persisted; invalid ones refused", () => {
    const kv = new MemoryKV();
    const svc = new StemPerformance(h.engine, h.scheduler, { presets: kv });
    const copy = svc.duplicatePreset("vocal-swap", "My Vocal Swap")!;
    expect(copy.builtIn).toBe(false);
    expect(svc.savePreset({ ...copy, sources: { ...copy.sources, bass: "both" }, quantize: "2bar" })).toEqual({ ok: true });
    expect(svc.renamePreset(copy.id, "Vox")).toBe(true);
    const again = new StemPerformance(h.engine, h.scheduler, { presets: kv });
    expect(again.preset(copy.id)).toMatchObject({ name: "Vox", quantize: "2bar", sources: { bass: "both" } });
    expect(again.savePreset({ ...copy, sources: { ...copy.sources, vocals: "c" as never } }).ok).toBe(false);
    expect(BUILT_IN_PRESETS[0].schema).toBe(PRESET_SCHEMA);
    expect(again.savePreset({ ...BUILT_IN_PRESETS[0] }).ok).toBe(false); // built-ins read-only
    expect(again.renamePreset("vocal-swap", "x")).toBe(false);
    expect(again.deletePreset(copy.id)).toBe(true);
    expect(again.preset(copy.id)).toBeNull();
  });

  it("presets carry their own quantise (else the pair's)", () => {
    h.bus.send("deck1.play");
    h.audio.positions[0] = 10.1;
    const p = h.stems.duplicatePreset("drum-swap", "Drums on 2 bars")!;
    h.stems.savePreset({ ...p, quantize: "2bar" });
    h.bus.send("deck1.master");
    const a = h.stems.request({ op: "blend", pair: "ab", preset: p.id }, { source: "test" });
    expect(a.quantize).toBe("2bar");
    const b = h.stems.request({ op: "blend", pair: "cd", preset: "drum-swap" }, { source: "test" });
    expect(b.quantize).toBe("1bar");
  });
});

describe("catalogue actions (any controller / keyboard)", () => {
  it("drive the same service", () => {
    h.stems.updateSettings({ deckQuantize: "immediate", pairQuantize: { ab: "immediate", cd: "immediate" } });
    h.bus.send("deck2.stem.drums.mute");
    expect(gains(1)[1]).toBe(0);
    h.bus.send("deck2.stem.drums.restore");
    expect(gains(1)[1]).toBe(1);
    h.bus.send("stems.blend.ab.vocal-swap");
    expect([gains(0)[0], gains(1)[0]]).toEqual([0, 1]);
    h.bus.send("deck1.stem.vocals.hold", 1, "midi");
    expect(stems(0).held).toEqual([0]);
    h.bus.send("deck1.stem.vocals.hold", 0, "midi");
    expect(stems(0).held).toEqual([]);
    h.bus.send("deck3.stems.prepare");
    expect(h.prepared).toEqual([2]);
  });
});

describe("stem send effects", () => {
  it("echo on one stem targets the FX unit at that stem, and undoes it", () => {
    expect(h.engine.setStemFx(0, 0, "echo", true)).toBe(true);
    expect(h.engine.getState().fx[0].target).toBe("vocals");
    expect(h.engine.stemFxActive(0, 0, "echo")).toBe(true);
    expect(h.engine.getFeedback("deck1.stem.vocals.fx.echo")).toBe(1);
    h.engine.setStemFx(0, 0, "echo", false);
    expect(h.engine.getState().fx[0].target).toBe("deck");
    expect(h.engine.getState().fx[0].slots.every((s) => !s.on)).toBe(true);
  });

  it("refuses insert effects and unseparated stems", () => {
    expect(h.engine.setStemFx(0, 0, "filter", true)).toBe(false);
    h.engine.setStemStatus(1, { status: "waiting" });
    expect(h.engine.setStemFx(1, 0, "reverb", true)).toBe(false);
  });

  it("one stem per FX unit: a new stem effect retargets it", () => {
    h.engine.setStemFx(0, 0, "echo", true);
    h.engine.setStemFx(0, 1, "reverb", true);
    expect(h.engine.getState().fx[0].target).toBe("drums");
    expect(h.engine.stemFxActive(0, 0, "echo")).toBe(false);
    h.bus.send("deck1.fx.off");
    expect(h.engine.getState().fx[0].target).toBe("deck");
  });
});
