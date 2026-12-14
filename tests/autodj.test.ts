import { describe, expect, it } from "vitest";
import { AutoDJ } from "../src/autodj/AutoDJ";
import { compatibleKeys, DEFAULT_AUTO_DJ, planTransition, tempoGapOnly, tempoLeadInTarget, transitionRegion } from "../src/autodj/transition";
import { CommandBus } from "../src/core/commands";
import { DJEngine } from "../src/core/engine/DJEngine";
import { EventLog } from "../src/core/log";
import { LibraryStore } from "../src/library/LibraryStore";
import { PlaylistStore } from "../src/library/PlaylistStore";
import { browserFileRef } from "../src/library/BrowserLibrary";
import { FakeAudioEngine } from "./fakes";

async function setup(loader: (ref: string) => Promise<ArrayBuffer> = async () => new ArrayBuffer(180), stemAvailable?: (ref: string) => boolean) {
  const bus = new CommandBus(), audio = new FakeAudioEngine(), library = new LibraryStore(), playlists = new PlaylistStore(null);
  library.addFiles(["a", "b", "c", "d"].map((ref) => ({ ref, name: ref + ".wav" })));
  const engine = new DJEngine({ bus, audio, log: new EventLog(), browser: library, loadBytes: (t) => loader(t.ref) });
  const auto = new AutoDJ({ engine, bus, audio, library, playlists, analysis: { get: () => null }, stemAvailable });
  const playlist = playlists.create("Set", ["a", "b", "c"]);
  return { bus, audio, library, playlists, engine, auto, playlist };
}
async function settle() { for (let i = 0; i < 12; i++) await Promise.resolve(); }

