/** Performance Keys WP2: instruments, presets, voice management, mixer, fault isolation. Uses an in-memory Web Audio fake: no sound is produced. */
import { describe, expect, it, vi } from "vitest";
import { pickVictims } from "../src/performance-keys/audio/allocator";
import { factoryPresets } from "../src/performance-keys/audio/presets";
import { PerformanceInstrument, GLOBAL_LAYER_VOICES } from "../src/performance-keys/audio/synth";
import { PerformanceMixer } from "../src/performance-keys/audio/mixer";
import { PresetLibrary, validatePreset } from "../src/performance-keys/audio/library";
import { PerformanceSound } from "../src/performance-keys/audio/PerformanceSound";
import { PerformanceKeys } from "../src/performance-keys";
import { FakeAnalyser, FakeCtx, FakeGain, FakeOsc, FakeParam, asCtx } from "./helpers/fakeWebAudio";
const fp = (p: unknown) => p as FakeParam;

const mem = () => { const s = { v: null as string | null, corrupt: null as string | null, get: () => s.v, set: (x: string) => { s.v = x; return true; }, quarantine: (r: string) => { s.corrupt = r; } }; return s; };
const preset = (id: string) => factoryPresets().find((p) => p.id === `factory.${id}`)!;
const rig = (id = "house-piano") => { const ctx = new FakeCtx(); const sink = new FakeGain(ctx); const inst = new PerformanceInstrument(asCtx(ctx), sink as unknown as AudioNode, preset(id)); const base = ctx.oscs.length; /* the effects LFOs exist from the start */ const voices = () => ctx.oscs.slice(base); return { ctx, inst, sink, voices }; };
const endAll = (vs: FakeOsc[]) => { for (const o of vs) if (o.started !== null && o.stoppedAt !== null) o.end(); };

describe("voice allocation", () => {
  it("steals released voices (oldest release first), then the longest-held; never more than needed", () => {
    const v = [{ id: 1, startedAt: 1, releasedAt: null }, { id: 2, startedAt: 2, releasedAt: 10 }, { id: 3, startedAt: 3, releasedAt: 8 }, { id: 4, startedAt: 4, releasedAt: null }];
    expect(pickVictims(v, 4, 1)).toEqual([3]);
    expect(pickVictims(v, 4, 3)).toEqual([3, 2, 1]);
    expect(pickVictims(v, 8, 1)).toEqual([]);
  });
});

describe("factory presets", () => {
  it("includes every preset named in the brief and all validate", () => {
    const names = factoryPresets().map((p) => p.name);
    for (const n of ["Festival Synth", "House Piano", "Disco Strings", "Warm Ambient Pad", "Dance Bass", "Trance Arpeggio", "Funk Keys", "Classic Organ", "Cinematic Build", "Synth Stabs", "Deep House Chords", "Euphoric Lead", "Drum Performance", "Transition Toolkit", "Festival Impact", "Atmospheric Breakdown", "Rock Organ", "Retro Synthwave", "1980s Synth Lead", "Electronic Percussion", "One-Finger Festival", "Beginner Melody", "Beginner Chords", "Automatic Bassline"]) expect(names).toContain(n);
    expect(new Set(factoryPresets().map((p) => p.id)).size).toBe(factoryPresets().length);
    for (const p of factoryPresets()) expect(validatePreset(JSON.parse(JSON.stringify(p))).ok).toBe(true);
  });
  it("conservative levels: no layer or preset above unity, headroom per voice", () => {
    for (const p of factoryPresets()) { expect(p.gain).toBeLessThanOrEqual(1); expect(p.maxVoices).toBeLessThanOrEqual(32); for (const l of p.layers) expect(l.gain).toBeLessThanOrEqual(1); }
  });
});

