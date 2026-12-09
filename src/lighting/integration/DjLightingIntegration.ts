/**
 * Lighting Phase L5B: the shared DJ ↔ lighting integration service.
 *
 * One service connects DJ state to the EXISTING lighting services — no DJ component depends on lighting, and no
 * second lighting engine, clock, scheduler or controller system is created:
 *
 *  - It READS DJ state through narrow ports (deck / mixer / Auto DJ snapshots, accepted bus commands, completed
 *    shared-scheduler actions). It never sends a DJ action, so lighting can't start, stop, seek or alter audio —
 *    and a lighting failure can't interrupt playback (every entry point is guarded).
 *  - It WRITES lighting only through the Show Studio's integration seam: weighted looks composed into the show
 *    frame (applyLook: manual overrides win, documented options only, output limits / flash guard / blackout
 *    downstream) and Director / reactive changes through the same runtime overlay show clips use.
 *  - It runs inside the lighting tick (≈ 40 Hz, main thread, outside the audio render thread).
 *
 * Precedence (highest first) — one composition, never automations overwriting each other in turn:
 *   1. Blackout / safety (output path)          4. Auto DJ transition blend (outgoing ↔ incoming)
 *   2. Performer's manual overrides             5. The playing show / track show / set show
 *   3. DJ-triggered accents (by priority)       6. Director & reactive lighting (the base look)
 *
 * Output is NEVER armed by this service. Disabling it (or Auto DJ lighting) leaves Auto DJ audio untouched.
 */
import { Emitter } from "../../core/events";
import type { EventLog } from "../../core/log";
import type { LightingPerformance } from "../performance/LightingPerformance";
import { ALL_GROUP } from "../performance/LightingPerformance";
import type { ShowStudio } from "../show/ShowStudio";
import type { FixtureShowLook, ShowFrame, SideEffect } from "../show/evaluator";
import { newClip } from "../show/model";
import type { SectionLabel, TrackLightingMeta } from "../intelligence/types";
import { applyCurve, BUILT_IN_TRANSITION_PRESETS, envelope } from "./presets";
import { blendLook, composeOver, deckWeights, focusWeights, scaleLook, type DeckAudio } from "./blend";
import { TriggerEngine, type DjEvent } from "./triggers";
import { advanceProgress, compensation, type CompensationReport } from "./latency";
import type { OutputKind } from "../io";
import { sanitiseIntegration } from "./config";
import { AUTO_DJ_LIGHTING_MODE_LABELS, DEFAULT_INTEGRATION, DISCRETE_LANES, type IntegrationConfig, type IntegrationTransition, type LifecycleState, type LightingTransitionPreset, type LightingTrigger, type TrackReadiness, type TransitionLighting } from "./types";
import { sampleLane } from "../show/automation";
import { transitionKey, type SetLightingPlan, type SetLightingSettings } from "./setLighting";
import type { SetLightingRecord } from "./types";
import { effectDef, effectSettings, isEffectType } from "../performance/effects";

/** A deck as the integration sees it (a snapshot; built by the app from DJEngine state). */
export interface DjDeckSnapshot {
  ready: boolean;
  playing: boolean;
  ref: string | null;
  title: string | null;
  outputGain: number;
  assign: string;
  hotcues: readonly (number | null)[];
  loop: boolean;
  roll: number | null;
  slipping: boolean;
  stemsMuted: readonly boolean[];
}

export interface AutoDjSnapshot {
  status: "OFF" | "ACTIVE" | "PAUSED" | "TRANSITIONING";
  deck: number;
  current: string | null;
  next: string | null;
  /** The transition actually executing (Auto DJ's own clock), null when none. */
  transition: { outDeck: number; inDeck: number; progress: number; incoming: string; preparedId: string | null; seconds?: number | null } | null;
  /** Seconds until the next transition starts (null = not scheduled). */
  nextSeconds: number | null;
  message: string;
}

export interface IntegrationPorts {
  decks(): DjDeckSnapshot[];
  crossfader(): number;
  masterDeck(): number | null;
  autoDj(): AutoDjSnapshot;
  /** The track's saved lighting preferences (Phase L3), by library ref. */
  trackLighting(ref: string): TrackLightingMeta | null;
  /** The musical section playing on a deck (label + confidence 0..1), null = unknown. */
  section?(deck: number): { label: SectionLabel; confidence: number } | null;
  /** Saved Transition Lab transition's lighting component, by transition id. */
  transitionLighting?(id: string): TransitionLighting | null;
  /** ms to the next `beats` boundary on a deck (quantised triggers), ms per beat. */
  msToBoundary?(deck: number | null, beats: number): number | null;
  msPerBeat?(deck: number | null): number | null;
  /** The set being played (set-scoped triggers / Set Show mode). */
  setId?(): string | null;
  /** Set Show mode (Phase L5C): the set lighting arrangement's show for a track, if prepared. */
  setShowFor?(ref: string): string | null;
  /** Lighting of a Blend Steering Group containing BOTH tracks (as transition lighting), null = none. */
  blendGroupLighting?(outRef: string | null, inRef: string | null): TransitionLighting | null;
  /** Transition Lab preview on the real decks (its own clock, 0..1 of the overlap) with the candidate's lighting. */
  labPreview?(): { outDeck: number; inDeck: number; progress: number; lighting: TransitionLighting | null } | null;
}

interface Host {
  getConfig(): { performance: { integration?: unknown }; universes?: readonly { universe: number; output: OutputKind }[] };
  patchPerformance(p: { integration: IntegrationConfig }): void;
  on(e: "config", fn: () => void): () => void;
}

interface Opts {
  host: Host;
  lx: LightingPerformance;
  shows: ShowStudio;
  ports: IntegrationPorts;
  log?: EventLog | null;
  now?: () => number;
}

export const DJ_TAG = "dj:";
const TAG_BLEND = "dj:transition";
const TAG_ACCENT = "dj:accent";

export class DjLightingIntegration extends Emitter<{ change: void; event: DjEvent }> {
  readonly triggers: TriggerEngine;
  private cfg: IntegrationConfig;
  private now: () => number;
  private version = 0;
  private prevDecks: DjDeckSnapshot[] = [];
  private prevAuto: AutoDjSnapshot | null = null;
  private prevSection = new Map<number, SectionLabel>();
  private prevCrossSide: number | null = null;
  private trans: IntegrationTransition = idle();
  /** Lighting-only control of the running transition (never touches Auto DJ audio); reset by the next transition. */
  private lightCtl: { kind: "hold"; at: number } | { kind: "release" } | { kind: "finish" } | null = null;
  /** Progress where a held transition stopped (Auto DJ restarts its clock at 0 on resume). */
  private holdBase: number | null = null;
  private resumeBase = 0;
  private frames: [ShowFrame, ShowFrame] = [emptyFrame(), emptyFrame()];
  private rehearsal = false;
  private errors = 0;
  private lastError: string | null = null;
  private messages: string[] = [];
  private unsub: () => void;
  /** Integration-loaded track show (released on stop when stopBehaviour = release). */
  private loadedShow: string | null = null;

