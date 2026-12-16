import { Emitter } from "../core/events";
import type { CommandBus } from "../core/commands";
import type { DJEngine } from "../core/engine/DJEngine";
import type { AudioEngine } from "../core/engine/types";
import type { LibraryStore } from "../library/LibraryStore";
import { moveItem, type PlaylistStore } from "../library/PlaylistStore";
import type { AnalysisService } from "../analysis/AnalysisService";
import { compatibleKeys, DEFAULT_AUTO_DJ, planTransition, tempoGapOnly, tempoLeadInTarget, type AutoDJSettings, type TransitionPlan } from "./transition";
import { autoEqCurve, bassSwapOffset } from "./autoEq";
import { checkPlayable, frameAt, ratesFor, type PreparedTransition } from "../setstudio/transitionModel";
import { EchoFx } from "../setstudio/echoFx";
import { gridReliable } from "../preparation/beatGrid";
import type { PreparedStageExecutionPlan } from "../setstudio/PreparedSetValidation";

/**
 * Auto DJ works on decks A and B only (its "automation" decks — see DeckReservation in DJEngine).
 * Decks C/D are manual: Auto DJ never loads, plays, syncs or EQs them, and their playback never
 * blocks or confuses it. (The crossfader is shared: a C/D channel assigned to A or B follows it.)
 */
export const AUTO_DJ_DECKS = [0, 1] as const;

/** ≈1%/sec at the engine's ~40ms tick rate — a 16% nudge takes about 16s, imperceptibly gradual. */
const TEMPO_LEADIN_STEP = 0.0004;

export interface AutoDJState {
  status: "OFF" | "ACTIVE" | "PAUSED" | "TRANSITIONING";
  playlistId: string | null;
  current: string | null;
  deck: number;
  upcoming: string[];
  played: string[];
  preparing: boolean;
  queueLocked: boolean;
  plan: TransitionPlan | null;
  /** The AI Set Studio prepared transition being used for the next/current change, if any. */
  prepared: { id: string; name: string } | null;
  nextSeconds: number | null;
  message: string;
  settings: AutoDJSettings;
  /** Immutable event-linked execution context. It is never rebuilt from the edited project. */
  execution: { plan: PreparedStageExecutionPlan; status: "starting" | "running" | "paused" | "diverged" | "completed" | "stopped"; warning: string | null } | null;
}
export interface RememberedAutoDJQueue {
  playlistId: string | null;
  current: string | null;
  upcoming: string[];
  played: string[];
}
interface Options { engine: DJEngine; bus: CommandBus; audio: AudioEngine; library: LibraryStore; playlists: PlaylistStore; analysis: Pick<AnalysisService, "get">; stemAvailable?: (ref: string) => boolean; /** AI Set Studio prepared transitions (outgoing ref, incoming ref, playlist being played). */ preparedTransitions?: { find(outRef: string, inRef: string, playlistId: string | null): PreparedTransition | null; get?(id: string): PreparedTransition | null | undefined }; /** Current mandatory event checks, re-run at the existing load boundary. */ validatePreparedRef?: (plan: PreparedStageExecutionPlan, ref: string) => string[]; /** Fail-closed checks for the linked event/stage and candidate sources. */ validatePreparedContext?: (plan: PreparedStageExecutionPlan) => string[]; settings?: Partial<AutoDJSettings>; saveSettings?: (s: AutoDJSettings) => void; rememberedQueue?: Partial<RememberedAutoDJQueue>; saveQueue?: (q: RememberedAutoDJQueue) => void }