describe("Auto DJ", () => {
  it("enables existing Sync at a compatible phrase and compensates for a small timer delay", async () => {
    const { auto, playlist, engine, audio } = await setup();
    await auto.start(playlist.id);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0.1, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 124, firstBeat: 0.2, confidence: 3, source: "analysis" });
    auto.tick();
    const plan = auto.getState().plan!;
    expect(plan.sync).toBe(true);
    audio.positions[0] = plan.mixOut + 0.02;
    auto.tick();
    expect(auto.getState().status).toBe("TRANSITIONING");
    expect(engine.getState().decks[1].sync).toBe(true);
    expect(engine.getState().decks[1].rate).toBeCloseTo(120 / 124);
    expect(audio.positions[1]).toBeCloseTo(plan.mixIn + 0.02 * 120 / 124);
  });

  it("phase-snaps after incoming playback starts so launch latency cannot leave beats flamming", async () => {
    const { auto, playlist, engine, audio } = await setup();
    await auto.start(playlist.id);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0.1, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 124, firstBeat: 0.2, confidence: 3, source: "analysis" });
    auto.tick();
    const plan = auto.getState().plan!;
    audio.positions[0] = plan.mixOut;
    const original = audio.setPlaying.bind(audio);
    audio.setPlaying = (deck, playing) => {
      original(deck, playing);
      if (deck === 1 && playing) audio.positions[0] += 0.035; // command/start latency on the outgoing deck
    };
    auto.tick();
    expect(auto.getState().status).toBe("TRANSITIONING");
    expect(engine.phaseError(1, 0)).toBeCloseTo(0, 5);
  });

  it("uses the transition type selected in Auto DJ settings", async () => {
    const { auto, playlist, engine } = await setup();
    await auto.start(playlist.id);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 124, firstBeat: 0, confidence: 3, source: "analysis" });
    auto.configure({ style: "beat-mix" }); auto.tick();
    expect(auto.getState().plan?.kind).toBe("beat-mix");
    auto.configure({ style: "crossfade" }); auto.tick();
    expect(auto.getState().plan?.kind).toBe("crossfade");
    auto.configure({ style: "quick-fade" }); auto.tick();
    expect(auto.getState().plan?.kind).toBe("quick-fade");
  });

  it("reports a crossfade plan when explicit Beat Mix cannot safely sync the tracks", async () => {
    const { auto, playlist } = await setup();
    auto.configure({ style: "beat-mix" }); await auto.start(playlist.id); auto.tick();
    expect(auto.getState().settings.style).toBe("beat-mix");
    expect(auto.getState().plan).toMatchObject({ kind: "crossfade", sync: false, reason: "Clean fade; BPM unknown for Deck A and Deck B" });
  });

  it("uses cached STEM routing for an enabled Intelligent Mashup transition", async () => {
    const { auto, playlist, engine, audio } = await setup(undefined, () => true);
    engine.setStemsSupport(true);
    auto.configure({ intelligentMashups: true, style: "beat-mix" });
    await auto.start(playlist.id);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 124, firstBeat: 0, confidence: 3, source: "analysis" });
    auto.tick();
    const plan = auto.getState().plan!;
    audio.positions[0] = plan.mixOut;
    auto.tick();
    expect(auto.getState()).toMatchObject({ status: "TRANSITIONING", message: "Intelligent Mashup: vocal overlay, then instrumental handover" });
    expect(engine.getState().decks[0].stems.enabled).toBe(true);
    expect(engine.getState().decks[1].stems.muted).toEqual([false, true, true, true]);
  });

  it("fade progress follows audio even when renderer ticks are delayed", async () => {
    const { auto, playlist, audio, engine } = await setup();
    await auto.start(playlist.id); auto.skip();
    audio.positions[1] += 1.5;
    auto.tick();
    expect(engine.getState().mixer.crossfader).toBeCloseTo(0.75);
  });

  it("loads the next deck, crossfades and advances without editing the playlist", async () => {
    const { auto, audio, engine, playlist, playlists } = await setup();
    await auto.start(playlist.id);
    expect(engine.getState().decks.map((d) => [d.track?.ref, d.playing])).toEqual([["a", true], ["b", false]]);
    audio.positions[0] = 173;
    auto.tick();
    expect(auto.getState().status).toBe("TRANSITIONING");
    for (let i = 1; i <= 100; i++) { audio.positions[1] += 0.1; auto.tick(); }
    await settle();
    expect(auto.getState()).toMatchObject({ status: "ACTIVE", current: "b", deck: 1, upcoming: ["c"] });
    expect(engine.getState().mixer.crossfader).toBe(1);
    expect(engine.getState().decks[0].track?.ref).toBe("c");
    expect(playlists.get(playlist.id)?.refs).toEqual(["a", "b", "c"]);
  });
  it("manual playhead and crossfader movement leave automation switched on", async () => {
    const { auto, bus, engine, playlist, audio } = await setup();
    await auto.start(playlist.id);
    bus.send("deck1.seek", 0.5, "midi");
    auto.tick();
    expect(auto.getState().status).toBe("ACTIVE");
    expect(audio.positions[0]).toBe(90);
    audio.positions[0] = 173; auto.tick(); audio.positions[1] += 0.1; auto.tick();
    bus.send("mixer.crossfader", 0.37, "midi");
    auto.tick();
    expect(auto.getState().status).toBe("TRANSITIONING");
    expect(engine.getState().mixer.crossfader).not.toBe(0.37);
    expect(engine.getState().decks.every((d) => d.playing)).toBe(true);
  });
  it("queue edits are temporary until explicitly saved", async () => {
    const { auto, playlist, playlists } = await setup();
    await auto.start(playlist.id);
    auto.add(["d"]); auto.playNext(2); await settle(); auto.remove(1); await settle();
    expect(auto.getState().upcoming).toEqual(["d", "c"]);
    expect(playlists.get(playlist.id)?.refs).toEqual(["a", "b", "c"]);
    auto.saveToPlaylist();
    expect(playlists.get(playlist.id)?.refs).toEqual(["a", "d", "c"]);
  });
  it("moves and removes a multi-track queue selection by position", async () => {
    const { auto, playlist } = await setup();
    await auto.start(playlist.id);
    auto.add(["d", "b"]); await settle();
    expect(auto.getState().upcoming).toEqual(["b", "c", "d", "b"]);
    auto.playNextAt([3, 2]); await settle();
    expect(auto.getState().upcoming).toEqual(["d", "b", "b", "c"]);
    auto.removeAt([1, 2]); await settle();
    expect(auto.getState().upcoming).toEqual(["d", "c"]);
  });
  it("starts from a selected track and refuses to overwrite a playing set", async () => {
    const { auto, playlist, engine } = await setup();
    await auto.start(playlist.id, "b");
    expect(auto.getState()).toMatchObject({ current: "b", upcoming: ["c"] });
    await auto.start(playlist.id, "a");
    expect(engine.getState().decks[0].track?.ref).toBe("b");
    expect(auto.getState().message).toContain("Pause the decks");
  });
  it("stopping during an asynchronous load cannot start playback later", async () => {
    let release!: (b: ArrayBuffer) => void;
    const { auto, playlist, engine } = await setup(() => new Promise((r) => { release = r; }));
    const starting = auto.start(playlist.id);
    auto.stop(); release(new ArrayBuffer(180)); await starting;
    expect(auto.getState().status).toBe("OFF");
    expect(engine.getState().decks[0].playing).toBe(false);
    expect(engine.getState().decks[0].status).toBe("empty");
  });
  it("manual loading cancels a pending automated preload", async () => {
    let release!: (b: ArrayBuffer) => void;
    const { auto, playlist, engine } = await setup((r) => r === "b" ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(new ArrayBuffer(180)));
    const starting = auto.start(playlist.id); await settle();
    await engine.loadTrack(1, { ref: "manual", title: "Manual", artist: "", album: "", source: "local", bpm: null, key: null });
    release(new ArrayBuffer(180)); await starting;
    expect(auto.getState().status).toBe("PAUSED");
    expect(engine.getState().decks[1].track?.ref).toBe("manual");
  });
  it("missing next file pauses without stopping the current deck; recovery retries it", async () => {
    const { auto, playlist, library, engine } = await setup();
    const t = library.getByRef("b")!;
    library.patchTracks([{ ...t, unavailableReason: "Reconnect files" }]);
    await auto.start(playlist.id);
    expect(auto.getState()).toMatchObject({ status: "PAUSED", upcoming: ["b", "c"] });
    expect(engine.getState().decks[0].playing).toBe(true);
    library.patchTracks([t]); auto.resume(); await settle();
    expect(auto.getState().status).toBe("ACTIVE");
    expect(engine.getState().decks[1].track?.ref).toBe("b");
  });
  it("repeat uses the original playlist after the selected starting track", async () => {
    const { auto, playlist } = await setup();
    auto.configure({ repeat: true }); await auto.start(playlist.id, "c");
    expect(auto.getState().upcoming).toEqual(["a", "b", "c"]);
  });

  it("retries an unavailable first track after reconnecting files", async () => {
    const { auto, playlist, library, engine } = await setup();
    const t = library.getByRef("a")!;
    library.patchTracks([{ ...t, unavailableReason: "Reconnect files" }]);
    await auto.start(playlist.id);
    expect(auto.getState().status).toBe("PAUSED");
    library.patchTracks([t]); auto.resume(); await settle();
    expect(engine.getState().decks[0].playing).toBe(true);
    expect(engine.getState().decks[1].track?.ref).toBe("b");
  });

  it("shuffle from a selected track includes the full playlist with the selected track first", async () => {
    const { auto, playlist } = await setup();
    auto.configure({ shuffle: true }); await auto.start(playlist.id, "b");
    expect(auto.getState().current).toBe("b");
    expect([...auto.getState().upcoming].sort()).toEqual(["a", "c"]);
  });

  it("stays armed without overriding a manual pause", async () => {
    const { auto, playlist, bus, engine } = await setup();
    await auto.start(playlist.id);
    bus.send("deck1.play"); auto.tick();
    expect(auto.getState()).toMatchObject({ status: "ACTIVE", message: "Deck paused; Auto DJ remains armed", nextSeconds: null });
    expect(engine.getState().decks[0].playing).toBe(false);
    expect(engine.getState().decks[1].playing).toBe(false);
    bus.send("deck1.play"); auto.tick();
    expect(engine.getState().decks[0].playing).toBe(true);
    expect(auto.getState().status).toBe("ACTIVE");
  });
  it("finishes a one-track playlist and leaves the queue off", async () => {
    const { auto, playlist, audio } = await setup();
    await auto.start(playlist.id, "c");
    audio.fire({ type: "ended", deck: 0 }); auto.tick();
    expect(auto.getState()).toMatchObject({ status: "OFF", message: "Playlist complete" });
  });
  it("restarts the preserved queue after Stop without returning to the playlist screen", async () => {
    const { auto, playlist, engine } = await setup();
    await auto.start(playlist.id);
    auto.stop();
    expect(auto.getState()).toMatchObject({ status: "OFF", current: "a", upcoming: ["b", "c"] });
    expect(engine.getState().decks[0].playing).toBe(true);
    await auto.restart();
    expect(auto.getState()).toMatchObject({ status: "ACTIVE", current: "a", upcoming: ["b", "c"] });
    expect(engine.getState().decks[0].playing).toBe(true);
    expect(engine.getState().decks[1].track?.ref).toBe("b");
  });

  it("restores the last edited queue in the off state and persists later edits", async () => {
    const { bus, audio, library, playlists, engine } = await setup();
    const saved: Array<{ playlistId: string | null; current: string | null; upcoming: string[]; played: string[] }> = [];
    const auto = new AutoDJ({ engine, bus, audio, library, playlists, analysis: { get: () => null }, rememberedQueue: { playlistId: "previous", current: "a", upcoming: ["c", "b"], played: ["d"] }, saveQueue: (queue) => saved.push(queue) });
    expect(auto.getState()).toMatchObject({ status: "OFF", playlistId: "previous", current: "a", upcoming: ["c", "b"], played: ["d"], message: "Last Auto DJ queue restored" });
    auto.remove(0);
    expect(saved.at(-1)).toEqual({ playlistId: "previous", current: "a", upcoming: ["b"], played: ["d"] });
  });

  it("adds selected playlist tracks to play next in their selected order", async () => {
    const { auto, playlist } = await setup();
    await auto.start(playlist.id);
    auto.playNextRefs(["d", "c"]);
    expect(auto.getState().upcoming).toEqual(["d", "c", "b", "c"]);
  });

  it("runs an immutable Prepared Stage Set and blocks an ineligible preloaded track",async()=>{
    const {bus,audio,library,playlists,engine}=await setup();let blocked:string[]=[];
    const prepared=new AutoDJ({engine,bus,audio,library,playlists,analysis:{get:()=>null},validatePreparedRef:(_plan,ref)=>ref==="b"?blocked:[]});
    const plan={schemaVersion:1 as const,id:"exec",createdAt:1,mode:"prepared-stage-set" as const,eventId:"evt",stageId:"stg",projectId:"set",projectRevision:1,snapshotId:"snap",snapshotVersion:1,validationId:"val",validationFingerprint:"fp",restrictionFingerprint:"rf",orderedRefs:["a","b","c"],preparedTransitionIds:[],startIndex:0};
    expect(await prepared.startPrepared(plan)).toBe(true);expect(prepared.getState()).toMatchObject({status:"ACTIVE",queueLocked:true,current:"a",upcoming:["b","c"],execution:{status:"running"}});
    prepared.add(["d"]);expect(prepared.getState().upcoming).toEqual(["b","c"]);
    blocked=["No longer family approved"];prepared.skip();expect(prepared.getState()).toMatchObject({status:"PAUSED",queueLocked:true,execution:{status:"paused",warning:"No longer family approved"}});expect(engine.getState().decks[1].playing).toBe(false);
  });

  it("restart recovers a session stopped during a transition to one controlled outgoing deck", async () => {
    const { auto, playlist, audio, engine } = await setup();
    await auto.start(playlist.id); auto.skip();
    expect(engine.getState().decks.every((d) => d.playing)).toBe(true);
    auto.stop(); await auto.restart();
    expect(auto.getState().status).toBe("ACTIVE");
    expect(audio.playing).toEqual([true, false]);
    expect(engine.getState().mixer.crossfader).toBe(0);
  });
});

