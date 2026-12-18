/**
 * RemoteHost — the renderer side of Remote Access. It is the ONLY place remote commands become engine actions, and
 * it adds no engine of its own:
 *
 *   state  : engine / Auto DJ / library  →  compact snapshot  →  main process  →  phones   (throttled, off when nobody is connected)
 *   control: phone → main (auth, permission, dedupe, rate)  →  here (re-validate, safeguards)  →  CommandBus ("remote" source)
 *
 * Everything runs on the renderer main thread at ≤ 12 Hz and only while a remote client is connected; the audio
 * worklets and the real-time thread are never touched. Track ids are opaque (no file paths leave this process).
 */
import type { CommandBus } from "../core/commands";
import type { DJEngine } from "../core/engine/DJEngine";
import type { WebAudioEngine } from "../audio/WebAudioEngine";
import type { LibraryStore } from "../library/LibraryStore";
import type { PlaylistStore } from "../library/PlaylistStore";
import type { AutoDJ } from "../autodj/AutoDJ";
import { AUTO_DJ_DECKS } from "../autodj/AutoDJ";
import type { WorkspaceStore } from "../workspace/WorkspaceStore";
import type { TrackInfo } from "../core/engine/types";
import { faderToGain } from "../core/engine/mixerMath";
import { MAX_QUEUE_LENGTH, QUEUE_CONFIRM_OVER, busRule, commandCap, hasCap, scrubText, type AckDetail, type Capability, type CollectionSummary, type HostFeatures, type LibraryQuery, type RejectCode, type RemoteCommand, type RemoteState } from "./protocol";
import type { RemoteBridge } from "./bridge";
import { searchLibrary, toRemoteTrack } from "./librarySearch";
import { collectionDetail, collectionRefs, isCollectionId, listCollections, trackDetail, type OrganiseSources, type Perms } from "./organise";
import { buildContext } from "../library/query/context";
import { buildState, buildTicks, diffState } from "./snapshot";
import { TrackIdIndex } from "./trackIds";
import { RemoteAudioHost } from "./RemoteAudioHost";
import { isAudioPerm, parseAudioMsg, type AudioPerm } from "./audio";
import { encodeWaveform, type EncodedWave, type WaveSource } from "./waveform";

interface Deps {
  bus: CommandBus; engine: DJEngine; audio: WebAudioEngine; library: LibraryStore; playlists: PlaylistStore; autoDJ: AutoDJ; workspace: WorkspaceStore;
  bridge: RemoteBridge;
  /** R3A: the host's existing per-deck analysis (read-only). Absent in older tests: no waveforms are offered. */
  analysis?: { get(deck: number): WaveSource | null; on?(event: "overview", cb: () => void): () => void };
  /** R2.3: read-only views of the existing collection, blend, set and event stores. Absent in older tests (playlists only). */
  organise?: OrganiseSources & { watch?(onChange: () => void): (() => void)[] };
  log: { info(src: string, msg: string): void; warn(src: string, msg: string): void };
  features?: Partial<HostFeatures>;
  now?: () => number;
}
type Ack = { ok: boolean; reason?: string; code?: RejectCode; detail?: AckDetail };
/** A held momentary control is released this long after its last press if the phone never says release. */
const HOLD_MAX_MS = 15_000;
/** A scratch session with no message for this long is ended by the host (finger lifted while offline, page frozen...). The phone sends a heartbeat. */
const SCRATCH_IDLE_MS = 3_000;
const TICK_MS = 80;
const STATE_MS = 100;
const SALT_KEY = "dbdj.remote.idsalt.v1";