  constructor(private o: Opts) {
    super();
    this.now = o.now ?? (() => performance.now());
    this.cfg = sanitiseIntegration(o.host.getConfig().performance.integration);
    this.unsub = o.host.on("config", () => {
      this.cfg = sanitiseIntegration(o.host.getConfig().performance.integration);
      this.recompensate();
      this.changed();
    });
    this.triggers = new TriggerEngine({
      now: () => this.now(),
      config: () => this.cfg,
      msToBoundary: (d, b) => o.ports.msToBoundary?.(d, b) ?? null,
      msPerBeat: (d) => o.ports.msPerBeat?.(d) ?? null,
      setId: () => o.ports.setId?.() ?? null,
      lookaheadMs: () => this.comp.ms,
    });
    this.recompensate();
    o.shows.setIntegration({ contribute: (frame, now, preview) => this.contribute(frame, now, preview), target: () => "live", rehearsing: () => this.previewOnly });
  }

  // ───────────── latency compensation (L5E §46) ─────────────

  private comp: CompensationReport = { ms: 0, perUniverse: [], spreadMs: 0, warning: null };
  private recompensate(): void {
    this.comp = compensation(this.cfg.latency, this.o.host.getConfig().universes ?? []);
    // Track / set shows that follow a deck are evaluated ahead by the same amount (known-ahead content only).
    this.o.shows.setLookahead(this.comp.ms);
  }
  /** The advance applied to known-ahead lighting (largest offset among outputting universes). */
  compensation(): CompensationReport {
    return this.comp;
  }
  setLatency(patch: Partial<IntegrationConfig["latency"]>): void {
    this.update((c) => ({ latency: { ...c.latency, ...patch } }));
    this.recompensate();
  }

  // ───────────── calibration test sequence (L5E §46) ─────────────

  private test: { groupId: string | null; until: number; pulses: number; on: boolean; edges: number[] } | null = null;
  /**
   * A slow, bar-locked white pulse on a fixture group (on for the first beat of every bar of the master deck, off
   * for three — about 0.5 Hz at 120 BPM, far below flash limits), advanced by the latency compensation. Film or
   * sense it against the audio downbeat to measure the remaining offset. Never arms output: unarmed, it's visible
   * in the lighting visualiser / preview only. Requires a playing master deck with a beat grid.
   */
  startTestSequence(groupId: string | null, bars = 16): string {
    const mpb = this.o.ports.msPerBeat?.(null) ?? null;
    if (!mpb || this.o.ports.msToBoundary?.(null, 4) == null) return this.say("The test sequence needs a playing master deck with a beat grid");
    this.test = { groupId, until: this.now() + Math.max(1, Math.min(64, bars)) * 4 * mpb, pulses: 0, on: false, edges: [] };
    return this.say(`Latency test: ${bars} bars of bar-locked pulses (compensation ${Math.round(this.comp.ms)} ms) — output arming is unchanged`);
  }
  stopTestSequence(): void {
    if (!this.test) return;
    this.test = null;
    this.say("Latency test stopped");
  }
  testState(): { running: boolean; pulses: number; edges: readonly number[] } {
    return { running: !!this.test, pulses: this.test?.pulses ?? 0, edges: this.test?.edges ?? [] };
  }
  private contributeTest(frame: ShowFrame, now: number): boolean {
    const t = this.test;
    if (!t) return false;
    if (now >= t.until) {
      this.test = null;
      this.say(`Latency test finished — ${t.pulses} pulse(s)`);
      return false;
    }
    const mpb = this.o.ports.msPerBeat?.(null) ?? null;
    const left = this.o.ports.msToBoundary?.(null, 4) ?? null;
    if (!mpb || left === null) return false;
    const bar = 4 * mpb;
    // Position in the bar, advanced by the output compensation (the bar grid is known ahead).
    const into = (((bar - left + this.comp.ms) % bar) + bar) % bar;
    const on = into < mpb;
    if (on && !t.on) {
      t.pulses++;
      t.edges = [...t.edges.slice(-15), Math.round(now)];
    }
    t.on = on;
    if (!on) return false;
    const ids = this.targetIds(t.groupId);
    for (const id of ids) frame.looks.set(id, composeOver(frame.looks.get(id), { fx: [], tracks: ["dj:test"], dimmer: { v: 1, w: 1 }, colour: { v: "#ffffff", w: 1 } }));
    return ids.length > 0;
  }

  dispose(): void {
    this.unsub();
    this.o.shows.setIntegration(null);
  }

  // ───────────── configuration ─────────────

  config(): IntegrationConfig {
    return this.cfg;
  }
  getVersion(): number {
    return this.version + this.triggers.getVersion();
  }
  private changed(): void {
    this.version++;
    this.emit("change", undefined);
  }
  private say(m: string): string {
    this.messages = [m, ...this.messages].slice(0, 5);
    this.o.log?.info("lighting", m);
    this.changed();
    return m;
  }
  /** Post a status message (Launchpad / dashboard feedback). */
  note(m: string): string {
    return this.say(m);
  }
  /**
   * Load the playing / upcoming Auto DJ track's prepared lighting show into the show transport, STOPPED
   * (or into the isolated preview). Never starts a deck, a DJ set or Auto DJ, and never arms output.
   */
  loadTrackShow(which: "current" | "next", target: "live" | "preview" = "live"): string {
    const a = this.o.ports.autoDj();
    const ref = which === "next" ? a.next : a.current;
    if (!ref) return this.say(which === "next" ? "No upcoming track in Auto DJ" : "Auto DJ has no current track");
    const mode = this.cfg.autoDj.mode === "disabled" ? "hybrid" : this.cfg.autoDj.mode;
    const id = this.showFor(ref, mode);
    if (!id) return this.say("That track has no prepared lighting show");
    const why = this.o.shows.load(id, { target });
    return why ?? this.say(`Loaded "${this.o.shows.show(id)?.name ?? "show"}" (stopped${target === "preview" ? ", preview only" : ""}) — press play on the show to run it`);
  }
  recentMessages(): readonly string[] {
    return this.messages;
  }

  update(patch: Partial<IntegrationConfig> | ((c: IntegrationConfig) => Partial<IntegrationConfig>)): void {
    const p = typeof patch === "function" ? patch(this.cfg) : patch;
    const next = sanitiseIntegration({ ...this.cfg, ...p });
    const wasOn = this.cfg.enabled;
    this.cfg = next;
    this.o.host.patchPerformance({ integration: next });
    if (wasOn && !next.enabled) this.releaseEverything("DJ lighting integration switched off");
    if (!next.triggersEnabled) this.triggers.releaseAll(this.now(), "triggers switched off");
    this.changed();
  }
  setAutoDj(patch: Partial<IntegrationConfig["autoDj"]>): void {
    this.update((c) => ({ autoDj: { ...c.autoDj, ...patch } }));
  }
  setDecks(patch: Partial<IntegrationConfig["decks"]>): void {
    this.update((c) => ({ decks: { ...c.decks, ...patch } }));
  }
  setBlend(patch: Partial<IntegrationConfig["blend"]>): void {
    this.update((c) => ({ blend: { ...c.blend, ...patch } }));
  }