describe("transition planning", () => {
  it("projects the exact playback plan into outgoing and incoming waveform regions", () => {
    const plan = { kind: "beat-mix" as const, mixOut: 180, mixIn: 16, seconds: 15, sync: true, reason: "test" };
    expect(transitionRegion(plan, 0, 0, 1, 240)).toEqual({ role: "out", label: "MIX OUT", start: 180, end: 195 });
    expect(transitionRegion(plan, 0, 1, 120 / 128, 240)).toEqual({ role: "in", label: "MIX IN", start: 16, end: 30.0625 });
  });
  it("uses the user-selected transition duration in the playback plan", async () => {
    const { engine, library } = await setup();
    await engine.loadTrack(0, library.getByRef("a")!); await engine.loadTrack(1, library.getByRef("b")!);
    const [a, b] = engine.getState().decks;
    expect(planTransition(a, b, { ...DEFAULT_AUTO_DJ, transitionSeconds: 15 }).seconds).toBe(15);
    expect(planTransition(a, b, { ...DEFAULT_AUTO_DJ, transitionSeconds: 30 }).seconds).toBe(30);
  });
  it("uses phrase boundaries and existing Sync for compatible grids, rejects extreme tempo changes", async () => {
    const { engine, library } = await setup();
    await engine.loadTrack(0, library.getByRef("a")!); await engine.loadTrack(1, library.getByRef("b")!);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0.1, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 124, firstBeat: 0.2, confidence: 3, source: "analysis" });
    let [a, b] = engine.getState().decks;
    const plan = planTransition(a, b, DEFAULT_AUTO_DJ);
    expect(plan.sync).toBe(true);
    expect((plan.mixOut - 0.1) / 32).toBeCloseTo(Math.round((plan.mixOut - 0.1) / 32));
    engine.setBeatGrid(1, { bpm: 170, firstBeat: 0, confidence: 3, source: "analysis" });
    [a, b] = engine.getState().decks;
    expect(planTransition(a, b, DEFAULT_AUTO_DJ)).toMatchObject({ sync: false, kind: "quick-fade" });
    expect(planTransition(a, b, { ...DEFAULT_AUTO_DJ, style: "beat-mix" }).sync).toBe(false);
  });
  it("follows the incoming deck's own tempo-range setting rather than a fixed ±10%", async () => {
    const { engine, library, bus } = await setup();
    await engine.loadTrack(0, library.getByRef("a")!); await engine.loadTrack(1, library.getByRef("b")!);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 170, firstBeat: 0, confidence: 3, source: "analysis" }); // ~29% gap: outside every range but Wide
    const decks = () => engine.getState().decks;
    expect(planTransition(decks()[0], decks()[1], DEFAULT_AUTO_DJ)).toMatchObject({
      sync: false, // deck 2 still at the default ±10%
      reason: "Tempo gap too large for Beat Mix (needs ±29%, Deck B's tempo range is ±10%) — widen it to cover a bigger gap",
    });
    bus.send("deck2.tempo.range"); // ±10% → ±16%
    expect(decks()[1].tempoRange).toBe(0.16);
    expect(planTransition(decks()[0], decks()[1], DEFAULT_AUTO_DJ).sync).toBe(false); // still short of ~29%
    bus.send("deck2.tempo.range"); // ±16% → Wide
    expect(decks()[1].tempoRange).toBe(1);
    expect(planTransition(decks()[0], decks()[1], DEFAULT_AUTO_DJ)).toMatchObject({ sync: true, kind: "beat-mix" });
  });
  it("beat-matches common 120 to 128 BPM transitions within the normal tempo range", async () => {
    const { engine, library } = await setup();
    await engine.loadTrack(0, library.getByRef("a")!); await engine.loadTrack(1, library.getByRef("b")!);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 128, firstBeat: 0, confidence: 3, source: "analysis" });
    expect(planTransition(engine.getState().decks[0], engine.getState().decks[1], DEFAULT_AUTO_DJ)).toMatchObject({ sync: true, kind: "beat-mix" });
  });
  it("names BPM Sync being off, rather than a generic message, when that's the actual blocker", async () => {
    const { engine, library } = await setup();
    await engine.loadTrack(0, library.getByRef("a")!); await engine.loadTrack(1, library.getByRef("b")!);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 124, firstBeat: 0, confidence: 3, source: "analysis" });
    const plan = planTransition(engine.getState().decks[0], engine.getState().decks[1], { ...DEFAULT_AUTO_DJ, bpmSync: false });
    expect(plan.reason).toBe("Clean fade; BPM Sync is switched off in Auto DJ settings");
  });
  it("names which deck's beat grid is unreliable, not just 'no reliable compatible beat grids'", async () => {
    const { engine, library } = await setup();
    await engine.loadTrack(0, library.getByRef("a")!); await engine.loadTrack(1, library.getByRef("b")!);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 124, firstBeat: 0, confidence: 0.5, source: "analysis" }); // below the reliability bar
    const plan = planTransition(engine.getState().decks[0], engine.getState().decks[1], DEFAULT_AUTO_DJ);
    expect(plan.reason).toBe("Clean fade; beat grid isn't reliable enough for Deck B");
  });
  it("handles Camelot, musical keys and unknown keys without inventing analysis", () => {
    expect(compatibleKeys("Am", "C major")).toBe(true);
    expect(compatibleKeys("12A", "1A")).toBe(true);
    expect(compatibleKeys("8A", "2A")).toBe(false);
    expect(compatibleKeys(null, "8A")).toBe(null);
  });
  it("keeps short-track transitions within both tracks", async () => {
    const { engine, library } = await setup(async () => new ArrayBuffer(2));
    await engine.loadTrack(0, library.getByRef("a")!); await engine.loadTrack(1, library.getByRef("b")!);
    const [a, b] = engine.getState().decks;
    const plan = planTransition(a, b, { ...DEFAULT_AUTO_DJ, bars: 32 });
    expect(plan.mixIn + plan.seconds).toBeLessThanOrEqual(2);
    expect(plan.mixOut + plan.seconds).toBeLessThanOrEqual(2);
  });
  it("browser file references survive reselection and distinguish different files", () => {
    const f = { name: "Track.wav", size: 100, lastModified: 42 };
    expect(browserFileRef(f)).toBe(browserFileRef({ ...f }));
    expect(browserFileRef(f)).not.toBe(browserFileRef({ ...f, size: 101 }));
  });
});