/** Only references and transient playback state; the library owns all track metadata. */
export class AutoDJ extends Emitter<{ change: AutoDJState }> {
  private state: AutoDJState;
  private generation = 0;
  private loadingDeck: number | null = null;
  private prepared: string | null = null;
  /** Copies captured at prepared start so later Transition Lab edits cannot alter the running plan. */
  private executionTransitions = new Map<string, PreparedTransition>();
  private fade: { from: number; elapsed: number; duration: number; incoming: string; lastPosition: number; mashup: boolean; eqSwapAt: number; prepared: PreparedTransition | null } | null = null;
  private echo: EchoFx;
  private unsub: (() => void)[];
  constructor(private o: Options) {
    super();
    const remembered = o.rememberedQueue;
    const refs = (value: unknown) => Array.isArray(value) ? value.filter((ref): ref is string => typeof ref === "string") : [];
    this.state = { status: "OFF", playlistId: typeof remembered?.playlistId === "string" ? remembered.playlistId : null, current: typeof remembered?.current === "string" ? remembered.current : null, deck: 0, upcoming: refs(remembered?.upcoming), played: refs(remembered?.played), preparing: false, queueLocked: false, plan: null, prepared: null, nextSeconds: null, message: remembered?.current || refs(remembered?.upcoming).length ? "Last Auto DJ queue restored" : "", settings: { ...DEFAULT_AUTO_DJ, ...o.settings }, execution: null };
    // Manual deck/mixer actions intentionally leave automation active. Once
    // started, Auto DJ owns the transition schedule until STOP AUTO DJ is used.
    this.echo = new EchoFx(o.engine);
    this.unsub = [o.audio.on((e) => { if (e.type === "error") this.pause(`Audio error: ${e.message}`); })];
  }
  getState(): AutoDJState { return this.state; }
  /**
   * Read-only view of the transition actually executing (Lighting Phase L5B): which decks, how far (0..1 of the
   * audio transition, from Auto DJ's own deck-position clock) and the saved transition in use. Null when no
   * transition is running. Nothing outside Auto DJ can change the transition through this.
   */
  transitionProgress(): { outDeck: number; inDeck: number; progress: number; seconds: number; incoming: string; preparedId: string | null } | null {
    const f = this.fade;
    if (!f || (this.state.status !== "TRANSITIONING" && this.state.status !== "PAUSED")) return null;
    const out = this.state.deck;
    return { outDeck: out, inDeck: 1 - out, progress: f.duration > 0 ? Math.min(1, f.elapsed / f.duration) : 1, seconds: f.duration, incoming: f.incoming, preparedId: f.prepared?.id ?? null };
  }
  /** FX unit Auto DJ's Echo Out is driving right now (it restores the unit afterwards), or null. */
  echoUnit(): number | null { return this.echo.unit; }
  private set(patch: Partial<AutoDJState>) {
    this.state = { ...this.state, ...patch };
    if ("playlistId" in patch || "current" in patch || "upcoming" in patch || "played" in patch) this.o.saveQueue?.({ playlistId: this.state.playlistId, current: this.state.current, upcoming: this.state.upcoming, played: this.state.played });
    this.emit("change", this.state);
  }
  configure(patch: Partial<AutoDJSettings>) {
    const settings = { ...this.state.settings, ...patch };
    this.o.saveSettings?.(settings);
    this.set({ settings, plan: this.state.status === "TRANSITIONING" ? this.state.plan : null });
  }
  private send(action: string, value = 1) { this.o.bus.send(action, value, "system"); }
  /** Only call cancelAutoEq when there's actually something to release — Auto EQ may never have run this fade. */
  private releaseAutoEqIfEngaged(deck: number) {
    const a = this.o.engine.getState().autoEq[deck];
    if (a.lowDb || a.midDb || a.highDb || !a.lowActive || !a.midActive || !a.highActive) this.o.engine.cancelAutoEq(deck);
  }
  private play(deck: number, playing: boolean) { if (this.o.engine.getState().decks[deck].playing !== playing) this.send(`deck${deck + 1}.play`); }
  private cancelLoad() {
    ++this.generation;
    if (this.loadingDeck !== null) this.o.engine.cancelPendingLoad(this.loadingDeck);
    this.loadingDeck = null;
  }
  pause(message = "Automatic transitions paused; decks remain under your control") {
    if (this.state.status === "OFF") return;
    this.cancelLoad();
    this.echo.restore();
    this.set({ status: "PAUSED", preparing: false, message, execution: this.state.execution ? { ...this.state.execution, status: "paused" } : null });
  }
  stop() {
    this.cancelLoad();
    // Stop (unlike Pause) never resumes this transition, so let any live automation ramp back
    // to neutral — from wherever it currently is — instead of leaving a stale cut in place.
    if (this.fade) { this.releaseAutoEqIfEngaged(this.state.deck); this.releaseAutoEqIfEngaged(1 - this.state.deck); }
    this.echo.restore();
    this.fade = null; this.prepared = null;
    this.set({ status: "OFF", preparing: false, queueLocked: false, plan: null, prepared: null, nextSeconds: null, message: "Auto DJ stopped; decks remain under manual control", execution: this.state.execution ? { ...this.state.execution, status: "stopped" } : null });
  }
  /** Restart the preserved session after STOP without rebuilding or losing queue edits. */
  async restart(): Promise<void> {
    if (this.state.status !== "OFF" || !this.state.current) return;
    const deck = this.state.deck, other = 1 - deck;
    this.fade = null; this.prepared = null;
    // STOP deliberately leaves audio alone. Restart establishes one clear
    // outgoing deck even if STOP was pressed halfway through a transition.
    this.play(other, false);
    let current = this.o.engine.getState().decks[deck];
    if (current.status !== "ready" || current.track?.ref !== this.state.current) {
      if (!await this.load(deck, this.state.current)) return;
      current = this.o.engine.getState().decks[deck];
    }
    this.send("mixer.crossfader", deck);
    this.play(deck, true);
    this.set({ status: "ACTIVE", queueLocked: !!this.state.execution, plan: null, nextSeconds: null, message: "Auto DJ restarted — preparing next track", execution: this.state.execution ? { ...this.state.execution, status: "running" } : null });
    await this.prepare();
  }
  dispose() { this.stop(); this.unsub.forEach((f) => f()); }
  private arrange(refs: string[], first?: string): string[] {
    // Only the starting entry is pinned; intentional repeats of that track stay in the list.
    const at = first === undefined ? -1 : refs.indexOf(first);
    let rest = at < 0 ? refs.slice() : [...refs.slice(0, at), ...refs.slice(at + 1)];
    if (this.state.settings.shuffle) for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    if (this.state.settings.keyAware) {
      const ordered: string[] = first ? [first] : rest.splice(0, 1);
      while (rest.length) {
        const key = this.o.library.getByRef(ordered[ordered.length - 1])?.key;
        const at = rest.findIndex((r) => compatibleKeys(key, this.o.library.getByRef(r)?.key) === true);
        ordered.push(...rest.splice(Math.max(0, at), 1));
      }
      return ordered;
    }
    return first ? [first, ...rest] : rest;
  }
  async start(playlistId: string, selectedRef?: string) {
    if (this.o.engine.getState().decks.slice(0, AUTO_DJ_DECKS.length).some((d) => d.playing)) {
      this.set({ message: "Pause the decks (A and B) before starting a new Auto DJ set." }); return;
    }
    const p = this.o.playlists.get(playlistId);
    if (!p?.refs.length) return;
    this.stop();
    this.executionTransitions.clear();
    const index = selectedRef ? p.refs.indexOf(selectedRef) : 0;
    const refs = this.arrange(this.state.settings.shuffle || this.state.settings.keyAware ? p.refs : p.refs.slice(Math.max(0, index)), index >= 0 ? selectedRef : undefined);
    const [current, ...upcoming] = refs;
    this.set({ status: "ACTIVE", playlistId, current, deck: 0, upcoming, played: [], message: "Loading first track…", execution: null });
    if (!await this.load(0, current)) return;
    this.resetDeck(0);
    this.send("mixer.crossfader", 0);
    this.play(0, true);
    this.set({ message: "Preparing next track" });
    await this.prepare();
  }
  /** Start an immutable, freshly validated event-linked sequence through this existing engine. */
  async startPrepared(plan: PreparedStageExecutionPlan, playlistId: string | null = null): Promise<boolean> {
    if (this.state.status !== "OFF") { this.set({ message: "Stop the current Auto DJ session before starting a prepared stage." }); return false; }
    if (this.o.engine.getState().decks.slice(0, AUTO_DJ_DECKS.length).some((d) => d.playing)) { this.set({ message: "Pause the decks (A and B) before starting a prepared stage." }); return false; }
    const refs = [...plan.orderedRefs].slice(plan.startIndex);
    if (!refs.length) { this.set({ message: "The prepared execution plan is empty." }); return false; }
    const contextReasons = this.o.validatePreparedContext?.(plan) ?? [];
    if (contextReasons.length) { this.set({ message: `Prepared start blocked: ${contextReasons.join(" · ")}` }); return false; }
    const failed = refs.map((ref) => ({ ref, reasons: this.o.validatePreparedRef?.(plan, ref) ?? [] })).find((x) => x.reasons.length);
    if (failed) { this.set({ message: `Prepared start blocked for ${this.o.library.getByRef(failed.ref)?.title ?? failed.ref}: ${failed.reasons.join(" · ")}` }); return false; }
    this.stop();
    this.executionTransitions = new Map(plan.preparedTransitionIds.flatMap((id) => {
      const transition = this.o.preparedTransitions?.get?.(id);
      return transition ? [[id, structuredClone(transition)] as const] : [];
    }));
    const [current, ...upcoming] = refs, execution = { plan: structuredClone(plan), status: "starting" as const, warning: null };
    this.set({ status: "ACTIVE", playlistId, current, deck: 0, upcoming, played: [], preparing: false, queueLocked: true, plan: null, prepared: null, nextSeconds: null, message: "Loading prepared stage…", execution });
    if (!await this.load(0, current)) return false;
    this.resetDeck(0); this.send("mixer.crossfader", 0); this.play(0, true);
    this.set({ message: "Prepared Stage Set running", execution: { ...execution, status: "running" } });
    await this.prepare(); return this.state.status !== "OFF" && this.state.status !== "PAUSED";
  }
  private resetDeck(deck: number) {
    if (this.o.engine.getState().decks[deck].sync) this.send(`deck${deck + 1}.sync`);
    this.send(`deck${deck + 1}.tempo.reset`);
    this.send(`mixer.channel${deck + 1}.volume`, 1);
    if (this.o.engine.getState().mixer.channels[deck].mute) this.send(`mixer.channel${deck + 1}.mute`);
  }
  private async load(deck: number, ref: string): Promise<boolean> {
    const t = this.o.library.getByRef(ref);
    if (!t || t.unavailableReason) { this.pause(t?.unavailableReason ?? "Track missing from library. Reconnect its original file to continue."); return false; }
    const execution = this.state.execution;
    if (execution) {
      const reasons = [...(this.o.validatePreparedContext?.(execution.plan) ?? []), ...(this.o.validatePreparedRef?.(execution.plan, ref) ?? [])];
      if (reasons.length) { this.pause(`Prepared track blocked before load: ${t.title} — ${reasons.join(" · ")}`); this.set({ execution: { ...execution, warning: reasons.join(" · ") } }); return false; }
    }
    const token = ++this.generation;
    this.loadingDeck = deck;
    this.set({ preparing: true });
    await this.o.engine.loadTrack(deck, t, "auto-dj");
    if (token !== this.generation) return false;
    this.loadingDeck = null;
    this.set({ preparing: false });
    const d = this.o.engine.getState().decks[deck];
    if (d.status !== "ready" || d.track?.ref !== ref) { this.pause(d.error ?? "Could not load track. Reconnect the file and resume."); return false; }
    return true;
  }
  private async prepare() {
    if (this.state.status !== "ACTIVE" || this.state.preparing) return;
    if (!this.state.upcoming.length && this.state.settings.repeat && this.state.playlistId) {
      const p = this.o.playlists.get(this.state.playlistId);
      if (p?.refs.length) this.set({ upcoming: this.arrange(p.refs) });
    }
    const next = this.state.upcoming[0];
    if (!next || this.prepared === next) return;
    const deck = 1 - this.state.deck;
    if (this.o.engine.getState().decks[deck].playing) { this.pause("Pause the other deck before resuming Auto DJ."); return; }
    if (!await this.load(deck, next)) return;
    this.resetDeck(deck);
    this.prepared = next;
    this.set({ plan: null, message: "Next track ready — analysing transition" });
  }
  resume() {
    if (this.state.status !== "PAUSED" || !this.state.current) return;
    const e = this.o.engine.getState();
    // Only Auto DJ's own decks: a manually playing deck C/D is not "the playing deck" to continue from.
    const active = e.decks.slice(0, AUTO_DJ_DECKS.length).map((d, i) => ({ d, i })).filter(({ d }) => d.playing && d.status === "ready");
    if (!active.length && !this.state.played.length && ["empty", "error"].includes(e.decks[this.state.deck].status)) {
      this.set({ status: "ACTIVE", message: "Retrying first track…" });
      void this.retryFirst(); return;
    }
    if (active.length === 2 && this.fade && e.decks[this.state.deck].track?.ref === this.state.current && e.decks[1 - this.state.deck].track?.ref === this.fade.incoming) {
      this.fade.from = e.mixer.crossfader; this.fade.duration = Math.max(1, this.fade.duration - this.fade.elapsed); this.fade.elapsed = 0;
      this.fade.lastPosition = this.o.audio.getPosition(1 - this.state.deck);
      this.set({ status: "TRANSITIONING", message: "Resuming from the current crossfader position" }); return;
    }
    if (active.length !== 1) { this.set({ message: "Leave one deck playing, then resume Auto DJ." }); return; }
    const { d, i } = active[0];
    this.fade = null; this.prepared = null;
    const at = this.state.upcoming.indexOf(d.track!.ref);
    this.set({ status: "ACTIVE", queueLocked: !!this.state.execution, deck: i, current: d.track!.ref, upcoming: at >= 0 ? this.state.upcoming.slice(at + 1) : this.state.upcoming, plan: null, message: "Continuing from the playing deck", execution: this.state.execution ? { ...this.state.execution, status: d.track!.ref === this.state.current ? "running" : "diverged" } : null });
    void this.prepare();
  }
  private async retryFirst() {
    const deck = this.state.deck;
    if (!this.state.current || !await this.load(deck, this.state.current)) return;
    this.resetDeck(deck); this.send("mixer.crossfader", deck); this.play(deck, true);
    await this.prepare();
  }
  add(refs: string[]) { if (this.state.execution && this.state.status !== "OFF") { this.set({ message: "Prepared Stage Set queue is locked; stop it before changing the running order." }); return; } this.set({ upcoming: [...this.state.upcoming, ...refs.filter((r) => !!this.o.library.getByRef(r))] }); if (this.state.status === "ACTIVE") void this.prepare(); }
  /** Add tracks to the front of the editable queue, preserving their selected order. */
  playNextRefs(refs: string[]) {
    if (this.state.execution && this.state.status !== "OFF") { this.set({ message: "Prepared Stage Set queue is locked; recommendations remain advisory." }); return; }
    const playable = refs.filter((r) => !!this.o.library.getByRef(r));
    if (!playable.length || this.state.status === "TRANSITIONING" || this.fade) return;
    this.editUpcoming([...playable, ...this.state.upcoming]);
  }
  private editUpcoming(refs: string[]) {
    if (this.state.execution && this.state.status !== "OFF") { this.set({ message: "Prepared Stage Set queue is locked." }); return; }
    if (this.state.status === "TRANSITIONING" || this.fade) return;
    if (refs[0] !== this.state.upcoming[0]) { this.cancelLoad(); this.prepared = null; }
    this.set({ upcoming: refs, preparing: this.loadingDeck !== null, plan: null });
    void this.prepare();
  }
  remove(index: number) { this.editUpcoming(this.state.upcoming.filter((_, i) => i !== index)); }
  move(from: number, to: number) { this.editUpcoming(moveItem(this.state.upcoming, from, to)); }
  playNext(index: number) { this.move(index, 0); }
  /** Remove several queue positions at once (indices, not refs — a ref can be queued twice). */
  removeAt(indices: number[]) { const drop = new Set(indices); if (drop.size) this.editUpcoming(this.state.upcoming.filter((_, i) => !drop.has(i))); }
  /** Move several queue positions to the front, keeping their queue order. */
  playNextAt(indices: number[]) {
    const pick = new Set(indices), u = this.state.upcoming;
    if (pick.size) this.editUpcoming([...u.filter((_, i) => pick.has(i)), ...u.filter((_, i) => !pick.has(i))]);
  }
  saveToPlaylist() {
    if (this.state.playlistId) this.o.playlists.replaceTracks(this.state.playlistId, [...this.state.played, ...(this.state.current ? [this.state.current] : []), ...this.state.upcoming]);
    this.set({ message: "Queue saved back to playlist" });
  }
  skip() {
    if (this.state.status !== "ACTIVE" || this.state.preparing || !this.prepared) return;
    this.begin(true);
  }
  private begin(quick = false) {
    const { engine } = this.o;
    const out = this.state.deck, incoming = 1 - out;
    const decks = engine.getState().decks;
    if (!this.prepared || decks[incoming].track?.ref !== this.prepared || decks[incoming].status !== "ready") return;
    if (this.state.execution) {
      const reasons=this.o.validatePreparedRef?.(this.state.execution.plan,this.prepared)??[];
      if(reasons.length){this.pause(`Prepared track blocked before transition: ${decks[incoming].track?.title??this.prepared} — ${reasons.join(" · ")}`);this.set({execution:{...this.state.execution,warning:reasons.join(" · ")}});return;}
    }
    const prep = quick ? null : this.preparedPlan(out, incoming);
    let plan = prep?.plan ?? planTransition(decks[out], decks[incoming], this.state.settings, this.o.analysis.get(out), this.o.analysis.get(incoming));
    const lateness = Math.max(0, (this.o.audio.getPosition(out) - plan.mixOut) / decks[out].rate);
    // A delayed preload or a stalled renderer may miss the chosen phrase. Never force a late beat mix.
    if (!prep && plan.sync && lateness > 0.25) plan = planTransition(decks[out], decks[incoming], { ...this.state.settings, style: "crossfade" }, this.o.analysis.get(out), this.o.analysis.get(incoming));
    if (quick) { plan.seconds = Math.min(2, plan.seconds); plan.sync = false; plan.kind = "quick-fade"; }
    if (plan.sync) {
      engine.setMaster(out);
    }
    const outBpm = engine.baseBpm(out), inBpm = engine.baseBpm(incoming);
    // Prepared transition: key lock as saved; a manual target tempo applies to the incoming deck only (the playing track is never jolted).
    if (prep) {
      if (engine.getState().decks[incoming].keylock !== prep.t.keyLock) engine.setKeylock(incoming, prep.t.keyLock);
      if (!plan.sync && prep.t.syncMode === "manual" && prep.inRate !== 1) engine.setRateDirect(incoming, prep.inRate);
    }
    const matchedIncomingRate = plan.sync && outBpm && inBpm ? outBpm * engine.getState().decks[out].rate / inBpm : engine.getState().decks[incoming].rate;
    const phaseOffset = plan.sync ? lateness * matchedIncomingRate : 0;
    engine.seekTo(incoming, plan.mixIn + phaseOffset);
    this.play(incoming, true);
    // Engage Sync only after both decks are running. toggleSync then performs its
    // immediate phase snap, removing decoder/command scheduling latency before
    // the crossfade becomes audible; tick() keeps the phases locked afterwards.
    if (plan.sync && !engine.getState().decks[incoming].sync) this.send(`deck${incoming + 1}.sync`);
    const currentRef = decks[out].track?.ref;
    const mashup = !prep && !!(plan.sync && this.state.settings.intelligentMashups && currentRef && this.o.stemAvailable?.(currentRef) && this.o.stemAvailable?.(this.prepared));
    if (mashup) {
      engine.setStemMix(out, [true, true, true, true], [.72, .82, .82, .72]);
      engine.setStemMix(incoming, [true, false, false, false], [.78, 0, 0, 0]);
      this.send("mixer.crossfader", .5);
    }
    const eqSwapAt = bassSwapOffset(plan, decks[out], this.state.settings.autoEq);
    this.fade = { from: engine.getState().mixer.crossfader, elapsed: 0, duration: plan.seconds, incoming: this.prepared, lastPosition: this.o.audio.getPosition(incoming), mashup, eqSwapAt, prepared: prep?.t ?? null };
    this.set({ status: "TRANSITIONING", queueLocked: true, plan, prepared: prep ? { id: prep.t.id, name: prep.t.name } : null, nextSeconds: 0, message: mashup ? "Intelligent Mashup: vocal overlay, then instrumental handover" : plan.reason });
  }
  /**
   * A saved AI Set Studio transition for the loaded pair, validated against what is actually loaded.
   * Anything that can't be honoured (sync beyond the deck's tempo range, missing grids) is dropped and
   * said so; an unusable transition returns null and the standard Auto DJ transition is used instead.
   */
  private preparedPlan(out: number, incoming: number): { plan: TransitionPlan; t: PreparedTransition; inRate: number } | null {
    if (!this.o.preparedTransitions || this.state.settings.preparedTransitions === false) return null;
    const decks = this.o.engine.getState().decks, a = decks[out], b = decks[incoming];
    if (!a?.track || !b?.track || a.status !== "ready" || b.status !== "ready") return null;
    const t = this.state.execution
      ? [...this.executionTransitions.values()].find((candidate) => candidate.outRef === a.track!.ref && candidate.inRef === b.track!.ref) ?? null
      : this.o.preparedTransitions.find(a.track.ref, b.track.ref, this.state.playlistId);
    if (!t) return null;
    const facts = (d: typeof a, i: number) => ({ trackId: d.track?.trackId ?? null, duration: d.duration, bpm: this.o.engine.baseBpm(i), gridReliable: gridReliable(d.beatGrid), tempoRange: d.tempoRange });
    const fa = facts(a, out), fb = facts(b, incoming);
    const check = checkPlayable(t, fa, fb, { echo: EchoFx.available(this.o.engine) });
    if (!check.ok) return null;
    const r = ratesFor(t, { bpm: fa.bpm, firstBeat: 0, gridReliable: fa.gridReliable, duration: fa.duration }, { bpm: fb.bpm, firstBeat: 0, gridReliable: fb.gridReliable, duration: fb.duration });
    const reason = [`Prepared transition: ${t.name}`, ...check.notes].join(" · ");
    return { t, inRate: r.inRate, plan: { kind: check.sync ? "beat-mix" : "crossfade", mixOut: t.mixOut, mixIn: t.mixIn, seconds: t.seconds, sync: check.sync, reason } };
  }
  tick() {
    if (this.state.status === "OFF" || this.state.status === "PAUSED" || this.o.audio.getStatus().state !== "running") return;
    const deck = this.state.deck, incoming = 1 - deck;
    const decks = this.o.engine.getState().decks;
    if (this.state.execution && this.state.current && decks[deck].playing) {
      const reasons = this.o.validatePreparedRef?.(this.state.execution.plan, this.state.current) ?? [];
      if (reasons.length && this.state.execution.warning !== reasons.join(" · ")) this.set({ message: `Current track no longer passes event rules; it will not be used again automatically: ${reasons.join(" · ")}`, execution: { ...this.state.execution, warning: reasons.join(" · ") } });
    }
    if (this.fade && this.state.status === "TRANSITIONING") {
      if (!decks[incoming].playing || decks[incoming].track?.ref !== this.fade.incoming) { this.pause("Incoming deck changed; check playback before resuming."); return; }
      const position = this.o.audio.getPosition(incoming);
      this.fade.elapsed += Math.max(0, position - this.fade.lastPosition) / decks[incoming].rate;
      this.fade.lastPosition = position;
      const progress = Math.min(1, this.fade.elapsed / this.fade.duration);
      if (this.fade.prepared) {
        // Saved Transition Lab instructions: the same frame the Lab preview plays.
        const f = frameAt(this.fade.prepared, progress);
        this.send("mixer.crossfader", this.fade.from + (incoming - this.fade.from) * f.crossfader);
        if (this.fade.prepared.eqMode !== "off") {
          this.o.engine.setAutoEq(deck, f.out);
          this.o.engine.setAutoEq(incoming, f.in);
        }
        this.echo.set(deck, f.echo);
      } else if (this.fade.mashup) {
        this.o.engine.setStemMix(deck, [true, true, true, true], [.72 * (1 - progress), .82 * (1 - progress), .82 * (1 - progress), .72 * (1 - progress)]);
        this.o.engine.setStemMix(incoming, [true, true, true, true], [.78, .82 * progress, .82 * progress, .72 * progress]);
      } else this.send("mixer.crossfader", this.fade.from + (incoming - this.fade.from) * progress);
      if (this.fade.prepared) { /* EQ is driven by the prepared frame above */ }
      else if (this.state.settings.autoEq.enabled) {
        const outCurve = autoEqCurve("out", this.fade.elapsed, this.fade.duration, this.fade.eqSwapAt, this.state.settings.autoEq);
        const inCurve = autoEqCurve("in", this.fade.elapsed, this.fade.duration, this.fade.eqSwapAt, this.state.settings.autoEq);
        this.o.engine.setAutoEq(deck, { low: outCurve.lowDb, mid: outCurve.midDb, high: outCurve.highDb });
        this.o.engine.setAutoEq(incoming, { low: inCurve.lowDb, mid: inCurve.midDb, high: inCurve.highDb });
      } else {
        // Covers disabling Auto EQ mid-transition: stop driving it and let any live cut ramp out.
        // Guarded so a transition that was never automated (the common, off-by-default case)
        // doesn't get its pristine autoEq state needlessly marked as "taken over".
        this.releaseAutoEqIfEngaged(deck);
        this.releaseAutoEqIfEngaged(incoming);
      }
      if (progress >= 1) {
        if (this.fade.mashup) { this.o.engine.setStemMix(incoming, [true, true, true, true], [1, 1, 1, 1]); this.send("mixer.crossfader", incoming); }
        this.play(deck, false);
        if (decks[deck].sync) this.send(`deck${deck + 1}.sync`);
        this.o.engine.setMaster(incoming);
        this.o.engine.resetAutoEq(deck);
        this.o.engine.resetAutoEq(incoming);
        this.echo.restore();
        this.fade = null; this.prepared = null;
        this.set({ status: "ACTIVE", queueLocked: !!this.state.execution, prepared: null, deck: incoming, played: [...this.state.played, this.state.current!], current: this.state.upcoming[0], upcoming: this.state.upcoming.slice(1), plan: null, message: "Transition complete" });
        void this.prepare();
      }
      return;
    }
    if (this.state.preparing) return;
    if (!this.state.upcoming.length) {
      if (this.state.settings.repeat) { void this.prepare(); return; }
      if (!decks[deck].playing) {
        const execution = this.state.execution;
        this.stop();
        this.set({ message: execution ? "Prepared Stage Set complete" : "Playlist complete", execution: execution ? { ...execution, status: "completed" } : null });
      }
      return;
    }
    if (!this.prepared) { void this.prepare(); return; }
    if (this.state.settings.tempoLeadIn && tempoGapOnly(decks[deck], decks[incoming], this.state.settings)) {
      const target = tempoLeadInTarget(decks[deck], decks[incoming]);
      if (target.feasible) {
        this.o.engine.stepTempoLeadIn(deck, target.outRate, TEMPO_LEADIN_STEP);
        this.o.engine.stepTempoLeadIn(incoming, target.inRate, TEMPO_LEADIN_STEP);
      }
    }
    const prep = this.preparedPlan(deck, incoming);
    const plan = prep?.plan ?? planTransition(decks[deck], decks[incoming], this.state.settings, this.o.analysis.get(deck), this.o.analysis.get(incoming));
    const preparedInfo = prep ? { id: prep.t.id, name: prep.t.name } : null;
    if (preparedInfo?.id !== this.state.prepared?.id) this.set({ prepared: preparedInfo });
    const position = this.o.audio.getPosition(deck);
    if (!decks[deck].playing) {
      if (this.state.nextSeconds !== null || this.state.message !== "Deck paused; Auto DJ remains armed") this.set({ nextSeconds: null, message: "Deck paused; Auto DJ remains armed" });
      return;
    }
    const nextSeconds = Math.max(0, (plan.mixOut - position) / decks[deck].rate);
    this.set({ plan, nextSeconds });
    if (position >= plan.mixOut) this.begin();
  }
}