export class RemoteHost {
  readonly ids: TrackIdIndex;
  /** Remote Audio Output (R2A): taps, per-listener WebRTC streams, host speaker mute/delay. */
  readonly audio: RemoteAudioHost;
  private clients = 0;
  private locked = false;
  private dirty = true;
  private last: RemoteState | null = null;
  private sentFull = false;
  private timers: ReturnType<typeof setInterval>[] = [];
  private unsub: (() => void)[] = [];
  private scratches = new Map<number, { client: string; timer: ReturnType<typeof setTimeout> }>();
  private held = new Map<string, { client: string; action: string; timer: ReturnType<typeof setTimeout> }>();
  private cancelled = new Set<string>();
  private trackCache: { tracks: readonly TrackInfo[]; map: Map<string, TrackInfo> } | null = null;
  private protectMaster = false;
  private counters = { commands: 0, rejected: 0, queries: 0 };
  private disposed = false;
  /** Bumps when anything a collection view could show changes. Sent in the state meta (a number), never the collections themselves. */
  private collRev = 1;
  /** Library changes (analysis updates arrive in bursts) are folded into one revision bump every 2 s. */
  private libDirtyAt = 0;
  /** R3A: encoded waveform per analysis object (identity), so identical analyses encode once and a re-analysis gets a new revision. */
  private waves = new WeakMap<object, EncodedWave | null>();

  constructor(private d: Deps) {
    let salt = 0x5eed;
    try { const s = localStorage.getItem(SALT_KEY); if (s) salt = Number(s) || salt; else { salt = Math.floor(Math.random() * 2 ** 31) + 1; localStorage.setItem(SALT_KEY, String(salt)); } } catch { /* private mode: fixed salt */ }
    this.ids = new TrackIdIndex(salt);
    this.audio = new RemoteAudioHost({ audio: d.audio, bridge: d.bridge, log: d.log, deckCount: () => this.deckCount() });
  }

  start(): void {
    const { bridge, engine, autoDJ, workspace, library, playlists } = this.d;
    this.unsub.push(bridge.onMessage((m) => this.onMessage(m)));
    try { void bridge.status?.().then((st) => this.audio.applyStatus(st)).catch(() => undefined); const off = bridge.onStatus?.((st) => this.audio.applyStatus(st)); if (off) this.unsub.push(off); } catch { /* bridge without status (tests) */ }
    const mark = () => { this.dirty = true; };
    this.unsub.push(engine.on("state", mark), autoDJ.on("change", mark), workspace.on("change", () => { mark(); this.publishHostInfo(); }), library.on("change", () => { mark(); this.libDirtyAt ||= (this.d.now ?? Date.now)(); }), playlists.on("change", () => { this.collRev++; mark(); }));
    if (this.d.analysis?.on) this.unsub.push(this.d.analysis.on("overview", mark));
    if (this.d.organise?.watch) this.unsub.push(...this.d.organise.watch(() => { this.collRev++; mark(); }));
    this.publishHostInfo();
    this.timers.push(setInterval(() => this.publishState(), STATE_MS), setInterval(() => this.publishTick(), TICK_MS));
  }

  dispose(): void {
    this.disposed = true;
    this.timers.forEach(clearInterval); this.timers = [];
    this.unsub.forEach((u) => u()); this.unsub = [];
    this.releaseAll("remote host stopped");
    this.audio.dispose();
  }

  stats() { return { clients: this.clients, locked: this.locked, held: this.held.size, ...this.counters }; }

  // ── features / state publication ─────────────────────────────────────────────

  private deckCount(): number { return this.d.workspace.get().deckMode === 4 ? 4 : 2; }
  private publishHostInfo(): void {
    this.d.bridge.publish({ type: "hostinfo", info: { deckCount: this.deckCount(), features: { decks: true, mixer: true, library: true, autodj: true, hotcues: true, headphoneCue: this.d.audio.getStatus().routing === "quad", artwork: true, audio: this.audio.supported(), ...this.d.features } } });
  }

  private trackFor = (ref: string): TrackInfo | null => {
    const tracks = this.d.library.getState().tracks;
    if (!this.trackCache || this.trackCache.tracks !== tracks) this.trackCache = { tracks, map: new Map(tracks.map((t) => [t.ref, t])) };
    return this.trackCache.map.get(ref) ?? null;
  };