describe("tempo lead-in (pure helpers)", () => {
  async function gridded(aBpm: number, bBpm: number, aRate = 1, bRate = 1, confidence = 3) {
    const { engine, library } = await setup();
    await engine.loadTrack(0, library.getByRef("a")!); await engine.loadTrack(1, library.getByRef("b")!);
    engine.setBeatGrid(0, { bpm: aBpm, firstBeat: 0, confidence, source: "analysis" });
    engine.setBeatGrid(1, { bpm: bBpm, firstBeat: 0, confidence, source: "analysis" });
    if (aRate !== 1) engine.setRateDirect(0, aRate);
    if (bRate !== 1) engine.setRateDirect(1, bRate);
    const decks = engine.getState().decks;
    return [decks[0], decks[1]] as const;
  }

  it("is false when the tempo gap is actually within the incoming deck's range", async () => {
    const [a, b] = await gridded(120, 124);
    expect(tempoGapOnly(a, b, DEFAULT_AUTO_DJ)).toBe(false);
  });
  it("is false when BPM Sync is off, even with a real gap", async () => {
    const [a, b] = await gridded(120, 170);
    expect(tempoGapOnly(a, b, { ...DEFAULT_AUTO_DJ, bpmSync: false })).toBe(false);
  });
  it("is false when a grid isn't reliable enough, even with a real gap", async () => {
    const [a, b] = await gridded(120, 170, 1, 1, 0.5);
    expect(tempoGapOnly(a, b, DEFAULT_AUTO_DJ)).toBe(false);
  });
  it("is true for a genuine tempo-only gap", async () => {
    const [a, b] = await gridded(120, 138); // 13% gap: outside the default ±10%
    expect(tempoGapOnly(a, b, DEFAULT_AUTO_DJ)).toBe(true);
  });

  it("splits a closeable gap evenly and keeps both decks within the ±16% cap", async () => {
    const [a, b] = await gridded(120, 138); // geometric mean ≈128.67 → ~7.2% / ~6.8%
    const target = tempoLeadInTarget(a, b);
    expect(target.feasible).toBe(true);
    expect(target.outRate).toBeCloseTo(Math.sqrt(120 * 138) / 120, 4);
    expect(target.inRate).toBeCloseTo(Math.sqrt(120 * 138) / 138, 4);
    expect(Math.abs(target.outRate - 1)).toBeLessThanOrEqual(0.16);
    expect(Math.abs(target.inRate - 1)).toBeLessThanOrEqual(0.16);
  });
  it("reports infeasible when even a 16%-each split can't close the gap", async () => {
    const [a, b] = await gridded(100, 150); // native gap far too wide for either deck alone
    expect(tempoLeadInTarget(a, b).feasible).toBe(false);
  });
  it("builds on whatever manual tempo adjustment is already in place, not just the native BPMs", async () => {
    // Both decks already pushed toward each other by hand (the screenshot's exact situation):
    // native gap is small, so the *already-adjusted* gap the lead-in needs to close is tiny.
    const [a, b] = await gridded(120, 124, 1.02, 0.98);
    const target = tempoLeadInTarget(a, b);
    const midFromCurrent = Math.sqrt(120 * 1.02 * 124 * 0.98);
    expect(target.outRate).toBeCloseTo(midFromCurrent / 120, 4);
    expect(target.inRate).toBeCloseTo(midFromCurrent / 124, 4);
  });
});