describe("PerformanceInstrument voices", () => {
  it("a note starts one voice per layer on the audio clock and a key release schedules a fade and a stop", () => {
    const { ctx, inst, voices } = rig("house-piano");
    ctx.currentTime = 1;
    inst.noteOn("k|60", 60, 100);
    expect(inst.noteCount()).toBe(1);
    expect(inst.layerVoiceCount()).toBe(2);
    expect(voices().filter((o) => o.started === 1).length).toBeGreaterThanOrEqual(2);
    ctx.currentTime = 2;
    inst.noteOff("k|60");
    const stopped = voices().filter((o) => o.stoppedAt !== null && o.stoppedAt > 2);
    expect(stopped.length).toBeGreaterThanOrEqual(2);
  });
  it("leaks nothing: after every voice ends, all nodes are disconnected and no note remains", () => {
    const { ctx, inst, voices } = rig("disco-strings");
    for (let i = 0; i < 5; i++) { inst.noteOn(`k|${60 + i}`, 60 + i, 90); ctx.currentTime += 0.1; }
    for (let i = 0; i < 5; i++) inst.noteOff(`k|${60 + i}`);
    endAll(voices());
    expect(inst.noteCount()).toBe(0);
    expect(inst.layerVoiceCount()).toBe(0);
    expect(voices().length).toBeGreaterThan(5);
    expect(voices().every((o) => o.disconnected)).toBe(true);
  });
  it("caps polyphony per preset and steals; one-finger spam never exceeds the global layer cap", () => {
    const { ctx, inst } = rig("dance-bass"); // maxVoices 4, mono
    for (let i = 0; i < 6; i++) inst.noteOn(`k|${40 + i}`, 40 + i, 100);
    expect(inst.activeNoteCount()).toBeLessThanOrEqual(4);
    const big = rig("disco-strings");
    for (let i = 0; i < 40; i++) big.inst.noteOn(`k|${30 + i}`, 30 + i, 100);
    expect(big.inst.activeNoteCount()).toBeLessThanOrEqual(14);
    endAll(big.voices()); // the cut-off voices finish their few-millisecond fade
    expect(big.inst.layerVoiceCount()).toBeLessThanOrEqual(GLOBAL_LAYER_VOICES);
    expect(big.inst.stats.stolen).toBeGreaterThan(0);
    void ctx;
  });
  it("monophonic presets keep one held note at a time and glide", () => {
    const { inst, voices } = rig("euphoric-lead");
    inst.noteOn("k|60", 60, 100); inst.noteOn("k|67", 67, 100);
    const held = [...(inst as unknown as { notes: Map<number, { releasedAt: number | null }> }).notes.values()].filter((n) => n.releasedAt === null);
    expect(held).toHaveLength(1);
    const glided = voices().some((o) => o.frequency.events.some((e) => e.type === "target"));
    expect(glided).toBe(true);
  });
  it("a repeated key restarts instead of stacking", () => {
    const { inst } = rig();
    inst.noteOn("k|60", 60, 100); inst.noteOn("k|60", 60, 100);
    expect([...(inst as unknown as { notes: Map<number, { key: string; releasedAt: number | null }> }).notes.values()].filter((n) => n.key === "k|60" && n.releasedAt === null)).toHaveLength(1);
  });
  it("a preset change never cuts a held note; it is released normally and new notes use the new preset", () => {
    const { ctx, inst, voices } = rig("warm-ambient-pad");
    inst.noteOn("k|60", 60, 100);
    const before = voices().length;
    inst.setPreset(preset("classic-organ"));
    expect(voices().filter((o) => o.stoppedAt !== null).length).toBe(0); // nothing stopped by the change
    inst.noteOn("k|64", 64, 100);
    expect(voices().length).toBeGreaterThan(before);
    ctx.currentTime = 3; inst.noteOff("k|60");
    expect(voices().filter((o) => o.stoppedAt !== null).length).toBeGreaterThan(0);
  });
  it("key-range layers: low keys play the kick only, high keys the hat", () => {
    const { inst } = rig("drum-performance");
    inst.noteOn("k|40", 40, 100); const kickOnly = inst.layerVoiceCount();
    inst.noteOn("k|80", 80, 100); const withHat = inst.layerVoiceCount();
    expect(kickOnly).toBe(1);
    expect(withHat).toBeGreaterThan(kickOnly);
  });
  it("one-shot layers end themselves even while the key is held", () => {
    const { inst, voices } = rig("drum-performance");
    inst.noteOn("k|40", 40, 100);
    expect(voices().some((o) => o.stoppedAt !== null)).toBe(true);
  });
  it("Panic fades every voice quickly and clears the key table", () => {
    const { ctx, inst, voices } = rig("warm-ambient-pad");
    ctx.currentTime = 5;
    for (let i = 0; i < 4; i++) inst.noteOn(`k|${60 + i}`, 60 + i, 100);
    inst.panic();
    expect(voices().length).toBeGreaterThan(4);
    for (const o of voices()) expect(o.stoppedAt!).toBeLessThan(5.1);
    inst.noteOff("k|60"); // a late note-off is harmless
  });
  it("maps parameters: neutral attack/release, bend range, modulation depth, tone cutoff", () => {
    const { inst } = rig();
    const fx = inst.fx.tone;
    inst.setParam("pk.filter.cutoff", 1);
    expect(fp(fx.frequency).last("target")!.v).toBeCloseTo(18000, 0);
    inst.setParam("pk.filter.cutoff", 0);
    expect(fp(fx.frequency).last("target")!.v).toBeCloseTo(150, 0);
    const bend = (inst as unknown as { bendSrc: { offset: { last(t: string): { v: number } } } }).bendSrc.offset;
    inst.setParam("pk.bend", 1); expect(bend.last("target").v).toBeCloseTo(200, 3);
    inst.setParam("pk.bend", 0.5); expect(bend.last("target").v).toBe(0);
    inst.setParam("pk.bend", 0.51); expect(bend.last("target").v).toBe(0); // dead zone around the spring centre
    inst.setParam("pk.nonsense", 1); // ignored
    const p = (inst as unknown as { p: { attack: number; release: number } }).p;
    inst.setParam("pk.attack", 0.5); expect(p.attack).toBeCloseTo(1, 6);
    inst.setParam("pk.release", 1); expect(p.release).toBeCloseTo(4, 6);
    inst.setParam("pk.release", 0); expect(p.release).toBeCloseTo(0.25, 6);
  });
  it("FX knobs: centre = preset as designed, zero = dry, up adds even when the preset has none", () => {
    const { inst } = rig("dance-bass"); // reverb 0
    const send = fp(inst.fx.reverbSend.gain);
    inst.setParam("pk.reverb", 0.5); expect(send.last("target")!.v).toBeCloseTo(0, 6);
    inst.setParam("pk.reverb", 1); expect(send.last("target")!.v).toBeGreaterThan(0.2);
    const { inst: pad } = rig("warm-ambient-pad"); // reverb 0.6
    pad.setParam("pk.reverb", 0.5); expect(fp(pad.fx.reverbSend.gain).last("target")!.v).toBeCloseTo(0.6, 6);
    pad.setParam("pk.reverb", 0); expect(fp(pad.fx.reverbSend.gain).last("target")!.v).toBe(0);
  });
  it("velocity layers answer only their range", () => {
    const { inst } = rig();
    const p = JSON.parse(JSON.stringify(preset("house-piano")));
    p.layers[0].velMax = 60; p.layers[1].velMin = 61;
    inst.setPreset(p);
    inst.noteOn("a|60", 60, 30); expect(inst.layerVoiceCount()).toBe(1);
    inst.noteOn("a|61", 61, 100); expect(inst.layerVoiceCount()).toBe(2);
  });
});