  private snapshot(): RemoteState {
    const { engine, autoDJ, workspace } = this.d;
    const e = engine.getState();
    const mg = faderToGain(e.mixer.masterLevel);
    const tp = autoDJ.transitionProgress();
    return buildState({
      engine: e, deckCount: this.deckCount(), deckMode: workspace.get().deckMode, crossfaderAssign: engine.getSettings().crossfaderAssign,
      lockPlayingDecks: engine.getSettings().lockPlayingDecks, protectMaster: this.protectMaster, tempoDownIsFaster: engine.getSettings().tempoDownIsFaster, tempoSlider: (i) => engine.getActionValue(`deck${i + 1}.tempo`) ?? 0.5, autoDj: autoDJ.getState(),
      transition: tp ? { outDeck: tp.outDeck, inDeck: tp.inDeck, progress: tp.progress, seconds: tp.seconds } : null,
      trackFor: this.trackFor, ids: this.ids, audible: (i) => e.decks[i]?.playing === true && engine.channelRouting(i).outputGain * mg > 0.01,
      automationDecks: AUTO_DJ_DECKS, collRev: this.collRev, waveRev: (i) => this.waveFor(i)?.rev ?? null,
    });
  }

  /** The deck's current waveform payload, encoded once per analysis. Never touches audio or the file. */
  private waveFor(deck: number): EncodedWave | null {
    const a = this.d.analysis?.get(deck);
    if (!a) return null;
    if (!this.waves.has(a)) { const dur = this.d.engine.getState().decks[deck]?.duration ?? 0; let w: EncodedWave | null = null; try { w = encodeWaveform(a, dur); } catch (err) { this.d.log.warn("remote", `Waveform encode failed: ${String(err)}`); } this.waves.set(a, w); }
    return this.waves.get(a) ?? null;
  }
  /** Beat-phase error of a synced deck against the master, from the engine's own sync maths (null when it cannot be compared). */
  private phaseOf = (deck: number): number | null => {
    const e = this.d.engine.getState();
    const m = e.masterDeck;
    if (m === null || m === deck || !e.decks[deck]?.sync) return null;
    try { return this.d.engine.phaseError(deck, m); } catch { return null; }
  };

  private publishState(): void {
    if (this.libDirtyAt && (this.d.now ?? Date.now)() - this.libDirtyAt >= 2000) { this.libDirtyAt = 0; this.collRev++; this.dirty = true; }
    if (this.disposed || this.clients === 0 || !this.dirty) return;
    this.dirty = false;
    try {
      const next = this.snapshot();
      if (!this.sentFull) { this.d.bridge.publish({ type: "state", state: next }); this.sentFull = true; }
      else { const patch = diffState(this.last, next); if (patch) this.d.bridge.publish({ type: "patch", patch }); }
      this.last = next;
    } catch (err) { this.d.log.warn("remote", `State snapshot failed: ${String(err)}`); }
  }