  presets(): LightingTransitionPreset[] {
    return [...BUILT_IN_TRANSITION_PRESETS, ...this.cfg.customPresets];
  }
  preset(id: string | null | undefined): LightingTransitionPreset {
    return this.presets().find((p) => p.id === id) ?? BUILT_IN_TRANSITION_PRESETS[0];
  }

  // ───────────── triggers (configuration) ─────────────

  saveTrigger(t: Partial<LightingTrigger> & { id?: string }): string | null {
    const list = [...this.cfg.triggers];
    const i = t.id ? list.findIndex((x) => x.id === t.id) : -1;
    const merged = { ...(i >= 0 ? list[i] : {}), ...t, id: t.id ?? `trg-${this.now().toString(36)}-${list.length}` };
    if (i >= 0) list[i] = merged as LightingTrigger;
    else list.push(merged as LightingTrigger);
    this.update({ triggers: list });
    return null;
  }
  deleteTrigger(id: string): void {
    this.triggers.releaseAll(this.now(), "trigger deleted");
    this.update((c) => ({ triggers: c.triggers.filter((t) => t.id !== id) }));
  }

  // ───────────── rehearsal (L5D) ─────────────

  /** Rehearsal: integration lighting is heard in the lighting PREVIEW only (live output untouched). */
  setRehearsal(on: boolean): void {
    this.rehearsal = on;
    this.changed();
  }
  isRehearsal(): boolean {
    return this.rehearsal;
  }

  // ───────────── DJ inputs ─────────────

  /** An accepted bus command (CommandBus "dispatched"). Momentary DJ events are confirmed against deck state. */
  onCommand(cmd: { action: string; value: number; source: string }): void {
    this.guard(() => {
      // Events are always observed (combined recording); triggers only act when enabled (see fire()).
      if (cmd.source === "lighting") return;
      const m = /^deck(\d)\.(.+)$/.exec(cmd.action);
      const decks = this.o.ports.decks();
      if (m) {
        const deck = Number(m[1]) - 1;
        const d = decks[deck];
        const before = this.prevDecks[deck];
        if (!d?.ready) return; // the action could not have done anything: no lighting
        const rest = m[2];
        const hc = /^hotcue\.(\d+)$/.exec(rest);
        if (hc && cmd.value > 0) {
          const k = Number(hc[1]) - 1;
          // Only a JUMP to an existing cue (setting a new cue is not a performance trigger).
          if (before?.hotcues[k] !== null && before?.hotcues[k] !== undefined && d.hotcues[k] !== null) this.fire({ event: "hotcue", deck, ref: d.ref, cue: k });
          return;
        }
        if (/^beatjump\.(back|forward)(\.\d+(\.\d+)?)?$/.test(rest) && cmd.value > 0) return void this.fire({ event: "beatjump", deck, ref: d.ref });
        const fx = /^fx\.([a-zA-Z]+)(\.toggle)?$/.exec(rest);
        if (fx && fx[1] !== "off") {
          const on = fx[2] ? null : cmd.value > 0;
          if (on === null) return void this.fire({ event: "fx.on", deck, ref: d.ref, detail: fx[1] });
          return void this.fire({ event: on ? "fx.on" : "fx.off", deck, ref: d.ref, detail: fx[1] });
        }
        if (rest === "fx.off" && cmd.value > 0) return void this.fire({ event: "fx.off", deck, ref: d.ref });
        return;
      }
      if (/^sampler(\d|\.pad\d+)\.play$/.test(cmd.action) && cmd.value > 0) this.fire({ event: "sampler", deck: null, ref: null, detail: cmd.action });
    });
  }

  /** A shared-scheduler action changed status. Only COMPLETED stem actions count (rejected / cancelled never do). */
  onScheduled(a: { type: string; status: string; decks: readonly number[] }): void {
    this.guard(() => {
      if (a.status !== "completed" || !a.type.startsWith("stem.")) return;
      if (a.type === "stem.swap") for (const deck of a.decks) this.fire({ event: "stem.swap", deck, ref: this.o.ports.decks()[deck]?.ref ?? null });
    });
  }

  private fire(e: DjEvent): void {
    this.emit("event", e);
    if (this.cfg.enabled && this.cfg.triggersEnabled) this.triggers.handle(e);
  }

  // ───────────── state diff (runs in the lighting tick) ─────────────

  private diff(): void {
    const decks = this.o.ports.decks();
    const prev = this.prevDecks;
    if (prev.length) {
      decks.forEach((d, i) => {
        const p = prev[i];
        if (!p) return;
        if (d.ready && d.ref && (d.ref !== p.ref || !p.ready)) this.fire({ event: "track.loaded", deck: i, ref: d.ref });
        if (d.ready && d.playing && !p.playing) this.fire({ event: "track.started", deck: i, ref: d.ref });
        if (p.playing && !d.playing) this.fire({ event: "track.stopped", deck: i, ref: p.ref });
        if (d.ready && d.loop && !p.loop && d.roll === null) this.fire({ event: "loop.on", deck: i, ref: d.ref });
        if (p.loop && !d.loop && p.roll === null) this.fire({ event: "loop.off", deck: i, ref: d.ref });
        if (d.ready && d.roll !== null && p.roll === null) this.fire({ event: "roll.on", deck: i, ref: d.ref, detail: `${d.roll} beat(s)` });
        if (p.roll !== null && d.roll === null) this.fire({ event: "roll.off", deck: i, ref: d.ref });
        if (d.slipping && !p.slipping) this.fire({ event: "slip.on", deck: i, ref: d.ref });
        if (p.slipping && !d.slipping) this.fire({ event: "slip.off", deck: i, ref: d.ref });
        d.stemsMuted.forEach((m, s) => {
          if (m && !p.stemsMuted[s]) this.fire({ event: "stem.mute", deck: i, ref: d.ref, stem: s });
          if (!m && p.stemsMuted[s]) this.fire({ event: "stem.restore", deck: i, ref: d.ref, stem: s });
        });
        const sec = d.playing ? (this.o.ports.section?.(i) ?? null) : null;
        if (sec && sec.label !== "unknown" && this.prevSection.get(i) !== sec.label) {
          if (this.prevSection.has(i)) this.fire({ event: "section", deck: i, ref: d.ref, section: sec.label, confidence: sec.confidence });
          this.prevSection.set(i, sec.label);
        } else if (!d.playing) this.prevSection.delete(i);
      });
      const side = this.o.ports.crossfader() < 0.5 ? 0 : 1;
      const x = this.o.ports.crossfader();
      // Crossed the centre with a clear margin (no chatter around 0.5).
      if (this.prevCrossSide !== null && side !== this.prevCrossSide && Math.abs(x - 0.5) > 0.1) {
        this.fire({ event: "crossfader", deck: null, ref: null, detail: side ? "to B" : "to A" });
        this.prevCrossSide = side;
      } else if (this.prevCrossSide === null) this.prevCrossSide = side;
    }
    this.prevDecks = decks.map((d) => ({ ...d, hotcues: [...d.hotcues], stemsMuted: [...d.stemsMuted] }));
  }

  // ───────────── Auto DJ transition lifecycle (§20) ─────────────

