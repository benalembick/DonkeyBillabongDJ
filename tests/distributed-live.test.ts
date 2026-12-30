/**
 * WP3: the live tier of the distributed desktop DJ. AUTOMATED tests only: the master side is the real DJEngine, CommandBus,
 * AutoDJ and stores driven by a fake audio device, and the link is the in-process SIMULATED transport. Nothing here is a
 * physical network, a real audio device or a cross-platform measurement.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteAdapter } from "../src/distributed/remoteAdapter";
import { deskBusRule, deskCoalesceKey } from "../src/distributed/live/rules";
import { createDesktopRegistry, WAVE_CHUNK_BYTES, type DesktopOps } from "../src/distributed/live/ops";
import { createRemoteLive, type RemoteLive } from "../src/distributed/live/client";
import { PlayheadClock } from "../src/distributed/live/clock";
import { buildEngineWire, sanitiseTrack } from "../src/distributed/live/model";
import { master, remoteOf, session as _session, synth, tick, SECRET, type Master } from "./helpers/distLiveWorld";
void _session;


// ── rules ───────────────────────────────────────────────────────────────────────

describe("desktop command rules", () => {
  it("allows the full live vocabulary a desktop operator needs, with the right capability", () => {
    expect(deskBusRule("deck1.play", 2)).toMatchObject({ cap: "decks", kind: "button" });
    expect(deskBusRule("deck2.loop.in", 2)).toMatchObject({ cap: "decks" });
    expect(deskBusRule("deck1.beatjump.forward.8", 2)).toMatchObject({ cap: "decks" });
    expect(deskBusRule("deck1.beatloop.4", 2)).toMatchObject({ cap: "decks" });
    expect(deskBusRule("deck1.slip", 2)).toMatchObject({ cap: "decks" });
    expect(deskBusRule("deck1.tempo", 2)).toMatchObject({ kind: "absolute" });
    expect(deskBusRule("deck1.stem.drums.volume", 2)).toMatchObject({ kind: "absolute" });
    expect(deskBusRule("deck1.fx.echo", 2)).toMatchObject({ momentary: true });
    expect(deskBusRule("deck1.fx.echo.toggle", 2)).toMatchObject({ cap: "decks" });
    expect(deskBusRule("mixer.channel1.eq.low", 2)).toMatchObject({ cap: "mixer", kind: "absolute" });
    expect(deskBusRule("mixer.channel2.pan", 2)).toMatchObject({ cap: "mixer" });
    expect(deskBusRule("mixer.crossfader", 2)).toMatchObject({ cap: "mixer", kind: "absolute" });
    expect(deskBusRule("mixer.master.level", 2)).toMatchObject({ cap: "master" });
    expect(deskBusRule("fx.unit1.slot2.param", 2)).toMatchObject({ cap: "mixer", kind: "absolute" });
    expect(deskBusRule("fx.unit2.assign.deck2", 2)).toMatchObject({ cap: "mixer" });
    expect(deskBusRule("stems.swap.ab.drums.a", 2)).toMatchObject({ cap: "decks" });
  });

  it("marks momentary holds and confirmation-gated actions", () => {
    for (const a of ["deck1.cue", "deck1.hotcue.3", "deck1.beatloop.roll.1", "deck1.motion.brake", "deck1.pitchshift.up.2", "deck1.stem.vocals.hold"]) expect(deskBusRule(a, 2)?.momentary, a).toBe(true);
    for (const a of ["deck1.eject", "deck1.hotcue.2.clear", "deck1.stems.prepare"]) expect(deskBusRule(a, 2)?.confirm, a).toBe(true);
    expect(deskBusRule("deck1.play", 2)?.confirm).toBeUndefined();
  });

  it("refuses everything outside the allowlist, including show output, jog and master-local controls", () => {
    for (const a of ["deck1.jog.platter", "deck1.jog.touch", "lighting.blackout", "lighting.output.arm", "laser.arm", "dmx.output", "browser.load.deck1", "workspace.deckMode.4", "controller.layer.left.toggle", "mixrec.record", "sampler1.play", "looper.record", "stage.mode.live", "deck1.reverse", "deck1.unknown", "deck9.play", "../deck1.play", "", "deck1.beatjump.forward.7", "deck1.beatloop.3", "deck1.fx.nosuch", "stems.swap.ab.drums.maybe"]) expect(deskBusRule(a, 4), a).toBeNull();
  });

  it("respects the master's deck count", () => {
    expect(deskBusRule("deck3.play", 2)).toBeNull();
    expect(deskBusRule("deck3.play", 4)).not.toBeNull();
    expect(deskBusRule("mixer.channel4.volume", 2)).toBeNull();
    expect(deskBusRule("stems.swap.cd.drums.a", 2)).toBeNull();
    expect(deskBusRule("fx.unit1.assign.deck3", 2)).toBeNull();
  });

  it("only coalesces absolute controls", () => {
    expect(deskCoalesceKey("bus.send", { action: "mixer.crossfader", value: 0.3 })).toBe("bus:mixer.crossfader");
    expect(deskCoalesceKey("bus.send", { action: "deck1.play", value: 1 })).toBeNull();
    expect(deskCoalesceKey("deck.load", { deck: 0, track: "x" })).toBeNull();
  });

  it("the registry cannot define anything in a forbidden namespace and exposes only the declared operations", () => {
    const ids = createDesktopRegistry().ids().sort();
    // WP3 (live) + WP4 (library, crates, playlists, import): the complete list, so nothing can be added to the network surface unnoticed.
    expect(ids).toEqual([
      "audio.signal", "audio.status", "autodj.do", "autodj.set", "bus.send", "col.add", "col.create", "col.drop", "col.move", "col.remove", "col.rename", "col.reorder", "deck.load", "deck.setBeatJump", "doc.chunk", "doc.info", "doc.list", "doc.putBegin", "doc.putChunk", "doc.putCommit", "doc.remove", "fx.setSlotType",
      "import.begin", "import.cancel", "import.chunk", "import.commit", "import.config", "import.status",
      "lib.bulk", "lib.collection", "lib.collections", "lib.edit", "lib.rate", "lib.search", "lib.tagCreate", "lib.tags", "lib.track", "library.find", "midi.attach", "midi.detach", "midi.in", "midi.status",
      "pl.add", "pl.create", "pl.drop", "pl.move", "pl.remove", "playlists.list", "playlists.rename", "preview.chunk", "preview.info", "scratch.step", "stage.chunk", "stage.info", "stage.list", "stage.putBegin", "stage.putChunk", "stage.putCommit", "stage.remove", "wave.chunk", "wave.info", "workspace.setDeckMode",
    ]);
    for (const id of ids) expect(id).not.toMatch(/^(laser|dmx|output|safety|ipc|fs|shell)\./);
  });
});

// ── the master and a remote ─────────────────────────────────────────────────────

describe("live tier over the simulated link", () => {
  let m: Master; let live: RemoteLive; let ref: ReturnType<typeof remoteOf>["ref"]; let svc: RemoteAdapter<DesktopOps>;
  beforeEach(async () => {
    m = await master();
    const r = remoteOf(m); svc = r.svc; ref = r.ref;
    live = createRemoteLive(svc);
    live.link.confirmer = () => true;
    await svc.connect(); await tick(40);
    await m.engine.loadTrack(0, m.library.getByRef(SECRET)!);
    await tick(60);
  });
  afterEach(() => { live.dispose(); svc.disconnect(); m.parts.dispose(); });

  it("mirrors the master's decks and mixer into the state the real UI reads", () => {
    expect(live.engine.isStale()).toBe(false);
    const s = live.engine.getState();
    expect(s.decks).toHaveLength(4);
    expect(s.decks[0].status).toBe("ready");
    expect(s.decks[0].track?.title).toBe("Opening Track");
    expect(s.mixer.channels).toHaveLength(4);
    expect(live.engine.deckCount()).toBe(4);
    expect(live.audio.getStatus().backend).toBe("remote");
  });

  it("never sends a file path: the track is an opaque id, and nothing on the wire contains the folder or file name", async () => {
    const t = live.engine.getState().decks[0].track!;
    expect(t.ref).toBe(m.ids.idFor(SECRET));
    expect(t.ref).not.toContain("secret");
    live.bus.send("deck1.play", 1);
    await tick(60);
    const wire = ref.frames.join("\n");
    expect(wire).not.toMatch(/secret-folder|Users|Music|\.wav/);
  });

  it("a command from the remote reaches the master's engine once, attributed as remote, and the result comes back as state", async () => {
    expect(live.bus.send("deck1.play", 1)).toBe(true);
    await tick(60);
    expect(m.fake.playing[0]).toBe(true);
    expect(m.calls.filter((c) => c.action === "deck1.play")).toEqual([{ action: "deck1.play", value: 1, source: "remote" }]);
    expect(live.engine.getState().decks[0].playing).toBe(true);
    expect(m.audit.some((a) => a.op === "bus.send" && a.ok && a.name === "Windows PC")).toBe(true);
  });

  it("mixer, EQ, crossfader, loops, beat jump, slip, FX and stems all travel through the same validated door", async () => {
    for (const [a, v] of [["mixer.channel1.eq.low", 0.1], ["mixer.crossfader", 0.8], ["deck1.slip", 1], ["deck1.beatjump.forward.4", 1], ["fx.unit1.slot1.toggle", 1], ["deck1.stems", 1], ["deck1.tempo", 0.7]] as const) live.bus.send(a, v);
    await tick(80);
    const s = m.engine.getState();
    expect(s.mixer.channels[0].eqLow).toBeCloseTo(0.1);
    expect(s.mixer.crossfader).toBeCloseTo(0.8);
    expect(s.decks[0].slip).toBe(true);
    expect(live.engine.getState().mixer.crossfader).toBeCloseTo(0.8);
    expect(m.calls.map((c) => c.action)).toEqual(expect.arrayContaining(["deck1.slip", "deck1.stems", "deck1.tempo"]));
  });

  it("refuses non-allowlisted actions on the remote without contacting the master, and the master refuses them too", async () => {
    const before = m.calls.length;
    expect(live.bus.send("lighting.blackout", 1)).toBe(false);
    expect(live.bus.send("deck1.jog.platter", 3)).toBe(false);
    await tick(30);
    expect(m.calls.length).toBe(before);
    await expect(svc.command("bus.send", { action: "lighting.output.arm", value: 1 })).rejects.toMatchObject({ code: "forbidden" });
    await expect(svc.command("bus.send", { action: "deck1.jog.platter", value: 0.5 })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("confirmation-gated controls are only sent after the operator confirms, and the master enforces it", async () => {
    await expect(svc.command("bus.send", { action: "deck1.eject", value: 1 })).rejects.toMatchObject({ code: "confirm" });
    live.link.confirmer = () => false;
    live.bus.send("deck1.eject", 1); await tick(40);
    expect(m.engine.getState().decks[0].status).toBe("ready");
    live.link.confirmer = () => true;
    live.bus.send("deck1.eject", 1); await tick(60);
    expect(m.engine.getState().decks[0].status).toBe("empty");
  });

  it("rapid fader movement is coalesced: fewer commands on the wire than movements, and the last value always wins", async () => {
    const before = ref.sent.filter((f) => f.includes('"cmd"')).length;
    for (let i = 0; i <= 60; i++) live.bus.send("mixer.crossfader", i / 60);
    await tick(150);
    expect(m.engine.getState().mixer.crossfader).toBeCloseTo(1);
    const cmds = ref.sent.filter((f) => f.includes('"cmd"')).length - before;
    expect(cmds).toBeLessThan(10);
    expect(cmds).toBeGreaterThanOrEqual(1);
  });

  it("held controls are released on the master if the remote disappears, exactly once", async () => {
    live.bus.send("deck1.cue", 1); await tick(40);
    expect(m.engine.getState().decks[0].previewing || m.fake.playing[0]).toBe(true);
    ref.lb!.sever("cable pulled"); await tick(40);
    const releases = m.calls.filter((c) => c.action === "deck1.cue" && c.value === 0);
    expect(releases).toHaveLength(1);
    expect(releases[0].source).toBe("remote");
    expect(m.parts.stats().held).toBe(0);
  });

  it("a dropped link never keeps the master's audio from playing, never queues commands, and never replays anything on reconnect", async () => {
    live.bus.send("deck1.play", 1); await tick(40);
    expect(m.fake.playing[0]).toBe(true);
    ref.lb!.sever("wifi dropped"); await tick(30);
    expect(m.fake.playing[0]).toBe(true); // master playback is unaffected
    expect(live.engine.isStale()).toBe(true);
    const n = m.calls.length;
    expect(live.bus.send("deck1.play", 1)).toBe(false); // controls are off while disconnected
    expect(live.bus.send("mixer.crossfader", 0)).toBe(false);
    await svc.connect(); await tick(80);
    expect(m.calls.length).toBe(n); // nothing was queued, nothing was replayed
    expect(m.fake.playing[0]).toBe(true);
    expect(live.engine.isStale()).toBe(false);
  });

  it("a command in flight when the link dies is reported as unknown-outcome and is never retried", async () => {
    const r2 = remoteOf(m, "operator", { latencyMs: 30 }, "sessB");
    const l2 = createRemoteLive(r2.svc); await r2.svc.connect(); await tick(150);
    const p = r2.svc.command("bus.send", { action: "deck2.play", value: 1 }).then(() => "ok", (e) => e);
    await tick(10);
    r2.ref.lb!.sever("dropped mid-command");
    const res = await p;
    expect(res).toMatchObject({ code: "disconnected", outcomeUnknown: true });
    await tick(120);
    expect(m.calls.filter((c) => c.action === "deck2.play").length).toBeLessThanOrEqual(1); // at most once, by the master's own ordering
    await r2.svc.connect().catch(() => undefined); await tick(60);
    expect(m.calls.filter((c) => c.action === "deck2.play").length).toBeLessThanOrEqual(1);
    l2.dispose(); r2.svc.disconnect();
  });

  it("explains refusals to the operator instead of failing silently", async () => {
    const notes: string[] = []; live.link.on("notice", (n) => notes.push(n.text));
    await m.engine.loadTrack(1, m.library.getByRef("other")!);
    const pl = m.playlists.create("Set", ["other", "c"]);
    await m.autoDJ.start(pl.id); await tick(40);
    live.bus.send("deck1.seek", 0.5); await tick(60);
    expect(notes.join(" ")).toMatch(/Auto DJ is controlling deck A/);
  });

  it("loads a track by opaque id and refuses to replace a playing deck", async () => {
    const id = m.ids.idFor("other");
    await live.engine.loadTrackById(1, id); await tick(60);
    expect(m.engine.getState().decks[1].track?.ref).toBe("other");
    live.bus.send("deck2.play", 1); await tick(40);
    const notes: string[] = []; live.link.on("notice", (n) => notes.push(n.text));
    await live.engine.loadTrackById(1, m.ids.idFor("c")); await tick(40);
    expect(m.engine.getState().decks[1].track?.ref).toBe("other");
    expect(notes.join(" ")).toMatch(/playing/);
    await expect(svc.command("deck.load", { deck: 2, track: "doesnotexist" })).rejects.toMatchObject({ code: "unavailable" });
  });

  it("an observer can watch every live topic but cannot press anything", async () => {
    const r3 = remoteOf(m, "observer", {}, "sessO"); const l3 = createRemoteLive(r3.svc); await r3.svc.connect(); await tick(80);
    expect(l3.engine.isStale()).toBe(false);
    expect(l3.engine.getState().decks[0].track?.title).toBe("Opening Track");
    await expect(r3.svc.command("bus.send", { action: "deck1.play", value: 1 })).rejects.toMatchObject({ code: "forbidden" });
    await expect(r3.svc.command("scratch.step", { deck: 0, phase: "begin" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(r3.svc.command("autodj.do", { verb: "skip" })).rejects.toMatchObject({ code: "forbidden" });
    l3.dispose(); r3.svc.disconnect();
  });

  it("scratching is supervised: one remote per deck, a watchdog, and it ends when the remote vanishes", async () => {
    const spyEnd = vi.spyOn(m.engine, "endScratch");
    expect(live.engine.beginScratch(0)).toBe(true); await tick(30);
    expect(m.parts.stats().scratching).toBe(1);
    live.engine.scratchBy(0, 0.05); await tick(20);
    const r2 = remoteOf(m, "operator", {}, "sessC"); const l2 = createRemoteLive(r2.svc); await r2.svc.connect(); await tick(60);
    await expect(r2.svc.command("scratch.step", { deck: 0, phase: "begin" })).rejects.toMatchObject({ message: expect.stringMatching(/Another device/) });
    await tick(300); // idle watchdog (150 ms in this test)
    expect(m.parts.stats().scratching).toBe(0);
    expect(spyEnd).toHaveBeenCalledWith(0);
    live.engine.beginScratch(0); await tick(30);
    ref.lb!.sever("gone"); await tick(40);
    expect(m.parts.stats().scratching).toBe(0);
    l2.dispose(); r2.svc.disconnect();
    await expect(svc.command("scratch.step", { deck: 0, phase: "move", s: 9 })).rejects.toBeTruthy();
  });

  it("Auto DJ: status and queue are mirrored with opaque ids, and verbs go through validation and confirmation", async () => {
    const pl = m.playlists.create("Set", ["other", "c", "d"]);
    await expect(live.autoDJ.do("skip")).resolves.toBe(false);
    live.link.confirmer = () => true;
    await expect(live.autoDJ.do("start", { playlist: pl.id })).resolves.toBe(true);
    await tick(80);
    const a = live.autoDJ.remote()!;
    expect(a.status).not.toBe("OFF");
    expect(JSON.stringify(a)).not.toMatch(/secret-folder|\.wav/);
    await expect(live.autoDJ.set("shuffle", true)).resolves.toBe(true);
    expect(m.autoDJ.getState().settings.shuffle).toBe(true);
    await expect(live.autoDJ.do("queue.remove", { index: 99 })).resolves.toBe(false);
    live.link.confirmer = () => false;
    await expect(live.autoDJ.do("stop")).resolves.toBe(false);
    expect(m.autoDJ.getState().status).not.toBe("OFF");
    live.link.confirmer = () => true;
    await expect(live.autoDJ.do("stop")).resolves.toBe(true);
    expect(m.autoDJ.getState().status).toBe("OFF");
  });

  it("transfers a waveform in bounded chunks, verifies it, caches it and renders from it", async () => {
    m.analysis.data[0] = synth(150 * 200); // 200 s at the host's 150 fps
    m.analysis.emit("overview", undefined as never); await tick(150);
    const info = await svc.query("wave.info", { deck: 0 });
    expect(info.rev).toMatch(/^[0-9a-f]{8}$/);
    expect(info.chunks).toBeGreaterThan(1);
    const chunk = await svc.query("wave.chunk", { deck: 0, rev: info.rev!, index: 0 });
    expect(chunk.b64.length).toBeLessThan(WAVE_CHUNK_BYTES * 1.5); // every frame stays far below the 64 KiB control-frame limit
    const a = live.analysis.get(0);
    expect(a).not.toBeNull();
    expect(a!.low.length).toBeGreaterThan(1000);
    expect(a!.sections[0].kind).toBe("drop");
    expect(live.analysis.stats.fetched).toBe(1);
    // A second deck load of the same analysis is served from the cache with no transfer.
    live.analysis["cur"][0] = null; live.analysis["want"][0] = null; live.analysis["sync"]();
    await tick(40);
    expect(live.analysis.stats.fetched).toBe(1);
    expect(live.analysis.stats.cacheHits).toBe(1);
    await expect(svc.query("wave.chunk", { deck: 0, rev: "deadbeef", index: 0 })).rejects.toMatchObject({ code: "stale" });
  });

  it("rejects a corrupted waveform instead of drawing it", async () => {
    m.analysis.data[0] = synth(150 * 60);
    const orig = svc.query.bind(svc);
    vi.spyOn(svc, "query").mockImplementation(((op: string, input: never) => orig(op as never, input).then((v: unknown) => (op === "wave.chunk" ? { b64: "AAAA" + (v as { b64: string }).b64.slice(4) } : v))) as never);
    const notes: string[] = []; live.link.on("notice", (n) => notes.push(n.text));
    m.analysis.emit("overview", undefined as never); await tick(150);
    expect(live.analysis.get(0)).toBeNull();
    expect(live.analysis.stats.failures).toBeGreaterThan(0);
    expect(notes.join(" ")).toMatch(/Waveform for deck A could not be loaded/);
  });

  it("publishes positions on the master's clock, only while someone watches, and not while nothing moves", async () => {
    m.fake.positions[0] = 12.5; await tick(80);
    expect(live.engine.getPosition(0)).toBeCloseTo(12.5, 1);
    expect(m.parts.stats().tickSubscribers).toBe(1); // this remote is the only subscriber
    const wire = ref.frames.filter((f) => f.includes('"sid"') && f.includes('"at"')).length;
    await tick(150);
    const after = ref.frames.filter((f) => f.includes('"sid"') && f.includes('"at"')).length;
    expect(after - wire).toBeLessThanOrEqual(2); // paused and silent: only the once-a-second keep-alive, never a stream
    live.dispose(); svc.disconnect(); await tick(30);
    expect(m.parts.stats().tickSubscribers).toBe(0);
  });

  it("a four-deck snapshot is far below the control-frame limit even with a long beat grid and cues", async () => {
    for (let i = 0; i < 4; i++) { await m.engine.loadTrack(i, m.library.getByRef(["c", "other", "d", SECRET][i])!); m.engine.setBeatGrid(i, { bpm: 128, firstBeat: 0.2, confidence: 3, source: "analysis", beatPositions: Array.from({ length: 6000 }, (_, k) => k * 0.46875) }); }
    await tick(60);
    const snap = JSON.stringify(m.parts.executor.topics.engine.get());
    expect(snap.length).toBeLessThan(24 * 1024);
    expect(snap).not.toContain("beatPositions");
    expect(snap).not.toMatch(/secret-folder/);
  });
});

// ── pure model ──────────────────────────────────────────────────────────────────

describe("wire model", () => {
  it("sanitiseTrack keeps display fields and drops paths, artwork, lyrics and links", () => {
    const t = sanitiseTrack({ ref: SECRET, trackId: "db-17", title: "Song at C:\\Users\\dj\\x.wav", artist: "A", album: "B", source: "local", bpm: 120, key: "8A", artworkUrl: "file:///C:/art.jpg", lyrics: "la la", externalUrl: "https://x", isrc: "X" }, (r) => `id_${r.length}`);
    expect(JSON.stringify(t)).not.toMatch(/secret|Users|art\.jpg|la la|https/);
    expect(t.ref).toBe(`id_${SECRET.length}`);
    expect(t.title).toBe("Song at …");
  });

  it("buildEngineWire flags a deck audible only when it is playing and routed to a non-silent master", () => {
    const e = { decks: [{ index: 0, track: null, status: "empty", playing: true, hotcues: [], cueDetails: [], savedLoops: [], stems: {} }], mixer: { masterLevel: 0 } } as never;
    const mk = (g: number, master: number) => buildEngineWire({ engine: { ...(e as object), mixer: { masterLevel: master, channels: [], crossfader: 0.5, headMix: 0, headLevel: 0 } } as never, settings: {} as never, deckCount: 2, tempoSlider: () => 0.5, routing: () => ({ assign: "thru", crossfaderGain: 1, outputGain: g }), audio: { routing: "stereo", state: "running", sampleRate: 48000, baseLatency: 0, outputLatency: 0 } as never, idFor: (r) => r, waveRev: () => null }).decks[0].audible;
    expect(mk(1, 1)).toBe(true);
    expect(mk(0, 1)).toBe(false);
    expect(mk(1, 0)).toBe(false);
  });
});

// ── playhead clock ──────────────────────────────────────────────────────────────

describe("playhead clock", () => {
  const mkTick = (at: number, pos: number, playing = true, rate = 1) => ({ at, decks: [{ i: 0, pos, playing, rate }], levels: [0], master: 0, xf: 0.5 });
  let t = 0; const now = () => t;

  it("extrapolates a playing deck between ticks and holds a paused one", () => {
    t = 1000; const c = new PlayheadClock(now); c.setLink(0, 0);
    c.onTick(mkTick(1000, 10));
    t = 1500; expect(c.position(0)).toBeCloseTo(10.5, 3);
    c.onTick(mkTick(1500, 10.5, false)); t = 3000;
    expect(c.position(0)).toBeCloseTo(10.5, 3);
  });

  it("uses the clock offset to account for how long the tick spent in flight, and half the round trip without one", () => {
    t = 5000; const c = new PlayheadClock(now);
    c.setLink(-100, 80); // master clock is 100 ms behind ours; the tick was stamped at master 4900 => it left at our 5000 => 0 ms in flight? recv+offset-at = 5000-100-4900 = 0
    c.onTick(mkTick(4900, 20)); expect(c.position(0)).toBeCloseTo(20, 3);
    const c2 = new PlayheadClock(now); c2.setLink(-100, 80);
    c2.onTick(mkTick(4800, 20)); expect(c2.position(0)).toBeCloseTo(20.1, 3); // in flight for 100 ms
    const c3 = new PlayheadClock(now); c3.setLink(null, 80);
    c3.onTick(mkTick(4900, 20)); expect(c3.position(0)).toBeCloseTo(20.04, 3); // no offset: assume rtt/2
  });

  it("blends a small disagreement in smoothly and snaps on a large one (seek, loop, hot cue)", () => {
    t = 0; const c = new PlayheadClock(now); c.setLink(0, 0);
    c.onTick(mkTick(0, 10));
    t = 100; const predicted = c.position(0); // 10.1
    c.onTick(mkTick(100, 10.06)); // master is 40 ms behind our prediction
    expect(c.position(0)).toBeCloseTo(predicted, 3); // no visible jump
    t = 100 + 600; expect(c.position(0)).toBeCloseTo(10.06 + 0.6, 2); // converged
    t = 800; c.onTick(mkTick(800, 40)); // seek
    expect(c.position(0)).toBeCloseTo(40, 3); // snapped, not slid
  });

  it("freezes when the link is lost so playheads never run on into the unknown, and resumes from truth", () => {
    t = 0; const c = new PlayheadClock(now); c.setLink(0, 0);
    c.onTick(mkTick(0, 5)); t = 200; c.freeze();
    t = 9000; expect(c.position(0)).toBeCloseTo(5.2, 2);
    c.onTick(mkTick(9000, 50)); expect(c.position(0)).toBeCloseTo(50, 3);
  });

  it("stops extrapolating when ticks stop arriving even without a disconnect notice", () => {
    t = 0; const c = new PlayheadClock(now); c.setLink(0, 0);
    c.onTick(mkTick(0, 5)); t = 60_000;
    expect(c.position(0)).toBeLessThan(5 + 3);
  });

  it("measures its own accuracy: jitter, last and worst correction", () => {
    t = 0; const c = new PlayheadClock(now); c.setLink(0, 0);
    let pos = 0;
    for (let i = 0; i < 40; i++) { t += 80 + (i % 5) * 6; pos += 0.08 + (i % 5) * 0.006 + (i % 3 === 0 ? 0.004 : 0); c.onTick(mkTick(t, pos)); }
    const s = c.stats();
    expect(s.ticks).toBe(40); expect(s.jitterMs).toBeGreaterThan(0); expect(s.maxErrorS).toBeLessThan(0.05); expect(s.lastErrorS).not.toBeNull();
  });
});