describe("Auto DJ: Auto EQ integration", () => {
  /** Advances the fade's own clock (driven off the incoming deck's position) by `seconds` of real time. */
  function advance(audio: FakeAudioEngine, engine: DJEngine, incomingDeck: number, seconds: number) {
    audio.positions[incomingDeck] += seconds * engine.getState().decks[incomingDeck].rate;
  }
  async function begin(autoEq: Partial<import("../src/autodj/autoEq").AutoEqSettings> = {}) {
    const { auto, playlist, engine, audio, bus } = await setup();
    auto.configure({ autoEq: { ...DEFAULT_AUTO_DJ.autoEq, enabled: true, ...autoEq } });
    await auto.start(playlist.id);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0.1, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 120, firstBeat: 0.1, confidence: 3, source: "analysis" });
    auto.tick();
    const plan = auto.getState().plan!;
    audio.positions[0] = plan.mixOut + 0.01;
    auto.tick(); // this tick only opens the fade (mirrors the real per-frame loop)
    expect(auto.getState().status).toBe("TRANSITIONING");
    auto.tick(); // first tick *inside* the fade: applies the elapsed=0 curve values
    return { auto, engine, audio, bus, plan };
  }

  it("stays off existing transitions by default — engine.autoEq is never touched", async () => {
    const { auto, playlist, engine, audio } = await setup(); // DEFAULT_AUTO_DJ.autoEq.enabled === false
    await auto.start(playlist.id);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    auto.tick();
    audio.positions[0] = auto.getState().plan!.mixOut + 0.01;
    auto.tick();
    advance(audio, engine, 1, 2);
    auto.tick();
    expect(engine.getState().autoEq[0]).toEqual({ lowDb: 0, midDb: 0, highDb: 0, lowActive: true, midActive: true, highActive: true });
    expect(engine.getState().autoEq[1]).toEqual(engine.getState().autoEq[0]);
  });

  it("cuts the incoming deck's lows at the start of the fade and the outgoing deck's by the end", async () => {
    const { auto, engine, audio, plan } = await begin();
    const deck = auto.getState().deck, incoming = 1 - deck;
    expect(engine.getState().autoEq[incoming].lowDb).toBeLessThan(-1); // incoming starts cut
    expect(engine.getState().autoEq[deck].lowDb).toBeCloseTo(0, 1); // outgoing still has its manual EQ
    advance(audio, engine, incoming, plan.seconds - 0.1); // past the swap, but short of natural completion
    auto.tick();
    expect(engine.getState().autoEq[deck].lowDb).toBeLessThan(-1); // outgoing now cut, past the swap
  });

  it("restores both decks to neutral, re-armed, once the transition completes normally", async () => {
    const { auto, engine, audio, plan } = await begin();
    const deck = auto.getState().deck, incoming = 1 - deck;
    advance(audio, engine, incoming, plan.seconds + 0.5); // past the end
    auto.tick();
    expect(auto.getState().status).toBe("ACTIVE");
    for (const d of [deck, incoming]) expect(engine.getState().autoEq[d]).toEqual({ lowDb: 0, midDb: 0, highDb: 0, lowActive: true, midActive: true, highActive: true });
  });

  it("hands a band back to manual mid-transition through the real controller/action path, leaving the rest automated", async () => {
    const { auto, engine, audio, bus, plan } = await begin();
    const deck = auto.getState().deck, incoming = 1 - deck;
    advance(audio, engine, incoming, plan.seconds * 0.4);
    auto.tick();
    const before = engine.getState().autoEq[incoming];
    expect(before.midActive).toBe(true);
    bus.send(`mixer.channel${incoming + 1}.eq.mid`, 0.5); // the real DDJ-SB/UI path
    expect(engine.getState().autoEq[incoming].midActive).toBe(false);
    expect(engine.getState().autoEq[incoming].lowActive).toBe(true); // other bands keep automating
    advance(audio, engine, incoming, 1);
    auto.tick();
    expect(engine.getState().autoEq[incoming].lowDb).not.toBe(before.lowDb); // low kept moving
  });

  it("ramps a live cut back to neutral, rather than leaving it stuck, when Auto EQ is disabled mid-transition", async () => {
    const { auto, engine, audio, plan } = await begin();
    const deck = auto.getState().deck, incoming = 1 - deck;
    advance(audio, engine, incoming, plan.seconds * 0.3);
    auto.tick();
    const cut = engine.getState().autoEq[incoming].lowDb;
    expect(cut).toBeLessThan(-1);
    auto.configure({ autoEq: { ...DEFAULT_AUTO_DJ.autoEq, enabled: false } });
    auto.tick(); // hands every band back
    expect(engine.getState().autoEq[incoming].lowActive).toBe(false);
    for (let i = 0; i < 30; i++) engine.tick(); // the engine's own 40ms decay, independent of AutoDJ
    expect(engine.getState().autoEq[incoming]).toMatchObject({ lowDb: 0, midDb: 0, highDb: 0 });
  });

  it("leaves no stale cut behind when Auto DJ is stopped mid-transition, and the next transition starts clean", async () => {
    const { auto, engine, audio, plan } = await begin();
    const deck = auto.getState().deck, incoming = 1 - deck;
    advance(audio, engine, incoming, plan.seconds * 0.3);
    auto.tick();
    expect(engine.getState().autoEq[incoming].lowDb).toBeLessThan(-1);
    auto.stop();
    expect(engine.getState().autoEq[deck].lowActive).toBe(false);
    expect(engine.getState().autoEq[incoming].lowActive).toBe(false);
    for (let i = 0; i < 30; i++) engine.tick();
    expect(engine.getState().autoEq[deck]).toMatchObject({ lowDb: 0, midDb: 0, highDb: 0 });
    expect(engine.getState().autoEq[incoming]).toMatchObject({ lowDb: 0, midDb: 0, highDb: 0 });
  });

  it("a lows-only configuration leaves mids and highs untouched (0 dB) throughout", async () => {
    const { engine, audio, plan, auto } = await begin({ bands: { lows: true, mids: false, highs: false } });
    const incoming = 1 - auto.getState().deck;
    for (let t = 0; t <= plan.seconds; t += plan.seconds / 5) {
      advance(audio, engine, incoming, plan.seconds / 5);
      auto.tick();
      expect(engine.getState().autoEq[incoming].midDb).toBe(0);
      expect(engine.getState().autoEq[incoming].highDb).toBe(0);
    }
  });
});