  transition(): IntegrationTransition {
    return this.trans;
  }
  /** Auto DJ as the integration sees it (read-only; dashboard and Launchpad status). */
  autoDjState(): AutoDjSnapshot {
    return this.o.ports.autoDj();
  }
  /** The musical section playing on a deck (analysed / confirmed), or null. */
  sectionOf(deck: number): { label: SectionLabel; confidence: number } | null {
    return this.o.ports.section?.(deck) ?? null;
  }
  /** Deck states as the integration sees them (read-only). */
  deckStates(): DjDeckSnapshot[] {
    return this.o.ports.decks();
  }

  private lifecycle(now: number): void {
    const a = this.o.ports.autoDj();
    const p = this.prevAuto;
    this.prevAuto = a;
    const mode = this.cfg.autoDj.mode;
    const set = (state: LifecycleState, message: string, patch: Partial<IntegrationTransition> = {}) => {
      if (this.trans.state !== state || patch.progress === undefined) this.changed();
      this.trans = { ...this.trans, ...patch, state, message };
    };
    if (a.status === "OFF") {
      if (p && p.status !== "OFF") {
        if (this.trans.state === "progressing" || this.trans.state === "held" || this.trans.state === "started" || this.trans.state === "resumed") set("cancelled", "Auto DJ stopped during the transition — only this transition's lighting was released");
        this.onAutoDjStopped();
      }
      if (this.trans.state !== "cancelled" && this.trans.state !== "completed" && this.trans.state !== "idle") set("idle", "");
      return;
    }
    const t = a.transition;
    if (t && a.status === "TRANSITIONING") {
      const starting = !p?.transition || p.transition.incoming !== t.incoming || ["idle", "armed", "queued", "completed", "cancelled", "failed", "takeover"].includes(this.trans.state);
      if (starting) {
        // A saved Transition Lab transition's own lighting first; else (Set Show / Hybrid) the set's generated one.
        const decks0 = this.o.ports.decks();
        let lighting = t.preparedId ? (this.o.ports.transitionLighting?.(t.preparedId) ?? null) : null;
        if (!lighting?.enabled && (mode === "setShow" || mode === "hybrid")) lighting = this.setTransition(decks0[t.outDeck]?.ref ?? null, t.incoming);
        // Both tracks in one Blend Steering Group with lighting: the group's transition behaviour.
        if (!lighting?.enabled) lighting = this.o.ports.blendGroupLighting?.(decks0[t.outDeck]?.ref ?? null, t.incoming) ?? null;
        const decks = this.o.ports.decks();
        this.holdBase = null;
        this.resumeBase = 0;
        this.lightCtl = null;
        this.trans = { seconds: t.seconds ?? null, state: "started", outDeck: t.outDeck, inDeck: t.inDeck, outRef: decks[t.outDeck]?.ref ?? null, inRef: t.incoming, progress: 0, presetId: lighting?.enabled ? lighting.presetId : this.cfg.autoDj.presetId, lighting: lighting?.enabled ? lighting : null, startedAt: now, message: `Transition started (${AUTO_DJ_LIGHTING_MODE_LABELS[mode]})` };
        this.changed();
        this.fire({ event: "autodj.started", deck: t.inDeck, ref: t.incoming });
      }
      const wasHeld = p?.status === "PAUSED";
      if (wasHeld && this.holdBase !== null) {
        // Auto DJ restarts its progress at 0 over the remaining time on resume: map it onto what was left.
        this.resumeBase = this.holdBase;
        this.holdBase = null;
        set("resumed", "Transition resumed", { progress: this.resumeBase });
        return;
      }
      const progress = this.resumeBase + (1 - this.resumeBase) * t.progress;
      // "started" / "resumed" until Auto DJ's own clock actually advances.
      this.trans = { ...this.trans, progress, state: (this.trans.state === "started" || this.trans.state === "resumed") && t.progress > 0 ? "progressing" : this.trans.state };
      return;
    }
    if (a.status === "PAUSED" && t && (this.trans.state === "progressing" || this.trans.state === "started" || this.trans.state === "resumed")) {
      this.holdBase = this.trans.progress;
      const takeover = /changed|manual|check playback/i.test(a.message);
      set(takeover ? "takeover" : "held", takeover ? "Manual takeover — transition lighting released, the current look holds" : "Transition held (Auto DJ paused)");
      return;
    }
    if (p?.status === "TRANSITIONING" && a.status === "ACTIVE") {
      // Completed: Auto DJ moved to the incoming deck.
      if (a.deck === this.trans.inDeck) {
        set("completed", "Transition completed", { progress: 1 });
        this.fire({ event: "autodj.completed", deck: a.deck, ref: a.current });
        this.afterTransition(a.deck);
      } else set("failed", "The transition did not complete — lighting released to the playing track");
      return;
    }
    if (a.status === "ACTIVE" && !t) {
      const next = a.nextSeconds;
      const state: LifecycleState = next === null ? "armed" : next <= 30 ? "queued" : "armed";
      if (this.trans.state !== state && !["completed", "cancelled", "failed", "takeover"].includes(this.trans.state)) set(state, state === "queued" ? `Next transition in ${Math.round(next ?? 0)} s` : "Auto DJ lighting armed for the next transition");
      else if (["completed", "cancelled", "failed", "takeover"].includes(this.trans.state) && this.now() - (this.trans.startedAt ?? 0) > 4000) set(state, "");
    }
  }

  /** After a completed transition: the incoming track's own lighting takes over (mode-dependent). */
  private afterTransition(deck: number): void {
    const mode = this.cfg.autoDj.mode;
    if (!this.cfg.enabled || mode === "disabled") return;
    const ref = this.o.ports.decks()[deck]?.ref ?? null;
    const showId = ref ? this.showFor(ref) : null;
    if (showId && (mode === "trackShows" || mode === "hybrid" || mode === "setShow")) {
      this.o.shows.followDeckShow(showId, deck);
      this.loadedShow = showId;
    }
    if (this.trans.lighting?.endBehaviour === "release" || this.preset(this.trans.presetId).endBehaviour === "release") this.o.lx.releaseAutomation(800);
  }

  private onAutoDjStopped(): void {
    if (!this.cfg.enabled || this.cfg.autoDj.mode === "disabled") return;
    if (this.cfg.autoDj.stopBehaviour === "release") {
      if (this.loadedShow && this.o.shows.transport.showId === this.loadedShow) this.o.shows.stop();
      this.loadedShow = null;
      this.say("Auto DJ stopped — its lighting was released (audio unaffected)");
    } else this.say("Auto DJ stopped — the current lighting holds (audio unaffected)");
  }

  private releaseEverything(reason: string): void {
    this.triggers.clear();
    this.trans = idle();
    this.say(reason);
  }

  /** The prepared show for a track under the current mode (set show first in Set Show / Hybrid). */
  showFor(ref: string, mode = this.cfg.autoDj.mode): string | null {
    if (mode === "setShow" || mode === "hybrid") {
      const s = this.activeSet()?.shows[ref] ?? this.o.ports.setShowFor?.(ref) ?? null;
      if (s && this.o.shows.show(s)) return s;
      // Not in the set arrangement: the track's own prepared show (still prepared lighting), else the fallback.
    }
    if (mode === "trackShows" || mode === "hybrid" || mode === "setShow") return this.o.shows.preferredFor(ref)?.id ?? null;
    return null;
  }