describe("PerformanceMixer", () => {
  const strip = () => { const ctx = new FakeCtx(); const master = new FakeGain(ctx); const cue = new FakeGain(ctx); const m = new PerformanceMixer(asCtx(ctx), master as unknown as AudioNode, cue as unknown as AudioNode); const priv = m as unknown as { channel: FakeGain; toMaster: FakeGain; toCue: FakeGain; limiter: { threshold: { value: number } }; meter: FakeAnalyser }; return { m, priv, ctx }; };
  it("volume is squared (default is a conservative −12 dB), mute silences, limiter is configured", () => {
    const { m, priv } = strip();
    expect(priv.channel.gain.last("target")!.v).toBeCloseTo(0.25, 6);
    m.setVolume(1); expect(priv.channel.gain.last("target")!.v).toBe(1);
    m.setMuted(true); expect(priv.channel.gain.last("target")!.v).toBe(0);
    m.setMuted(false); expect(priv.channel.gain.last("target")!.v).toBe(1);
    expect(priv.limiter.threshold.value).toBeLessThan(0);
  });
  it("routes to master, to headphones only, or both; cue-only never reaches master", () => {
    const { m, priv } = strip();
    m.setRouting("cue"); expect([priv.toMaster.gain.last("target")!.v, priv.toCue.gain.last("target")!.v]).toEqual([0, 1]);
    m.setRouting("both"); expect([priv.toMaster.gain.last("target")!.v, priv.toCue.gain.last("target")!.v]).toEqual([1, 1]);
    m.setRouting("master"); expect([priv.toMaster.gain.last("target")!.v, priv.toCue.gain.last("target")!.v]).toEqual([1, 0]);
  });
  it("without a cue output, 'cue' routing would silence it entirely — the sound layer must refuse it (tested below)", () => {
    const ctx = new FakeCtx(); const m = new PerformanceMixer(asCtx(ctx), new FakeGain(ctx) as unknown as AudioNode, null);
    m.setRouting("cue");
    expect((m as unknown as { toMaster: FakeGain }).toMaster.gain.last("target")!.v).toBe(0);
  });
  it("meter reports peak and holds a clip flag", () => {
    const { m, priv } = strip();
    priv.meter.peak = 0.4; const lv = m.level(); expect(lv.peak).toBeCloseTo(0.4, 5); expect(lv.clipped).toBe(false);
    priv.meter.peak = 0.99; expect(m.level().clipped).toBe(true);
    priv.meter.peak = 0.1; expect(m.level().clipped).toBe(true);
  });
});