  private publishTick(): void {
    if (this.disposed || this.clients === 0 || !this.sentFull) return;
    const { engine, audio } = this.d;
    const n = this.deckCount();
    const lv = audio.getLevels();
    const r2 = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 100) / 100;
    this.d.bridge.publish({ type: "tick", at: (this.d.now ?? Date.now)(), decks: buildTicks(engine.getState(), n, (i) => audio.getPosition(i), this.phaseOf), levels: lv.channels.slice(0, n).map(r2), master: r2(lv.master), xf: engine.getState().mixer.crossfader });
  }

  // ── messages from main ───────────────────────────────────────────────────────

  private onMessage(raw: unknown): void {
    if (!raw || typeof raw !== "object") return;
    const m = raw as { type?: string } & Record<string, unknown>;
    switch (m.type) {
      case "clients": {
        const count = Number(m.count) || 0;
        { const au = m.audio as { enabled?: boolean; perms?: Record<string, unknown> } | undefined; const perms: Record<string, AudioPerm> = {}; for (const [k, v] of Object.entries(au?.perms ?? {})) perms[k] = isAudioPerm(v) ? v : "off"; this.audio.setClients(au?.enabled === true, perms); }
        const lockedNow = m.locked === true;
        if (lockedNow && !this.locked) this.releaseAll("remote control locked");
        this.locked = lockedNow;
        if (count > 0 && this.clients === 0) { this.dirty = true; this.sentFull = false; this.publishHostInfo(); }
        if (count === 0) { this.releaseAll("no remote clients"); this.sentFull = false; this.last = null; }
        this.clients = count;
        return;
      }
      case "resync": this.dirty = true; this.sentFull = false; this.last = null; this.publishHostInfo(); return;
      case "clientGone": this.releaseClient(String(m.client)); this.audio.clientGone(String(m.client)); return;
      case "audio": { const a = parseAudioMsg(m.a); if (a.ok) void this.audio.onClientMessage(String(m.client), isAudioPerm(m.perm) ? m.perm : "off", a.value); return; }
      case "cancel": this.cancelled.add(String(m.id)); return;
      case "query": this.onQuery(String(m.id), String(m.kind), m.params, { events: (m.perms as { events?: unknown } | undefined)?.events === true }); return;
      case "cmd": {
        const id = String(m.id), client = String(m.client);
        const caps = Array.isArray(m.caps) ? (m.caps as Capability[]) : [];
        this.protectMaster = (m.settings as { protectMaster?: boolean } | undefined)?.protectMaster === true;
        let ack: Ack;
        // Re-check the lock here: a lock raised between main's check and this point must still win.
        try { ack = this.locked ? { ok: false, code: "locked", reason: "Remote control is locked by the host" } : this.execute(client, caps, m.cmd as RemoteCommand); }
        catch (err) { ack = { ok: false, code: "refused", reason: scrubText(String((err as Error)?.message ?? err), 120) }; }
        this.counters.commands++; if (!ack.ok) this.counters.rejected++;
        this.d.bridge.publish({ type: "ack", client, id, ...ack });
        this.dirty = true;
        return;
      }
    }
  }

  // ── command execution ────────────────────────────────────────────────────────

  private execute(client: string, caps: Capability[], cmd: RemoteCommand): Ack {
    const need = commandCap(cmd, this.deckCount());
    if (!need) return { ok: false, code: "unknown", reason: "That control is not available remotely" };
    if (!hasCap(caps, need.cap)) return { ok: false, code: "forbidden", reason: "This device is not allowed to do that" };
    if (cmd.k === "bus") return this.execBus(client, cmd);
    if (cmd.k === "load") return this.execLoad(cmd);
    if (cmd.k === "scratch") return this.execScratch(client, cmd);
    return this.execAutoDj(cmd);
  }

  private execBus(client: string, cmd: Extract<RemoteCommand, { k: "bus" }>): Ack {
    const rule = busRule(cmd.a, this.deckCount());
    if (!rule) return { ok: false, code: "unknown", reason: "That control is not available remotely" };
    if (rule.cap === "master" && this.protectMaster) return { ok: false, code: "forbidden", reason: "Master level is protected by the host" };
    if (rule.kind === "button" && cmd.v !== 0 && cmd.v !== 1) return { ok: false, code: "invalid", reason: "Buttons are 0 or 1" };
    if (rule.confirm && cmd.v > 0 && !cmd.confirm) return { ok: false, code: "confirm", reason: "Confirmation required" };
    // Unloading an audible deck is the high-impact case: refuse unless explicitly confirmed (already required above) and not on air mid-transition.
    if (/\.eject$/.test(cmd.a) && cmd.v > 0) {
      const deck = Number(/^deck(\d)/.exec(cmd.a)![1]) - 1;
      const as = this.d.autoDJ.getState();
      if (as.status === "TRANSITIONING" && (AUTO_DJ_DECKS as readonly number[]).includes(deck)) return { ok: false, code: "refused", reason: "Auto DJ is mid-transition on that deck" };
    }
    // R3A: waveform seeking never overrides Auto DJ ownership and needs a deliberate confirmation on a playing, audible deck.
    if (/^deck[1-4]\.seek$/.test(cmd.a)) {
      const deck = Number(/^deck(\d)/.exec(cmd.a)![1]) - 1;
      const letter = String.fromCharCode(65 + deck);
      const as = this.d.autoDJ.getState();
      if ((as.status === "ACTIVE" || as.status === "TRANSITIONING") && (AUTO_DJ_DECKS as readonly number[]).includes(deck)) return { ok: false, code: "refused", reason: `Auto DJ is controlling deck ${letter}. Pause Auto DJ to seek it.` };
      const dk = this.d.engine.getState().decks[deck];
      if (dk?.playing && !cmd.confirm) return { ok: false, code: "confirm", reason: `Deck ${letter} is playing. Confirm to jump.` };
    }
    if (!this.d.bus.has(cmd.a)) return { ok: false, code: "unavailable", reason: "Not supported by this host" };
    if (rule.momentary) {
      const key = `${client}:${cmd.a}`;
      const prev = this.held.get(key);
      if (prev) clearTimeout(prev.timer);
      if (cmd.v > 0) this.held.set(key, { client, action: cmd.a, timer: setTimeout(() => this.release(key, "hold timed out"), HOLD_MAX_MS) });
      else this.held.delete(key);
    }
    const ok = this.d.bus.dispatch({ action: cmd.a, value: cmd.v, source: "remote" });
    return ok ? { ok: true } : { ok: false, code: "refused", reason: "The host refused that action" };
  }

  /** On-screen scratching from a phone. The host owns the session: one client per deck, a watchdog, and it always ends on disconnect, lock or stop. */
  private execScratch(client: string, cmd: Extract<RemoteCommand, { k: "scratch" }>): Ack {
    const deck = cmd.deck, letter = String.fromCharCode(65 + deck);
    const cur = this.scratches.get(deck);
    if (cmd.p === "end") { if (cur && cur.client === client) this.endScratch(deck, "phone released"); return { ok: true }; }
    const as = this.d.autoDJ.getState();
    if ((as.status === "ACTIVE" || as.status === "TRANSITIONING") && (AUTO_DJ_DECKS as readonly number[]).includes(deck)) { if (cur) this.endScratch(deck, "Auto DJ took the deck"); return { ok: false, code: "refused", reason: `Auto DJ is controlling deck ${letter}. Pause Auto DJ to scratch it.` }; }
    if (cmd.p === "begin") {
      if (cur && cur.client !== client) return { ok: false, code: "refused", reason: `Another device is scratching deck ${letter}` };
      if (!cur && !this.d.engine.beginScratch(deck)) return { ok: false, code: "refused", reason: `Deck ${letter} has no track ready` };
    } else if (!cur || cur.client !== client) return { ok: false, code: "refused", reason: "No scratch in progress" };
    const prev = this.scratches.get(deck); if (prev) clearTimeout(prev.timer);
    this.scratches.set(deck, { client, timer: setTimeout(() => this.endScratch(deck, "scratch timed out"), SCRATCH_IDLE_MS) });
    if (cmd.p === "move" && cmd.s) this.d.engine.scratchBy(deck, cmd.s);
    return { ok: true };
  }
  private endScratch(deck: number, why: string): void {
    const s = this.scratches.get(deck); if (!s) return;
    clearTimeout(s.timer); this.scratches.delete(deck);
    this.d.engine.endScratch(deck);
    this.d.log.info("remote", `Ended scratch on deck ${deck + 1} (${why})`);
  }

  /** Releases a held momentary control exactly once (CUE / hot cue preview ends instead of sticking). */
  private release(key: string, why: string): void {
    const h = this.held.get(key);
    if (!h) return;
    clearTimeout(h.timer); this.held.delete(key);
    this.d.bus.dispatch({ action: h.action, value: 0, source: "remote" });
    this.d.log.info("remote", `Released ${h.action} (${why})`);
  }
  private releaseClient(client: string): void { for (const [dk, s] of [...this.scratches]) if (s.client === client) this.endScratch(dk, "remote device disconnected"); for (const [k, h] of [...this.held]) if (h.client === client) this.release(k, "remote device disconnected"); }
  private releaseAll(why: string): void { for (const dk of [...this.scratches.keys()]) this.endScratch(dk, why); for (const k of [...this.held.keys()]) this.release(k, why); }

  private execLoad(cmd: Extract<RemoteCommand, { k: "load" }>): Ack {
    const { engine, autoDJ } = this.d;
    const ref = this.ids.refFor(cmd.track);
    const track = ref ? this.d.library.getByRef(ref) : null;
    if (!track) return { ok: false, code: "unavailable", reason: "That track is no longer in the library" };
    if (track.unavailableReason) return { ok: false, code: "unavailable", reason: track.unavailableReason };
    const deck = engine.getState().decks[cmd.deck];
    if (!deck) return { ok: false, code: "unknown", reason: "No such deck" };
    const letter = String.fromCharCode(65 + cmd.deck);
    // Never replace what the room is hearing.
    if (deck.playing && engine.getSettings().lockPlayingDecks) return { ok: false, code: "refused", reason: `Deck ${letter} is playing. Pause it first.` };
    const a = autoDJ.getState();
    if ((a.status === "ACTIVE" || a.status === "TRANSITIONING") && (AUTO_DJ_DECKS as readonly number[]).includes(cmd.deck)) return { ok: false, code: "refused", reason: `Auto DJ is using deck ${letter}. Load onto C or D, or pause Auto DJ.` };
    void engine.loadTrack(cmd.deck, track, "manual");
    const after = engine.getState().decks[cmd.deck];
    if (after.status === "loading" || after.track?.ref === track.ref) return { ok: true };
    return { ok: false, code: "refused", reason: "The host did not accept that load" };
  }

  private execAutoDj(cmd: Extract<RemoteCommand, { k: "autodj" }>): Ack {
    const { autoDJ, engine } = this.d;
    const a = autoDJ.getState();
    const refuse = (reason: string, code: RejectCode = "refused"): Ack => ({ ok: false, code, reason });
    const refOf = (id?: string) => (id ? this.ids.refFor(id) : null);
    const busy = a.status === "TRANSITIONING";
    switch (cmd.a) {
      case "start": {
        if (a.status !== "OFF") return refuse("Auto DJ is already running");
        const id = cmd.playlist;
        if (!id || !this.d.playlists.get(id)?.refs.length) return refuse("Choose a playlist with tracks", "unavailable");
        if (engine.getState().decks.slice(0, AUTO_DJ_DECKS.length).some((d) => d.playing)) return refuse("Pause decks A and B before starting Auto DJ");
        void autoDJ.start(id);
        return { ok: true };
      }
      case "restart": if (a.status !== "OFF" || !a.current) return refuse("Nothing to restart"); void autoDJ.restart(); return { ok: true };
      case "pause": if (a.status === "OFF" || a.status === "PAUSED") return refuse("Auto DJ is not running"); autoDJ.pause("Paused from a remote device"); return { ok: true };
      case "resume": if (a.status !== "PAUSED") return refuse("Auto DJ is not paused"); autoDJ.resume(); return { ok: true };
      case "stop":
        if (a.status === "OFF") return refuse("Auto DJ is already stopped");
        if (!cmd.confirm) return { ok: false, code: "confirm", reason: "Confirmation required" };
        autoDJ.stop(); return { ok: true };
      case "skip": if (a.status !== "ACTIVE" || a.preparing) return refuse("Not ready to skip: wait for the next track to load"); autoDJ.skip(); return { ok: true };
      case "queue.add": {
        const ref = refOf(cmd.track);
        const t = ref ? this.d.library.getByRef(ref) : null;
        if (!t) return refuse("That track is no longer in the library", "unavailable");
        if (t.unavailableReason) return refuse(t.unavailableReason, "unavailable");
        if (a.execution && a.status !== "OFF") return refuse("A prepared event stage owns the queue");
        if (cmd.next && busy) return refuse("Wait until the transition finishes");
        if (a.upcoming.length >= MAX_QUEUE_LENGTH) return refuse(`The Auto DJ queue is full (${MAX_QUEUE_LENGTH} tracks)`);
        const before = a.upcoming.length;
        autoDJ.add([t.ref]);
        if (cmd.next && before > 0) autoDJ.move(before, 0);
        return { ok: true };
      }
      case "queue.addMany": {
        // Bounded, confirmed above a small size, never silently overwrites the queue, and reports what was and was not added.
        const wanted = cmd.tracks ?? [];
        if (!wanted.length) return refuse("No tracks chosen", "invalid");
        if (a.execution && a.status !== "OFF") return refuse("A prepared event stage owns the queue");
        if (cmd.next && busy) return refuse("Wait until the transition finishes");
        if (wanted.length > QUEUE_CONFIRM_OVER && !cmd.confirm) return { ok: false, code: "confirm", reason: `Confirm adding ${wanted.length} tracks` };
        const have = new Set<string>([...a.upcoming, ...(a.current ? [a.current] : [])]);
        const rejected: { id: string; reason: string }[] = [], refs: string[] = [];
        for (const tid of wanted) {
          const ref = refOf(tid), t = ref ? this.d.library.getByRef(ref) : null;
          if (!t) rejected.push({ id: tid, reason: "No longer in the library" });
          else if (t.unavailableReason) rejected.push({ id: tid, reason: scrubText(t.unavailableReason, 80) });
          else if (have.has(t.ref)) rejected.push({ id: tid, reason: "Already in the queue" });
          else { have.add(t.ref); refs.push(t.ref); }
        }
        const room = Math.max(0, MAX_QUEUE_LENGTH - a.upcoming.length);
        for (const r of refs.splice(room)) rejected.push({ id: this.ids.idFor(r), reason: `Queue limit reached (${MAX_QUEUE_LENGTH})` });
        const before = a.upcoming.length;
        if (!refs.length) return { ok: false, code: "refused", reason: "Nothing was added", detail: { added: 0, rejected, queueLength: before } };
        autoDJ.add(refs);
        // Move the new entries to the front together, keeping their order.
        if (cmd.next && before > 0) autoDJ.playNextAt(refs.map((_, k) => before + k));
        return { ok: true, detail: { added: refs.length, rejected, queueLength: autoDJ.getState().upcoming.length } };
      }
      default: {
        // Index edits must name the track they saw: a stale view must not remove or move the wrong entry.
        if (a.execution && a.status !== "OFF") return refuse("A prepared event stage owns the queue");
        if (busy) return refuse("Wait until the transition finishes");
        const i = cmd.index ?? -1;
        const at = a.upcoming[i];
        if (!at) return refuse("That queue entry is gone", "stale");
        if (cmd.expect && this.ids.idFor(at) !== cmd.expect) return refuse("The queue changed. Refresh and try again.", "stale");
        if (cmd.a === "queue.remove") autoDJ.remove(i);
        else if (cmd.a === "queue.playNext") autoDJ.playNext(i);
        else { const to = cmd.to ?? -1; if (to < 0 || to >= a.upcoming.length) return refuse("Invalid position", "invalid"); autoDJ.move(i, to); }
        return { ok: true };
      }
    }
  }

  // ── queries (HTTP-backed) ────────────────────────────────────────────────────

  /** One query context per request: smart crate members are evaluated lazily and memoised inside it. */
  private ctx(org: OrganiseSources) { return buildContext({ tracks: org.tracks(), collections: org.collections(), playlists: org.playlists(), intel: org.intel(), resolved: org.resolved }); }

  private onQuery(id: string, kind: string, params: unknown, perms: Perms = { events: false }): void {
    this.counters.queries++;
    // Defer so a burst of keystrokes can be cancelled before the scan starts.
    setTimeout(() => {
      if (this.cancelled.delete(id)) return;
      try {
        if (kind === "search") {
          const q = (params ?? {}) as LibraryQuery;
          const org = this.d.organise;
          let only: Set<string> | undefined;
          if (q.collection) {
            if (org) {
              if (!isCollectionId(q.collection) && !this.d.playlists.get(q.collection)) throw new Error("bad collection");
              const r = collectionRefs(org, q.collection, perms, this.ctx(org));
              if (!r.found) { this.d.bridge.publish({ type: "queryResult", id, ok: true, data: { total: 0, offset: 0, items: [], nextOffset: null, tookMs: 0, rev: this.collRev, gone: true } }); return; }
              only = new Set(r.refs);
            } else { const p = this.d.playlists.get(q.collection); only = new Set(p?.refs ?? []); }
          }
          const page = searchLibrary({ tracks: this.d.library.getState().tracks, only }, q, this.ids, undefined, () => this.cancelled.has(id), org ? { rich: org, ctx: () => this.ctx(org), rev: this.collRev } : {});
          this.d.bridge.publish({ type: "queryResult", id, ok: true, data: page });
        } else if (kind === "collection" && this.d.organise) {
          const cid = String((params as { id?: unknown } | null)?.id ?? "");
          const d = isCollectionId(cid) || this.d.playlists.get(cid) ? collectionDetail(this.d.organise, cid, perms, this.collRev, this.ids) : null;
          this.d.bridge.publish({ type: "queryResult", id, ok: true, data: d ?? { gone: true } });
        } else if (kind === "track" && this.d.organise) {
          const org = this.d.organise;
          const ref = this.ids.refFor(String((params as { id?: unknown } | null)?.id ?? ""));
          const d = ref ? trackDetail(org, ref, (t) => toRemoteTrack(t, this.ids, org), perms) : null;
          this.d.bridge.publish({ type: "queryResult", id, ok: true, data: d ?? { gone: true } });
        } else if (kind === "waveform") {
          const wid = String((params as { id?: unknown } | null)?.id ?? "");
          const n = this.deckCount();
          let found: { rev: string; b64: string } | null = null;
          for (let i = 0; i < n && !found; i++) {
            const t = this.d.engine.getState().decks[i]?.track;
            if (!t || this.ids.idFor(t.ref) !== wid) continue;
            const w = this.waveFor(i);
            if (w) found = { rev: w.rev, b64: bytesToB64(w.bytes) };
          }
          this.d.bridge.publish({ type: "queryResult", id, ok: true, data: found ?? { gone: true } });
        } else if (kind === "collections" && this.d.organise) {
          this.d.bridge.publish({ type: "queryResult", id, ok: true, data: listCollections(this.d.organise, perms, this.collRev) });
        } else if (kind === "collections") {
          const list: CollectionSummary[] = this.d.playlists.getState().playlists.map((p) => ({ id: p.id, kind: "playlist", name: scrubText(p.name, 60), count: p.refs.length }));
          this.d.bridge.publish({ type: "queryResult", id, ok: true, data: list });
        } else this.d.bridge.publish({ type: "queryResult", id, ok: false, error: "unknown query" });
      } catch (err) { this.d.bridge.publish({ type: "queryResult", id, ok: false, error: String(err) }); }
      finally { this.cancelled.delete(id); }
    }, 0);
  }
}

function bytesToB64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