  // ───────────── set lighting (L5C) ─────────────

  /** The generated lighting of the set being played (via Auto DJ's playlist), or null. */
  activeSet(): SetLightingRecord | null {
    const id = this.o.ports.setId?.() ?? null;
    return id ? (this.cfg.sets[id] ?? null) : null;
  }
  setLighting(setId: string): SetLightingRecord | null {
    return this.cfg.sets[setId] ?? null;
  }
  private setTransition(outRef: string | null, inRef: string | null): TransitionLighting | null {
    if (!outRef || !inRef) return null;
    const x = this.activeSet()?.transitions[transitionKey(outRef, inRef)];
    return x?.enabled ? x : null;
  }

  /**
   * Save a generated set lighting plan: its shows go into Show Studio (one undo step; editable; nothing plays)
   * and the set → shows / transitions mapping is stored. An existing set lighting is NEVER replaced silently:
   * pass replace = true (its earlier shows stay in the Show Studio library).
   */
  saveSetLighting(setId: string, setName: string, plan: SetLightingPlan, settings: SetLightingSettings, o: { replace?: boolean } = {}): string | null {
    if (this.cfg.sets[setId] && !o.replace) return "This set already has saved lighting — choose Replace to save the new version (the old shows are kept in Show Studio)";
    const shows = plan.tracks.flatMap((t) => (t.show ? [t.show] : []));
    const err = this.o.shows.addShows(shows, `Set lighting for "${setName}"`);
    if (err) return err;
    const rec: SetLightingRecord = {
      setId,
      setName,
      generatedAt: Date.now(),
      settings,
      shows: Object.fromEntries(plan.tracks.flatMap((t) => (t.show ? [[t.ref, t.show.id]] : []))),
      transitions: Object.fromEntries(plan.transitions.map((x) => [x.key, x.lighting])),
      summary: plan.summary,
    };
    this.update((c) => ({ sets: { ...c.sets, [setId]: rec } }));
    this.say(`Set lighting saved for "${setName}" (${shows.length} show(s)). Nothing is armed; Auto DJ uses it in Set Show / Hybrid mode.`);
    return null;
  }

  /** Forget a set's lighting mapping (its shows stay in Show Studio). */
  removeSetLighting(setId: string): void {
    this.update((c) => {
      const sets = { ...c.sets };
      delete sets[setId];
      return { sets };
    });
  }

  // ───────────── readiness (§14) ─────────────

  readiness(ref: string | null): TrackReadiness {
    const empty = { show: null, style: null, palette: null, sectionLooks: 0, mappingPreset: null, movement: null, energyAdjust: 0 };
    const mode = this.cfg.autoDj.mode;
    if (!ref) return { ref, state: "none", resources: empty, problems: [], plan: "No track" };
    const meta = this.o.ports.trackLighting(ref);
    const show = this.o.shows.preferredFor(ref);
    const setShow = this.activeSet()?.shows[ref] ?? this.o.ports.setShowFor?.(ref) ?? null;
    const resources = {
      show: setShow ?? show?.id ?? null,
      style: meta?.style ?? null,
      palette: meta?.palette ?? null,
      sectionLooks: Object.keys(meta?.sectionLooks ?? {}).length,
      mappingPreset: meta?.mappingPreset ?? null,
      movement: meta?.movement ?? null,
      energyAdjust: meta?.energyAdjust ?? 0,
    };
    const problems: string[] = [];
    if (!this.cfg.enabled || mode === "disabled") return { ref, state: "disabled", resources, problems, plan: "DJ lighting integration is off — lighting runs as configured elsewhere" };
    const sid = resources.show;
    if (sid) {
      const s = this.o.shows.show(sid);
      if (!s) problems.push("The preferred show no longer exists");
      else {
        for (const m of this.o.shows.missingResources(s.id)) problems.push(`Missing ${m.kind} "${m.name ?? m.id}"`);
        for (const tr of s.tracks) {
          const c = this.o.shows.trackCompatibility(s.id, tr.id);
          // Partial support is normal (a dimmer in a colour group); only "none of its fixtures can" is a problem.
          const bad = c.filter((x) => x.status === "none");
          if (bad.length) problems.push(`${tr.name}: ${bad.map((x) => x.cap).join(", ")} not supported by its fixtures`);
        }
      }
    }
    if (resources.style && !this.o.shows.styleExists(resources.style)) problems.push(`Style "${resources.style}" is missing`);
    const wantsShow = mode === "trackShows" || mode === "setShow";
    const fallback = this.cfg.autoDj.fallback;
    const fb = fallback === "director" ? "the Lighting Director" : fallback === "hold" ? "keeping the current look" : "no automatic lighting";
    let state: TrackReadiness["state"];
    let plan: string;
    if (problems.some((p) => /missing|no longer/.test(p))) {
      state = "missing";
      plan = `Falls back to ${fb}`;
    } else if (problems.length) {
      state = "unsupported";
      plan = "Plays what this rig supports; unsupported parameters are skipped";
    } else if (wantsShow && !sid) {
      state = meta && (resources.style || resources.palette) ? "partial" : "none";
      plan = `No prepared show — falls back to ${fb}`;
    } else if (!sid && !meta) {
      state = mode === "intelligent" ? "ready" : "none";
      plan = mode === "intelligent" ? "The Lighting Director decides" : `No prepared lighting — ${fb}`;
    } else if (sid && meta) {
      state = "ready";
      plan = mode === "trackPreferences" || mode === "intelligent" ? "Director with this track's preferences" : "Prepared show follows the deck";
    } else {
      state = sid ? (wantsShow || mode === "hybrid" ? "ready" : "partial") : mode === "trackPreferences" || mode === "intelligent" ? "ready" : "partial";
      plan = sid ? "Prepared show follows the deck" : "Director with this track's preferences";
    }
    return { ref, state, resources, problems, plan };
  }

  // ───────────── frame contribution (the ONE output path) ─────────────

  private guard(fn: () => void): void {
    try {
      fn();
    } catch (err) {
      // A lighting failure must never interrupt DJ audio: log, count, carry on.
      this.errors++;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.o.log?.warn("lighting", `DJ lighting integration: ${this.lastError}`);
    }
  }
  health(): { errors: number; lastError: string | null } {
    return { errors: this.errors, lastError: this.lastError };
  }

  /** True while a Transition Lab preview's lighting is being rehearsed (heard in the lighting preview only). */
  private labRehearsing = false;

  /** Is a Transition Lab lighting preview running (lighting preview only, never the live output)? */
  labPreviewActive(): boolean {
    return this.labRehearsing;
  }