describe("PresetLibrary", () => {
  it("favourites, search, categories, selection and next", () => {
    const lib = new PresetLibrary(mem());
    lib.setFavourite("factory.festival-synth", true);
    expect(lib.search("", "favourites").map((p) => p.id)).toEqual(["factory.festival-synth"]);
    expect(lib.search("organ").map((p) => p.name).sort()).toEqual(["Classic Organ", "Rock Organ"]);
    expect(lib.search("", "bass").length).toBeGreaterThanOrEqual(2);
    lib.select("factory.festival-synth"); expect(lib.next().id).not.toBe("factory.festival-synth");
  });
  it("editing a factory preset makes a copy; factory sounds never change; persists and reloads", () => {
    const s = mem(); const lib = new PresetLibrary(s);
    const edited = lib.edit("factory.house-piano", (p) => { p.layers[0]!.gain = 0.2; p.name = "Mine"; })!;
    expect(edited.factory).toBe(false);
    expect(lib.get("factory.house-piano")!.layers[0]!.gain).not.toBe(0.2);
    const again = new PresetLibrary(s);
    expect(again.get(edited.id)!.layers[0]!.gain).toBe(0.2);
    expect(again.prefs.active).toBe(edited.id);
  });
  it("sanitises edits (clamps) and rejects garbage / newer schemas / factory-id reuse; corrupt storage is quarantined", () => {
    const lib = new PresetLibrary(mem());
    const e = lib.edit("factory.house-piano", (p) => { p.layers[0]!.gain = 9; p.maxVoices = 999; })!;
    expect(e.layers[0]!.gain).toBe(1); expect(e.maxVoices).toBe(32);
    expect(lib.importPreset("x").ok).toBe(false);
    expect(lib.importPreset(JSON.stringify({ id: "a", schema: 5, layers: [{}] })).ok).toBe(false);
    const s = mem(); s.v = "{bad"; const l2 = new PresetLibrary(s);
    expect(s.corrupt).toBe("{bad"); expect(l2.loadIssues).toHaveLength(1); expect(l2.all().length).toBe(24);
    const s3 = mem(); s3.v = JSON.stringify({ presets: [{ id: "factory.house-piano", name: "x", layers: [{}] }] });
    expect(new PresetLibrary(s3).loadIssues).toHaveLength(1);
  });
  it("export → import round trip, duplicate and delete", () => {
    const lib = new PresetLibrary(mem());
    const text = lib.exportPreset("factory.dance-bass")!;
    const r = lib.importPreset(text); expect(r.ok && r.preset.id).not.toBe("factory.dance-bass");
    const d = lib.duplicate("factory.dance-bass")!; expect(lib.delete(d.id)).toBe(true); expect(lib.delete("factory.dance-bass")).toBe(false);
  });
});