describe("Auto DJ: tempo lead-in integration", () => {
  it("gradually closes a closeable tempo gap, over many ticks, until Beat Mix can engage on its own", async () => {
    const { auto, playlist, engine } = await setup();
    auto.configure({ tempoLeadIn: true });
    await auto.start(playlist.id);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 138, firstBeat: 0, confidence: 3, source: "analysis" }); // 13% gap: outside ±10% alone
    auto.tick();
    expect(auto.getState().plan).toMatchObject({ sync: false, kind: "quick-fade" }); // Smart + known BPMs + tempo gap
    for (let i = 0; i < 1000; i++) auto.tick();
    expect(auto.getState().plan).toMatchObject({ sync: true, kind: "beat-mix" });
    // Neither deck needed to move further than the lead-in's own cap.
    expect(Math.abs(engine.getState().decks[0].rate - 1)).toBeLessThanOrEqual(0.16);
    expect(Math.abs(engine.getState().decks[1].rate - 1)).toBeLessThanOrEqual(0.16);
  });

  it("never touches either deck's tempo when the setting is off (the default)", async () => {
    const { auto, playlist, engine } = await setup();
    await auto.start(playlist.id); // tempoLeadIn left at its default: false
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 138, firstBeat: 0, confidence: 3, source: "analysis" });
    for (let i = 0; i < 200; i++) auto.tick();
    expect(engine.getState().decks[0].rate).toBe(1);
    expect(engine.getState().decks[1].rate).toBe(1);
  });

  it("doesn't bother nudging a gap wider than a 16%-each split could ever close", async () => {
    const { auto, playlist, engine } = await setup();
    auto.configure({ tempoLeadIn: true });
    await auto.start(playlist.id);
    engine.setBeatGrid(0, { bpm: 100, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 150, firstBeat: 0, confidence: 3, source: "analysis" }); // native 50% gap
    for (let i = 0; i < 200; i++) auto.tick();
    expect(engine.getState().decks[0].rate).toBe(1);
    expect(engine.getState().decks[1].rate).toBe(1);
  });

  it("freezes a deck the moment its tempo fader is moved by hand, mid lead-in, while the other keeps converging", async () => {
    const { auto, playlist, engine, bus } = await setup();
    auto.configure({ tempoLeadIn: true });
    await auto.start(playlist.id);
    engine.setBeatGrid(0, { bpm: 120, firstBeat: 0, confidence: 3, source: "analysis" });
    engine.setBeatGrid(1, { bpm: 138, firstBeat: 0, confidence: 3, source: "analysis" });
    auto.tick();
    bus.send("deck1.tempo", 0.5); // the DJ grabs deck A's fader
    const frozenRate = engine.getState().decks[0].rate;
    for (let i = 0; i < 300; i++) auto.tick();
    expect(engine.getState().decks[0].rate).toBe(frozenRate);
    expect(engine.getState().decks[1].rate).not.toBe(1); // deck B kept moving on its own
  });
});