  private contribute(live: ShowFrame, now: number, preview: ShowFrame): boolean {
    let any = false;
    // Rehearsal: everything goes to the preview-only frame (never mixed into a live look; no Director changes).
    let frame = this.rehearsal ? preview : live;
    this.guard(() => {
      this.diff();
      this.labRehearsing = false;
      if (!this.cfg.enabled) {
        if (this.trans.state !== "idle") this.trans = idle();
        // The calibration test runs with or without the integration switched on.
        any = this.contributeTest(frame, now) || any;
        return;
      }
      this.lifecycle(now);
      const lab = this.transitionActive() ? null : (this.o.ports.labPreview?.() ?? null);
      if (lab?.lighting?.enabled) {
        // Lab preview: the Lab's own transition clock drives the lighting, rehearsed in the lighting preview.
        const decks = this.o.ports.decks();
        this.labRehearsing = true;
        frame = preview;
        const t: IntegrationTransition = { ...idle(), state: "progressing", outDeck: lab.outDeck, inDeck: lab.inDeck, outRef: decks[lab.outDeck]?.ref ?? null, inRef: decks[lab.inDeck]?.ref ?? null, progress: Math.max(0, Math.min(1, lab.progress)), presetId: lab.lighting.presetId, lighting: lab.lighting };
        any = this.contributeTransition(frame, t, this.cfg.autoDj.mode === "disabled" ? "hybrid" : this.cfg.autoDj.mode, "autodj") || any;
      } else if (this.transitionActive()) {
        const c = this.lightCtl;
        // Lighting-only hold / finish: the lighting follows a fixed progress (Auto DJ audio carries on regardless).
        // Known-ahead: Auto DJ's transition length is known, so its lighting may run ahead by the output latency.
        if (!c) any = this.contributeTransition(frame, { ...this.trans, progress: advanceProgress(this.trans.progress, this.trans.seconds, this.comp.ms) }) || any;
        else if (c.kind !== "release") any = this.contributeTransition(frame, { ...this.trans, progress: c.kind === "hold" ? c.at : 1 }, this.cfg.autoDj.mode, "autodj") || any;
      }
      else if (this.cfg.decks.focus !== "master") any = this.contributeDecks(frame) || any;
      any = this.contributeTest(frame, now) || any;
      // A Blend Steering Group may hold DJ-triggered accents back during its transitions.
      if (!(this.transitionActive() && this.trans.lighting?.suppressTriggers)) any = this.contributeAccents(frame, now) || any;
      // The preview frame's Director / reactive side changes are dropped (rehearsals never touch the live Director).
      preview.side.length = 0;
    });
    this.previewOnly = frame !== live;
    return any;
  }
  private previewOnly = false;
  /** Is the current contribution heard in the lighting preview only (rehearsal / Lab preview)? */
  rehearsing(): boolean {
    return this.previewOnly;
  }

  /**
   * Lighting-only control of the running Auto DJ transition (Launchpad Transition + Lighting, dashboard).
   * hold = freeze the lighting blend where it is · resume = follow the audio again · release = drop the
   * transition's lighting (the playing show / Director carry on) · finish = jump the lighting to its end look.
   * None of these pause, cancel or finish the AUDIO transition.
   */
  lightingControl(kind: "hold" | "resume" | "release" | "finish"): string {
    if (!this.cfg.enabled) return this.say("DJ lighting integration is off");
    if (!this.transitionActive()) return this.say("No Auto DJ transition is running — nothing to control");
    if (kind === "resume") this.lightCtl = null;
    else if (kind === "hold") this.lightCtl = { kind, at: this.trans.progress };
    else this.lightCtl = { kind };
    const what = { hold: "held at its current blend", resume: "following the transition again", release: "released (the playing lighting continues)", finish: "finished (end look)" }[kind];
    return this.say(`Transition lighting ${what} — the audio transition is unaffected`);
  }
  /** The lighting-only control in force for the running transition, if any. */
  lightingControlState(): "hold" | "release" | "finish" | null {
    return this.transitionActive() ? (this.lightCtl?.kind ?? null) : null;
  }

  private transitionActive(): boolean {
    const s = this.trans.state;
    return this.cfg.autoDj.mode !== "disabled" && (s === "started" || s === "progressing" || s === "resumed" || s === "held");
  }

  private allowed(): Set<string> | null {
    if (!this.cfg.groups.length) return null;
    const ids = new Set<string>();
    for (const g of this.cfg.groups) for (const f of g === ALL_GROUP ? this.o.lx.fixtures() : this.o.lx.membersOf(g)) ids.add(f.id);
    return ids;
  }

