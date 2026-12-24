/**
 * WP3 master side of the live tier. Runs in the master's renderer (where the engine lives), binds the registered
 * operations in ops.ts to the real engine / CommandBus / Auto DJ, and publishes the "engine", "clock" and "autodj"
 * topics. It adds no engine of its own and never touches the audio thread: it reads state at <= 12 Hz and only while
 * at least one remote is subscribed.
 *
 * Policy mirrored from the mobile host so the two remotes cannot disagree about what is safe:
 *   - Auto DJ owns its decks while ACTIVE / TRANSITIONING: seeking, scratching, loading and ejecting them is refused.
 *   - A playing deck is never replaced while "lock playing decks" is on.
 *   - Scratch sessions are supervised: one remote per deck, a watchdog, and they always end if the remote vanishes.
 */
import type { CommandBus } from "../../core/commands";
import type { DJEngine } from "../../core/engine/DJEngine";
import type { FxType, TrackInfo } from "../../core/engine/types";
import type { WebAudioEngine } from "../../audio/WebAudioEngine";
import type { LibraryStore } from "../../library/LibraryStore";
import type { PlaylistStore } from "../../library/PlaylistStore";
import type { AutoDJ } from "../../autodj/AutoDJ";
import { AUTO_DJ_DECKS } from "../../autodj/AutoDJ";
import type { WorkspaceStore } from "../../workspace/WorkspaceStore";
import { buildAutoDj, type SnapshotInput } from "../../remote/snapshot";
import { searchLibrary } from "../../remote/librarySearch";
import type { TrackIdIndex } from "../../remote/trackIds";
import { encodeWaveform, type EncodedWave, type WaveSource } from "../../remote/waveform";
import type { RemoteAutoDj } from "../../remote/protocol";
import { DistError } from "../contracts";
import { Executor, type Handlers, type StateSource, type Topics } from "../service";
import { PlaylistRevisions, playlistHandlers, playlistTopic } from "../slice";
import { libraryHandlers, libraryTopic, type LibraryDeps } from "../library/host";
import { audioHandlers, type AudioDeps } from "../audio/host";
import type { RemoteMidiHost } from "../midi/host";
import { lightingHost, type LightingHostDeps } from "../lighting/host";
import { showsHost, type ShowsHostDeps } from "../shows/host";
import { CollabHub } from "../collab/hub";
import { buildEngineWire, buildTick, type LiveEngineWire, type LiveTick } from "./model";
import { WAVE_CHUNK_BYTES, createDesktopRegistry, refuse, type LiveOps } from "./ops";
import { deskBusRule } from "./rules";

export interface DesktopDeps {
  bus: CommandBus;
  engine: DJEngine;
  audio: Pick<WebAudioEngine, "getStatus" | "getLevels" | "getPosition">;
  library: Pick<LibraryStore, "getState" | "getByRef" | "on">;
  playlists: PlaylistStore;
  autoDJ: AutoDJ;
  workspace: Pick<WorkspaceStore, "get" | "on" | "setDeckMode">;
  /** The host's existing per-deck waveform analysis (read-only). */
  analysis?: { get(deck: number): WaveSource | null; on?(event: "overview", cb: () => void): () => void };
  ids: TrackIdIndex;
  /** WP4: the stores and edit paths behind the remote library tools. Absent = those operations answer "unavailable". */
  /** WP5: streaming and preview. Absent = those operations answer "unavailable". */
  audioTools?: Omit<AudioDeps, "library" | "ids" | "log">;
  /** WP6: relayed controllers. Absent = those operations answer "unavailable". */
  midiHost?: RemoteMidiHost;
  /** WP7: read-only lighting status / DMX values and Virtual Stage venue sync. Absent = those operations answer "unavailable". */
  lightingTools?: Omit<LightingHostDeps, "log">;
  /** WP7B: show-design documents (Show Studio, lighting libraries, laser creative documents). */
  showTools?: Omit<ShowsHostDeps, "log">;
  libraryTools?: Omit<LibraryDeps, "library" | "playlists" | "ids" | "log" | "playlistRevisions">;
  log: { info(src: string, msg: string): void; warn(src: string, msg: string): void };
  now?: () => number;
  audit?: ConstructorParameters<typeof Executor>[0]["audit"];
  /** Tests shorten these. */
  tickMs?: number;
  stateMs?: number;
  scratchIdleMs?: number;
}