describe("PerformanceSound (fault isolation and lifecycle)", () => {
  const setup = (opts: { headphones?: boolean | "none" } = {}) => {
    const ctx = new FakeCtx(); const master = new FakeGain(ctx); const cue = new FakeGain(ctx);
    const pk = new PerformanceKeys({ store: mem() });
    const lib = new PresetLibrary(mem());
    const opens = { master: 0, cue: 0 };
    const snd = new PerformanceSound({
      openMaster: async () => { opens.master++; return { context: asCtx(ctx), input: master as unknown as AudioNode }; },
      openCue: opts.headphones === "none" ? undefined : async () => { opens.cue++; return { context: asCtx(ctx), input: cue as unknown as AudioNode, headphones: opts.headphones !== false }; },
      warn: () => {},
    }, pk, lib);
    return { ctx, master, cue, pk, lib, snd, opens };
  };
  const on = (n: number) => [0x90, n, 100];
  const off = (n: number) => [0x80, n, 0];

  it("the first note prepares the graph (and is dropped, never late); later notes sound", async () => {
    const { pk, snd, ctx } = setup();
    pk.input("kb", "K", on(60));
    await snd.prepare();
    expect(snd.getStatus().state).toBe("ready");
    expect(snd.getStatus().droppedNotes).toBe(1);
    pk.input("kb", "K", off(60));
    const base = ctx.oscs.length;
    pk.input("kb", "K", on(62));
    expect(ctx.oscs.length).toBeGreaterThan(base);
    expect(snd.getStatus().voices).toBe(1);
  });
  it("note-off, panic and parameters reach the instrument; Panic silences everything", async () => {
    const { pk, snd, ctx } = setup(); await snd.prepare();
    const base = ctx.oscs.length;
    ctx.currentTime = 4;
    pk.input("kb", "K", on(60)); pk.input("kb", "K", on(64));
    pk.setParam("pk.volume", 1);
    pk.panic();
    expect(ctx.oscs.length).toBeGreaterThan(base);
    for (const o of ctx.oscs.slice(base)) expect(o.stoppedAt!).toBeLessThan(4.2);
  });
  it("the Next-preset button cycles presets; a preset change never drops held notes", async () => {
    const { pk, snd, lib } = setup(); await snd.prepare();
    pk.input("kb", "K", on(60));
    const first = lib.active().id;
    (pk as unknown as { emit: (e: string, p: unknown) => void }).emit("action", { id: "pk.preset.next", pressed: true, deviceId: "kb" });
    expect(lib.active().id).not.toBe(first);
    expect(snd.getStatus().voices).toBe(1);
  });
  it("faults are contained: repeated errors mute only the keys channel; the caller never sees an exception; reset recovers", async () => {
    const { pk, snd, ctx } = setup(); await snd.prepare();
    const inst = (snd as unknown as { inst: PerformanceInstrument }).inst;
    vi.spyOn(inst, "noteOn").mockImplementation(() => { throw new Error("boom"); });
    for (let i = 0; i < 6; i++) expect(() => pk.input("kb", "K", on(60 + i))).not.toThrow();
    expect(snd.getStatus().state).toBe("fault");
    expect(snd.getStatus().faults).toBeGreaterThanOrEqual(5);
    const mixer = (snd as unknown as { mixer: { channel: FakeGain } }).mixer;
    expect(mixer.channel.gain.last("target")!.v).toBe(0);
    expect(() => pk.input("kb", "K", on(70))).not.toThrow(); // still safe, silent
    await snd.reset();
    expect(snd.getStatus().state).toBe("ready");
    pk.input("kb", "K", on(61)); expect(snd.getStatus().voices).toBe(1);
    void ctx;
  });
  it("an audio-engine restart (closed context) rebuilds the graph instead of throwing", async () => {
    const { pk, snd, ctx, opens } = setup(); await snd.prepare();
    ctx.state = "closed";
    expect(() => pk.input("kb", "K", on(60))).not.toThrow();
    ctx.state = "running"; // the engine now offers a fresh context
    await snd.prepare();
    expect(opens.master).toBe(2);
    expect(snd.getStatus().state).toBe("ready");
  });
  it("headphone-only needs a real private cue; otherwise the keys stay on the master and the user is told", async () => {
    const a = setup({ headphones: false }); await a.snd.prepare(); await a.snd.setRouting("cue");
    expect(a.snd.getStatus().routing).toBe("master"); expect(a.snd.getStatus().cueAvailable).toBe(false); expect(a.snd.getStatus().message).toMatch(/headphone/i);
    const b = setup({ headphones: "none" }); await b.snd.prepare(); await b.snd.setRouting("both");
    expect(b.snd.getStatus().routing).toBe("master");
    const c = setup(); await c.snd.prepare(); await c.snd.setRouting("cue");
    expect(c.snd.getStatus().routing).toBe("cue"); expect(c.snd.getStatus().cueAvailable).toBe(true);
  });
  it("audio unavailable: status says so, notes are dropped, nothing throws", async () => {
    const pk = new PerformanceKeys({ store: mem() });
    const snd = new PerformanceSound({ openMaster: async () => { throw new Error("no audio"); } }, pk, new PresetLibrary(mem()));
    pk.input("kb", "K", on(60)); await snd.prepare();
    expect(snd.getStatus().state).toBe("unavailable");
    expect(() => pk.input("kb", "K", on(61))).not.toThrow();
  });
  it("mute and pan persist as preferences", async () => {
    const { snd, lib } = setup(); await snd.prepare();
    snd.setMuted(true); snd.setPan(-0.4);
    expect(lib.prefs.muted).toBe(true); expect(lib.prefs.pan).toBe(-0.4);
  });
});