  /** Auto DJ transition: blend outgoing ↔ incoming lighting with the preset / saved lanes. */
  private contributeTransition(frame: ShowFrame, t: IntegrationTransition = this.trans, mode = this.cfg.autoDj.mode, source = this.cfg.blend.source): boolean {
    const preset = this.preset(t.presetId);
    const raw = t.progress;
    // Blend weight: the configured source (default: what's actually audible), shaped by the preset's curve.
    let w: number;
    if (source === "autodj") w = raw;
    else {
      const decks = this.o.ports.decks();
      const ws = deckWeights(decks.map<DeckAudio>((d) => ({ playing: d.playing, outputGain: d.outputGain, assign: d.assign })), source, this.o.ports.crossfader(), { outDeck: t.outDeck, inDeck: t.inDeck, progress: raw });
      const a = ws[t.outDeck] ?? 0;
      const b = ws[t.inDeck] ?? 0;
      w = a + b > 0 ? b / (a + b) : raw;
    }
    w = applyCurve(preset.curve, w);
    const lanes = t.lighting?.lanes.filter((l) => l.enabled) ?? [];
    const lane = (param: string) => lanes.find((l) => l.param === param && !l.groupId);
    const sample = (param: string, fallback: number) => {
      const l = lane(param);
      const v = l ? sampleLane({ id: l.id, param: "dimmer", keyframes: l.keyframes, enabled: true, mappingId: null } as never, raw) : null;
      return typeof v === "number" ? v : fallback;
    };
    const colourBlend = lane("colourBlend");
    if (colourBlend) w = sample("colourBlend", w);
    const brightness = Math.max(0.35, sample("brightness", envelope(preset.brightness, raw)));
    const fx = sample("fxIntensity", envelope(preset.fx, raw));
    const movementIntensity = sample("movementIntensity", 1);
    const rx = sample("rxDepth", envelope(preset.rx, raw));
    const allowMovement = this.cfg.autoDj.allowMovement;
    const allowed = this.allowed();
    let any = false;

    if (mode === "trackShows" || mode === "hybrid" || mode === "setShow") {
      const outShow = t.outRef ? this.showFor(t.outRef, mode) : null;
      const inShow = t.inRef ? this.showFor(t.inRef, mode) : null;
      const A = outShow ? this.o.shows.evaluateDeckShow(outShow, t.outDeck, this.frames[0]) : null;
      const B = inShow ? this.o.shows.evaluateDeckShow(inShow, t.inDeck, this.frames[1]) : null;
      if (A || B) {
        const ids = new Set<string>([...(A?.looks.keys() ?? []), ...(B?.looks.keys() ?? [])]);
        const transportIsOut = this.o.shows.transport.showId === outShow && this.o.shows.transport.playing;
        for (const id of ids) {
          if (allowed && !allowed.has(id)) continue;
          const look = blendLook(A?.looks.get(id), B?.looks.get(id), { w, switchAt: preset.switchAt, colour: colourBlend ? "blend" : preset.colour, movement: t.lighting?.movement ?? preset.movement, allowMovement, brightness, fx }, TAG_BLEND);
          // The playing show IS the outgoing show: replace its look with the blend (not double-counted).
          if (transportIsOut) frame.looks.set(id, { ...look, tracks: [TAG_BLEND] });
          else frame.looks.set(id, composeOver(frame.looks.get(id), look));
          any = true;
        }
        // Discrete Director / reactive changes of the incoming show switch at the switch point.
        const side = (w >= preset.switchAt ? B : A)?.side ?? [];
        for (const s of side) frame.side.push({ ...s, trackId: `${TAG_BLEND}:${s.trackId}` });
      }
    }
    if (mode === "trackPreferences" || mode === "intelligent" || ((mode === "hybrid" || mode === "setShow") && !any)) {
      // Director-based: palettes blend continuously (track preferences); the style switches once, on the switch point.
      const outMeta = t.outRef ? this.o.ports.trackLighting(t.outRef) : null;
      const inMeta = t.inRef ? this.o.ports.trackLighting(t.inRef) : null;
      const style = w >= preset.switchAt ? inMeta?.style : outMeta?.style;
      const directorAllowed = mode !== "hybrid" || this.cfg.autoDj.allowIntelligent;
      if (style && directorAllowed && this.o.shows.styleExists(style)) {
        frame.side.push(sideClip(`${TAG_BLEND}:style`, { kind: "director", style, mode: null, energyBias: null }));
        any = true;
      }
      if (mode === "trackPreferences" || mode === "hybrid" || mode === "setShow") {
        const pa = outMeta?.palette ? this.o.lx.paletteColours(outMeta.palette) : null;
        const pb = inMeta?.palette ? this.o.lx.paletteColours(inMeta.palette) : null;
        if (pa?.length || pb?.length) {
          const fixtures = this.o.lx.fixtures().filter((f) => !f.excluded && f.canColour && (!allowed || allowed.has(f.id)));
          fixtures.forEach((f, i) => {
            const a: FixtureShowLook | undefined = pa?.length ? { colour: { v: pa[i % pa.length], w: 1 }, fx: [], tracks: [] } : undefined;
            const b: FixtureShowLook | undefined = pb?.length ? { colour: { v: pb[i % pb.length], w: 1 }, fx: [], tracks: [] } : undefined;
            const look = blendLook(a, b, { w, switchAt: preset.switchAt, colour: preset.colour, movement: "hold", allowMovement: false, brightness, fx: 1 }, TAG_BLEND);
            frame.looks.set(f.id, composeOver(frame.looks.get(f.id), look));
          });
          any = true;
        }
      }
    }
    // Brightness envelope on everything the integration may touch (never brighter, never below 35 %).
    if (brightness < 1) {
      for (const f of this.o.lx.fixtures()) {
        if (f.excluded || (allowed && !allowed.has(f.id))) continue;
        const cur = frame.looks.get(f.id);
        frame.looks.set(f.id, cur ? { ...cur, scale: Math.min(cur.scale ?? 1, brightness) } : { fx: [], tracks: [TAG_BLEND], scale: brightness });
      }
      any = true;
    }
    // Per-group intensity lanes drawn in the Transition Lab (the performer's own design: may go down to 0).
    for (const l of lanes) {
      if ((l.param !== "groupIntensity" && l.param !== "brightness") || !l.groupId) continue;
      const v = sampleLane({ id: l.id, param: "dimmer", keyframes: l.keyframes, enabled: true, mappingId: null } as never, raw);
      if (typeof v !== "number") continue;
      const k = l.param === "brightness" ? Math.max(0.35, v) : Math.max(0, v);
      for (const f of this.o.lx.membersOf(l.groupId)) {
        if (f.excluded || (allowed && !allowed.has(f.id))) continue;
        const cur = frame.looks.get(f.id);
        frame.looks.set(f.id, cur ? { ...cur, scale: Math.min(cur.scale ?? 1, k) } : { fx: [], tracks: [TAG_BLEND], scale: k });
        any = true;
      }
    }
    // Reactive mapping depth envelope (only mappings already enabled; never switches one on).
    if (rx < 0.999 && (mode !== "hybrid" || this.cfg.autoDj.allowReactive)) {
      frame.side.push({ trackId: `${TAG_BLEND}:rx`, clip: null, values: this.o.shows.enabledMappingIds().map((id) => ({ param: "rx.depth", v: rx, mappingId: id })) } as SideEffect);
      any = true;
    }
    // Discrete lanes from a saved transition (scene / style / effect selection): switch, never interpolate.
    for (const l of lanes) {
      // Before its first keyframe a discrete lane does nothing (it switches AT the key, not before).
      if (!DISCRETE_LANES.has(l.param) || !l.keyframes.length || raw < l.keyframes[0].t) continue;
      const v = sampleLane({ id: l.id, param: "gobo", keyframes: l.keyframes, enabled: true, mappingId: null } as never, raw);
      if (typeof v !== "string") continue;
      if (l.param === "directorStyle" && this.o.shows.styleExists(v)) frame.side.push(sideClip(`${TAG_BLEND}:lane:${l.id}`, { kind: "director", style: v, mode: null, energyBias: null }));
      if (l.param === "scene") any = this.sceneLook(frame, v, l.groupId, 1, TAG_BLEND) || any;
      if ((l.param === "fxSelect" || l.param === "movement") && isEffectType(v)) {
        const def = effectDef(v); const movement = def?.family === "movement";
        if (movement && !allowMovement) continue;
        const targets = l.groupId ? this.o.lx.membersOf(l.groupId) : this.o.lx.fixtures();
        const usable = targets.filter((f) => !f.excluded && (!allowed || allowed.has(f.id)) && (!movement || !this.o.lx.moveReason(f)));
        usable.forEach((f, i) => {
          const intensity = Math.max(0, Math.min(1, movement ? movementIntensity : fx));
          const settings = effectSettings(v, { intensity, movement: { ...effectSettings(v).movement, ampPan: effectSettings(v).movement.ampPan * intensity, ampTilt: effectSettings(v).movement.ampTilt * intensity } });
          const cur = frame.looks.get(f.id) ?? { fx: [], tracks: [] };
          frame.looks.set(f.id, { ...cur, fx: [...cur.fx, { type: v, settings, i, n: usable.length, cycles: raw, elapsed: raw, w: intensity }], tracks: [...cur.tracks, `${TAG_BLEND}:lane:${l.id}`] });
          any = true;
        });
      }
    }
    return any;
  }