const SCRATCH_IDLE_MS = 3000;

function bytesToB64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

export interface DesktopHostParts { executor: Executor; collab: CollabHub; revisions: PlaylistRevisions; stats(): { scratching: number; held: number; tickSubscribers: number }; dispose(): void }

export function createDesktopExecutor(d: DesktopDeps): DesktopHostParts {
  const now = d.now ?? Date.now;
  const deckCount = (): number => (d.workspace.get().deckMode === 4 ? 4 : 2);
  const revisions = new PlaylistRevisions(d.playlists);
  const waves = new WeakMap<object, EncodedWave | null>();
  const disposers: (() => void)[] = [];

  // ── helpers ──────────────────────────────────────────────────────────────────
  const waveFor = (deck: number): EncodedWave | null => {
    const a = d.analysis?.get(deck);
    if (!a) return null;
    if (!waves.has(a)) {
      const dur = d.engine.getState().decks[deck]?.duration ?? 0;
      let w: EncodedWave | null = null;
      try { w = encodeWaveform(a, dur); } catch (e) { d.log.warn("distributed", `Waveform encode failed: ${String(e)}`); }
      waves.set(a, w);
    }
    return waves.get(a) ?? null;
  };
  const automationOwns = (deck: number): boolean => {
    const s = d.autoDJ.getState().status;
    return (s === "ACTIVE" || s === "TRANSITIONING") && (AUTO_DJ_DECKS as readonly number[]).includes(deck);
  };
  const letter = (deck: number) => String.fromCharCode(65 + deck);
  const deckOfAction = (action: string): number => Number(/^deck(\d)/.exec(action)?.[1] ?? 0) - 1;
  const phaseOf = (deck: number): number | null => {
    const e = d.engine.getState(); const m = e.masterDeck;
    if (m === null || m === deck || !e.decks[deck]?.sync) return null;
    try { return d.engine.phaseError(deck, m); } catch { return null; }
  };

  // ── topics ───────────────────────────────────────────────────────────────────
  /** A throttled, change-detecting source: `rev` moves only when the published value really changed. */
  function derived<T>(cap: StateSource["cap"], build: () => T, attach: (mark: () => void) => (() => void)[]): StateSource<T> {
    const subs = new Set<() => void>();
    let detach: (() => void)[] = [];
    let cur: T | undefined; let json = ""; let rev = 0; let dirty = true;
    let timer: ReturnType<typeof setTimeout> | null = null; let last = 0;
    const rebuild = () => { dirty = false; const v = build(); const j = JSON.stringify(v); if (cur === undefined || j !== json) { cur = v; json = j; rev++; } };
    const fire = () => { timer = null; last = now(); for (const cb of [...subs]) { try { cb(); } catch { /* one bad subscriber must not stop the others */ } } };
    const mark = () => {
      dirty = true;
      if (timer || subs.size === 0) return;
      const wait = Math.max(0, (d.stateMs ?? 80) - (now() - last));
      timer = setTimeout(fire, wait);
    };
    return {
      cap,
      get: () => { if (dirty || cur === undefined) rebuild(); return cur as T; },
      rev: () => { if (dirty || cur === undefined) rebuild(); return rev; },
      subscribe(cb) {
        subs.add(cb);
        if (subs.size === 1) { dirty = true; detach = attach(mark); }
        return () => { subs.delete(cb); if (subs.size === 0) { detach.forEach((x) => x()); detach = []; if (timer) { clearTimeout(timer); timer = null; } } };
      },
    };
  }

  const engineTopic = derived<LiveEngineWire>("view",
    () => buildEngineWire({
      engine: d.engine.getState(), settings: d.engine.getSettings(), deckCount: deckCount(),
      tempoSlider: (i) => d.engine.getActionValue(`deck${i + 1}.tempo`) ?? 0.5, routing: (i) => d.engine.channelRouting(i), audio: d.audio.getStatus(),
      idFor: (ref) => d.ids.idFor(ref), waveRev: (i) => waveFor(i)?.rev ?? null,
    }),
    (mark) => [d.engine.on("state", mark), d.workspace.on("change", mark), ...(d.analysis?.on ? [d.analysis.on("overview", mark)] : [])]);

  const autoTopic = derived<RemoteAutoDj>("autodj.view",
    () => {
      const e = d.engine.getState();
      const tp = d.autoDJ.transitionProgress();
      const inp = {
        engine: e, trackFor: (ref: string): TrackInfo | null => d.library.getByRef(ref) ?? null, ids: d.ids, automationDecks: AUTO_DJ_DECKS,
        transition: tp ? { outDeck: tp.outDeck, inDeck: tp.inDeck, progress: tp.progress, seconds: tp.seconds } : null,
      } as unknown as SnapshotInput;
      return buildAutoDj(d.autoDJ.getState(), inp);
    },
    (mark) => [d.autoDJ.on("change", mark), d.engine.on("state", mark), d.library.on("change", mark)]);

  // The clock: positions and levels stamped with the master's clock. It only runs while someone subscribes.
  let tickSubs = 0;
  const clockTopic: StateSource<LiveTick> = (() => {
    const subs = new Set<() => void>();
    let cur: LiveTick | null = null; let rev = 0; let timer: ReturnType<typeof setInterval> | null = null; let lastSig = ""; let lastEmit = 0;
    const read = (): LiveTick => buildTick(now(), d.engine.getState(), deckCount(), (i) => d.audio.getPosition(i), d.audio.getLevels(), phaseOf);
    const step = () => {
      const t = read();
      // Skip while nothing moves (paused, silent), but never stay quiet for more than a second: a remote shows the age of the last tick.
      const sig = JSON.stringify({ ...t, at: 0 });
      if (sig === lastSig && t.at - lastEmit < 1000) return;
      lastSig = sig; lastEmit = t.at; cur = t; rev++;
      for (const cb of [...subs]) { try { cb(); } catch { /* ignore */ } }
    };
    return {
      cap: "view" as const,
      get: () => cur ?? (cur = read()),
      rev: () => rev,
      subscribe(cb) {
        subs.add(cb); tickSubs = subs.size;
        if (!timer) { lastSig = ""; timer = setInterval(step, d.tickMs ?? 80); }
        return () => { subs.delete(cb); tickSubs = subs.size; if (subs.size === 0 && timer) { clearInterval(timer); timer = null; } };
      },
    };
  })();

  // ── scratch supervision ──────────────────────────────────────────────────────
  const scratches = new Map<number, { session: string; timer: ReturnType<typeof setTimeout> }>();
  const endScratch = (deck: number, why: string): void => {
    const s = scratches.get(deck); if (!s) return;
    clearTimeout(s.timer); scratches.delete(deck);
    d.engine.endScratch(deck);
    d.log.info("distributed", `Ended scratch on deck ${deck + 1} (${why})`);
  };
  disposers.push(() => { for (const k of [...scratches.keys()]) endScratch(k, "master stopped sharing"); });

  // Held momentary controls are released if the remote that pressed them vanishes. One registration per (session, action).
  const held = new Map<string, boolean>();
  const registered = new Set<string>();

  // ── handlers ─────────────────────────────────────────────────────────────────
  const sh = d.showTools ? showsHost({ ...d.showTools, log: d.log }) : null;
  const lt = d.lightingTools ? lightingHost({ ...d.lightingTools, log: d.log }) : null;
  const emptyTopic = (cap: "lighting.view") => ({ cap, get: () => ({}), rev: () => 0, subscribe: () => () => undefined });
  const handlers: Handlers = {
    "bus.send": ((input: LiveOps["bus.send"]["in"], ctx) => {
      const rule = deskBusRule(input.action, ctx.env.deckCount);
      if (!rule) throw new DistError("forbidden", "That control is not available remotely");
      if (rule.kind === "button" && input.value !== 0 && input.value !== 1) throw new DistError("invalid", "Buttons are 0 or 1");
      const press = input.value > 0;
      if (press && /\.eject$/.test(input.action)) {
        const deck = deckOfAction(input.action);
        if (d.autoDJ.getState().status === "TRANSITIONING" && (AUTO_DJ_DECKS as readonly number[]).includes(deck)) throw refuse("Auto DJ is mid-transition on that deck");
      }
      if (/^deck[1-4]\.seek$/.test(input.action)) {
        const deck = deckOfAction(input.action);
        if (automationOwns(deck)) throw refuse(`Auto DJ is controlling deck ${letter(deck)}. Pause Auto DJ to seek it.`);
      }
      if (!d.bus.has(input.action)) throw refuse("Not supported by this master");
      const source = ctx.caller.kind === "local" ? "ui" : "remote";
      const ok = d.bus.dispatch({ action: input.action, value: input.value, source });
      if (!ok) throw refuse("The master refused that action");
      if (rule.momentary && ctx.caller.kind !== "local") {
        const key = `${ctx.caller.session}|${input.action}`;
        if (press) {
          held.set(key, true);
          if (!registered.has(key)) {
            registered.add(key);
            ctx.onDisconnect(() => { registered.delete(key); if (held.get(key)) { held.delete(key); d.bus.dispatch({ action: input.action, value: 0, source: "remote" }); d.log.info("distributed", `Released ${input.action} (remote disconnected)`); } });
          }
        } else held.delete(key);
      }
      return { handled: true };
    }) as Handlers[string],

    "deck.load": ((input: LiveOps["deck.load"]["in"]) => {
      const ref = d.ids.refFor(input.track);
      const track = ref ? d.library.getByRef(ref) : null;
      if (!track) throw refuse("That track is no longer in the library");
      if (track.unavailableReason) throw refuse(track.unavailableReason);
      if (input.deck >= deckCount()) throw new DistError("unknown", "No such deck");
      const deck = d.engine.getState().decks[input.deck];
      if (!deck) throw new DistError("unknown", "No such deck");
      if (deck.playing && d.engine.getSettings().lockPlayingDecks) throw refuse(`Deck ${letter(input.deck)} is playing. Pause it first.`);
      if (automationOwns(input.deck)) throw refuse(`Auto DJ is using deck ${letter(input.deck)}. Load onto C or D, or pause Auto DJ.`);
      void d.engine.loadTrack(input.deck, track, "manual");
      const after = d.engine.getState().decks[input.deck];
      if (after.status === "loading" || after.track?.ref === track.ref) return { loading: true };
      throw refuse("The master did not accept that load");
    }) as Handlers[string],

    "deck.setBeatJump": ((input: LiveOps["deck.setBeatJump"]["in"]) => { d.engine.setBeatJumpSize(input.deck, input.beats); return { beats: d.engine.getState().decks[input.deck]?.beatJumpSize ?? input.beats }; }) as Handlers[string],

    "fx.setSlotType": ((input: LiveOps["fx.setSlotType"]["in"]) => { d.engine.setFxSlotType(input.unit, input.slot, input.type as FxType); return { type: d.engine.getState().fx[input.unit]?.slots[input.slot]?.type ?? input.type }; }) as Handlers[string],

    "scratch.step": ((input: LiveOps["scratch.step"]["in"], ctx) => {
      const { deck, phase } = input;
      const cur = scratches.get(deck);
      if (phase === "end") { if (cur && cur.session === ctx.caller.session) endScratch(deck, "remote released"); return { active: false }; }
      if (automationOwns(deck)) { if (cur) endScratch(deck, "Auto DJ took the deck"); throw refuse(`Auto DJ is controlling deck ${letter(deck)}. Pause Auto DJ to scratch it.`); }
      if (phase === "begin") {
        if (cur && cur.session !== ctx.caller.session) throw refuse(`Another device is scratching deck ${letter(deck)}`);
        if (!cur && !d.engine.beginScratch(deck)) throw refuse(`Deck ${letter(deck)} has no track ready`);
      } else if (!cur || cur.session !== ctx.caller.session) throw refuse("No scratch in progress");
      if (cur) clearTimeout(cur.timer);
      else ctx.onDisconnect(() => endScratch(deck, "remote disconnected"));
      scratches.set(deck, { session: ctx.caller.session, timer: setTimeout(() => endScratch(deck, "scratch timed out"), d.scratchIdleMs ?? SCRATCH_IDLE_MS) });
      if (phase === "move" && input.s) d.engine.scratchBy(deck, input.s);
      return { active: true };
    }) as Handlers[string],

    "autodj.do": ((input: LiveOps["autodj.do"]["in"]) => {
      const a = d.autoDJ.getState();
      const busy = a.status === "TRANSITIONING";
      switch (input.verb) {
        case "start": {
          if (a.status !== "OFF") throw refuse("Auto DJ is already running");
          if (!input.playlist || !d.playlists.get(input.playlist)?.refs.length) throw refuse("Choose a playlist with tracks");
          if (d.engine.getState().decks.slice(0, AUTO_DJ_DECKS.length).some((k) => k.playing)) throw refuse("Pause decks A and B before starting Auto DJ");
          void d.autoDJ.start(input.playlist); return { ok: true };
        }
        case "restart": if (a.status !== "OFF" || !a.current) throw refuse("Nothing to restart"); void d.autoDJ.restart(); return { ok: true };
        case "pause": if (a.status === "OFF" || a.status === "PAUSED") throw refuse("Auto DJ is not running"); d.autoDJ.pause("Paused from a remote computer"); return { ok: true };
        case "resume": if (a.status !== "PAUSED") throw refuse("Auto DJ is not paused"); d.autoDJ.resume(); return { ok: true };
        case "stop": if (a.status === "OFF") throw refuse("Auto DJ is already stopped"); d.autoDJ.stop(); return { ok: true };
        case "skip": if (a.status !== "ACTIVE" || a.preparing) throw refuse("Not ready to skip: wait for the next track to load"); d.autoDJ.skip(); return { ok: true };
        default: {
          // Index edits must name the track they saw: a stale view must not remove or move the wrong entry.
          if (a.execution && a.status !== "OFF") throw refuse("A prepared event stage owns the queue");
          if (busy) throw refuse("Wait until the transition finishes");
          const i = input.index ?? -1; const at = a.upcoming[i];
          if (!at) throw new DistError("stale", "That queue entry is gone");
          if (input.expect && d.ids.idFor(at) !== input.expect) throw new DistError("stale", "The queue changed. Refresh and try again.");
          if (input.verb === "queue.remove") d.autoDJ.remove(i);
          else if (input.verb === "queue.playNext") d.autoDJ.playNext(i);
          else { const to = input.to ?? -1; if (to < 0 || to >= a.upcoming.length) throw new DistError("invalid", "Invalid position"); d.autoDJ.move(i, to); }
          return { ok: true };
        }
      }
    }) as Handlers[string],

    "autodj.set": ((input: LiveOps["autodj.set"]["in"]) => { d.autoDJ.configure({ [input.flag]: input.value }); return { value: input.value }; }) as Handlers[string],

    "workspace.setDeckMode": ((input: LiveOps["workspace.setDeckMode"]["in"]) => { d.workspace.setDeckMode(input.mode); return { mode: d.workspace.get().deckMode }; }) as Handlers[string],

    // The minimum a remote needs to put a track on a deck: a bounded, paged search with opaque ids. The full library tools are the next work package.
    "library.find": ((input: LiveOps["library.find"]["in"]) => searchLibrary({ tracks: d.library.getState().tracks }, { q: input.q, sort: input.sort ?? "title", dir: input.dir, offset: input.offset ?? 0, limit: input.limit ?? 30 }, d.ids)) as Handlers[string],

    "wave.info": ((input: LiveOps["wave.info"]["in"]) => {
      const w = waveFor(input.deck); const t = d.engine.getState().decks[input.deck]?.track;
      return { rev: w?.rev ?? null, bytes: w?.bytes.length ?? 0, chunks: w ? Math.ceil(w.bytes.length / WAVE_CHUNK_BYTES) : 0, track: t ? d.ids.idFor(t.ref) : null };
    }) as Handlers[string],
    "wave.chunk": ((input: LiveOps["wave.chunk"]["in"]) => {
      const w = waveFor(input.deck);
      if (!w || w.rev !== input.rev) throw new DistError("stale", "The waveform changed; fetch it again");
      const start = input.index * WAVE_CHUNK_BYTES;
      if (start >= w.bytes.length) throw new DistError("invalid", "No such chunk");
      return { b64: bytesToB64(w.bytes.subarray(start, start + WAVE_CHUNK_BYTES)) };
    }) as Handlers[string],

    ...playlistHandlers(d.playlists, revisions),
    ...(d.midiHost ? d.midiHost.handlers() : {}),
    ...(lt ? lt.handlers : {}),
    ...(sh ? sh.handlers : {}),
    ...(d.audioTools ? audioHandlers({ ...d.audioTools, library: d.library, ids: d.ids, log: d.log }) : {}),
    ...(d.libraryTools ? libraryHandlers({ ...d.libraryTools, library: d.library, playlists: d.playlists, ids: d.ids, log: d.log, playlistRevisions: revisions }) : {}),
  };

  const topics: Topics = { ...(lt ? lt.topics : { lighting: emptyTopic("lighting.view"), stage: emptyTopic("lighting.view"), dmx: emptyTopic("lighting.view") }), "midi.out": d.midiHost ? d.midiHost.topic() : { cap: "midi.control", get: () => ({}), rev: () => 0, subscribe: () => () => undefined }, engine: engineTopic, clock: clockTopic, autodj: autoTopic, playlists: playlistTopic(d.playlists, revisions), library: d.libraryTools
      ? libraryTopic({ library: d.library, playlists: d.playlists, collections: d.libraryTools.collections, intel: d.libraryTools.intel })
      // Every client subscribes to "library"; a master without the tools still serves it (empty), so the link is never held back waiting for a topic.
      : { cap: "library.browse", get: () => ({ rev: 1, tracks: 0, analysed: 0, crates: 0, playlists: 0, tags: 0 }), rev: () => 1, subscribe: () => () => undefined } };
  const registry = createDesktopRegistry();
  // A master built without the library tools (tests, or a platform that lacks them) still answers every registered operation, honestly.
  for (const id of registry.ids()) if (!handlers[id]) handlers[id] = (() => { throw refuse("The library tools are not available on this master"); }) as Handlers[string];
  const collab = new CollabHub(d.now);
  topics.presence = collab.topic();
  const executor = new Executor({ registry, handlers, topics, env: () => ({ deckCount: deckCount() }), now: d.now, audit: (e) => { collab.note(e); d.audit?.(e); } });
  return { executor, collab, revisions, stats: () => ({ scratching: scratches.size, held: [...held.values()].filter(Boolean).length, tickSubscribers: tickSubs }), dispose: () => { collab.dispose(); disposers.forEach((x) => x()); disposers.length = 0; } };
}