  /** Non-Auto-DJ multi-deck lighting: pair / combined / per-deck groups, from what is genuinely audible. */
  private contributeDecks(frame: ShowFrame): boolean {
    const decks = this.o.ports.decks();
    const raw = deckWeights(decks.map<DeckAudio>((d) => ({ playing: d.playing, outputGain: d.outputGain, assign: d.assign })), this.cfg.blend.source === "autodj" ? "audible" : this.cfg.blend.source, this.o.ports.crossfader(), null);
    const focus = this.cfg.decks.focus;
    let any = false;
    if (focus === "groups") {
      decks.forEach((d, i) => {
        const groups = this.cfg.decks.deckGroups[i] ?? [];
        if (!groups.length || !d.ref || raw[i] <= 0) return;
        const sid = this.o.shows.preferredFor(d.ref)?.id;
        const F = sid ? this.o.shows.evaluateDeckShow(sid, i, this.frames[i % 2]) : null;
        if (!F) return;
        const ids = new Set(groups.flatMap((g) => this.o.lx.membersOf(g).map((f) => f.id)));
        for (const [id, look] of F.looks) if (ids.has(id)) {
          frame.looks.set(id, composeOver(frame.looks.get(id), { ...look, tracks: [`dj:deck${i + 1}`] }));
          any = true;
        }
      });
      return any;
    }
    const weights = focusWeights(raw, focus, this.o.ports.masterDeck(), this.cfg.decks.pair);
    if (weights.size < 2) return false; // one deck: its show (if any) already plays through the transport
    const top = [...weights.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
    const master = this.o.ports.masterDeck();
    const [outE, inE] = top[0][0] === master || top[1][0] !== master ? [top[0], top[1]] : [top[1], top[0]];
    const shows = [outE, inE].map(([deck]) => (decks[deck]?.ref ? (this.o.shows.preferredFor(decks[deck].ref!)?.id ?? null) : null));
    const A = shows[0] ? this.o.shows.evaluateDeckShow(shows[0], outE[0], this.frames[0]) : null;
    const B = shows[1] ? this.o.shows.evaluateDeckShow(shows[1], inE[0], this.frames[1]) : null;
    if (!A && !B) return false;
    const w = applyCurve(this.cfg.blend.curve, inE[1] / (outE[1] + inE[1]));
    const allowed = this.allowed();
    const transportIsOut = this.o.shows.transport.playing && this.o.shows.transport.showId === shows[0];
    for (const id of new Set([...(A?.looks.keys() ?? []), ...(B?.looks.keys() ?? [])])) {
      if (allowed && !allowed.has(id)) continue;
      const look = blendLook(A?.looks.get(id), B?.looks.get(id), { w, switchAt: 0.5, colour: "blend", movement: "handover", allowMovement: this.cfg.autoDj.allowMovement, brightness: 1, fx: 1 }, "dj:decks");
      frame.looks.set(id, transportIsOut ? look : composeOver(frame.looks.get(id), look));
      any = true;
    }
    return any;
  }

  /** DJ-triggered accents (highest automatic precedence; manual overrides still win downstream). */
  private contributeAccents(frame: ShowFrame, now: number): boolean {
    const lv = this.triggers.levels(now);
    if (!lv.length) return false;
    let any = false;
    // Lowest priority first, so the higher composes over it.
    lv.sort((a, b) => a.accent.trigger.priority - b.accent.trigger.priority || a.accent.startAt - b.accent.startAt);
    for (const { accent, k } of lv) {
      const t = accent.trigger;
      const ids = this.targetIds(t.groupId);
      const tag = `${TAG_ACCENT}:${t.id}`;
      switch (t.action) {
        case "look": {
          const colours = t.value ? (this.o.lx.paletteColours(t.value) ?? (/^#[0-9a-f]{6}$/i.test(t.value) ? [t.value] : null)) : null;
          ids.forEach((id, i) => {
            const look: FixtureShowLook = { fx: [], tracks: [tag], dimmer: { v: t.intensity, w: 1 } };
            if (colours?.length) look.colour = { v: colours[i % colours.length], w: 1 };
            frame.looks.set(id, composeOver(frame.looks.get(id), scaleLook(look, k)));
          });
          any = ids.length > 0 || any;
          break;
        }
        case "dim":
          for (const id of ids) frame.looks.set(id, composeOver(frame.looks.get(id), scaleLook({ fx: [], tracks: [tag], dimmer: { v: t.intensity, w: 1 } }, k)));
          any = ids.length > 0 || any;
          break;
        case "scene":
          if (t.value) any = this.sceneLook(frame, t.value, t.groupId, k, tag) || any;
          break;
        case "fxIntensity":
          for (const id of ids) {
            const cur = frame.looks.get(id);
            if (!cur?.fx.length) continue;
            frame.looks.set(id, { ...cur, fx: cur.fx.map((f) => ({ ...f, w: f.w * (1 + (t.intensity - 1) * k) })) });
            any = true;
          }
          break;
        case "directorStyle":
          if (t.value && this.o.shows.styleExists(t.value) && k >= 0.5) {
            frame.side.push(sideClip(tag, { kind: "director", style: t.value, mode: null, energyBias: null }));
            any = true;
          }
          break;
        case "reactiveDepth":
          if (t.value) {
            frame.side.push({ trackId: tag, clip: null, values: [{ param: "rx.depth", v: 1 + (t.intensity - 1) * k, mappingId: t.value }] } as SideEffect);
            any = true;
          }
          break;
        case "release":
          break;
      }
    }
    return any;
  }

  private targetIds(groupId: string | null): string[] {
    const allowed = this.allowed();
    const list = !groupId || groupId === ALL_GROUP ? this.o.lx.fixtures() : this.o.lx.membersOf(groupId);
    return list.filter((f) => !f.excluded && (!allowed || allowed.has(f.id))).map((f) => f.id);
  }

  /** A scene's stored looks as a weighted contribution (documented options only; applyLook re-checks). */
  private sceneLook(frame: ShowFrame, sceneId: string, groupId: string | null, k: number, tag: string): boolean {
    const scene = this.o.lx.scenes().find((s) => s.id === sceneId);
    if (!scene) return false;
    const ids = new Set(this.targetIds(groupId));
    let any = false;
    for (const [id, l] of Object.entries(scene.looks ?? {})) {
      if (!ids.has(id) || !l) continue;
      const look: FixtureShowLook = { fx: [], tracks: [tag] };
      if (l.dimmer !== undefined) look.dimmer = { v: l.dimmer, w: 1 };
      if (l.colour) look.colour = { v: typeof l.colour === "string" ? l.colour : rgbHex(l.colour), w: 1 };
      if (l.options) look.options = Object.fromEntries(Object.entries(l.options).map(([p, v]) => [p, { v: String(v), w: 1 }]));
      frame.looks.set(id, composeOver(frame.looks.get(id), scaleLook(look, k)));
      any = true;
    }
    return any;
  }
}

function idle(): IntegrationTransition {
  return { state: "idle", outDeck: 0, inDeck: 1, outRef: null, inRef: null, progress: 0, presetId: DEFAULT_INTEGRATION.autoDj.presetId, lighting: null, startedAt: null, message: "" };
}
function emptyFrame(): ShowFrame {
  return { looks: new Map(), side: [], active: new Map() };
}
function sideClip(trackId: string, data: { kind: "director"; style: string | null; mode: null; energyBias: null }): SideEffect {
  return { trackId, clip: newClip("director", 0, 1, { id: trackId, data: data as never }), values: [] } as SideEffect;
}
const rgbHex = (c: { r: number; g: number; b: number }) => "#" + [c.r, c.g, c.b].map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, "0")).join("");
