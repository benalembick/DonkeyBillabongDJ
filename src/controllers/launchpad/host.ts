/**
 * The application's PerformanceHost: connects the Launchpad performance layer to the existing command
 * bus, DJ engine, Sampler (Production Studio) and four-deck workspace. Read-only views plus dispatch —
 * no second implementation of any deck or sampler behaviour.
 */
import type { CommandBus } from "../../core/commands";
import type { EngineState } from "../../core/engine/DJEngine";
import type { ProductionState } from "../../production/types";
import type { BeatClock, DeckView, FxUnitView, PerformanceHost, SamplerSlotView } from "./types";
import type { MixerRegistry } from "../../core/mixer/registry";
import type { MeterBank } from "../../core/mixer/meters";
import type { LightingPerformance } from "../../lighting/performance/LightingPerformance";
import type { IntelligentLighting } from "../../lighting/intelligence/IntelligentLighting";
import type { ShowStudio } from "../../lighting/show/ShowStudio";
import type { DjLightingIntegration } from "../../lighting/integration/DjLightingIntegration";
import type { AutoDjControl } from "./integrationActions";
import { PerformanceClock } from "../../core/engine/timing";
import { gridReliable } from "../../preparation/beatGrid";
import type { StemPerformance } from "../../stems/StemPerformance";
import { samplerSlotLabel } from "./samplerActions";
import type { LaserPerformance } from "../../laser/performance";
import type { VisualControl } from "./visualActions";
import type { UnifiedPadControl } from "./unifiedActions";
import type { PkPadControl } from "./keysActions";

export interface HostDeps {
  bus: CommandBus;
  engine: {
    readonly deckCount: number;
    getState(): EngineState;
    getFeedback(key: string): number;
    getBpm(deck: number): number | null;
    getPosition(deck: number): number;
    performanceBlocked(deck: number): string | null;
    releaseStemHolds(owner?: string): void;
    on(event: "state", listener: (s: EngineState) => void): () => void;
  };
  production: { getState(): ProductionState; subscribe(listener: (s: ProductionState) => void): () => void };
  workspace: { get(): { deckMode: 2 | 4 }; on(event: "change", listener: (p: { deckMode: 2 | 4 }) => void): () => void };
  /** Seconds between the engine playhead and what is heard (audio output latency), so beat lighting follows the sound. */
  outputLatency?: () => number;
  now?: () => number;
  /** Live stem performance service (scheduler included); absent in tests that don't need it. */
  stems?: StemPerformance;
  /** Shared mixer channel registry and pad-meter ballistics (Phase 2C). */
  mixer?: MixerRegistry;
  meters?: MeterBank;
  /** Why an FX unit is owned by automation (Auto DJ's Echo Out), or null. */
  fxOwner?: (unit: number) => string | null;
  /** Lighting performance controls (Phase L1). */
  lighting?: LightingPerformance;
  intel?: IntelligentLighting;
  show?: ShowStudio;
  /** Phase L5: DJ ↔ lighting integration and the Auto DJ transport. */
  dj?: DjLightingIntegration;
  autoDj?: AutoDjControl & { on(event: "change", listener: () => void): () => void };
  /** Live laser performance (LS6). */
  laser?: LaserPerformance;
  /** VDJ visuals (WP4). */
  visuals?: VisualControl;
  /** Unified Show Control. */
  unified?: UnifiedPadControl;
  /** Performance Keys. */
  keys?: PkPadControl;
}

export function createPerformanceHost({ bus, engine, production, workspace, outputLatency, now, stems, mixer, meters, fxOwner, lighting, intel, show, dj, autoDj, laser, visuals, unified, keys }: HostDeps): PerformanceHost {
  // The shared master clock (no Launchpad-specific clock): master deck playhead + beat grid.
  const clock = new PerformanceClock(engine, now, outputLatency);
  let slotsKey: [unknown, unknown] | null = null;
  let slots: SamplerSlotView[] = [];
  return {
    dispatch: (action, value) => bus.dispatch({ action, value, source: "midi" }),
    hasAction: (action) => bus.has(action),
    get deckCount() {
      return engine.deckCount;
    },
    deck(index): DeckView | null {
      const d = engine.getState().decks[index];
      if (!d) return null;
      return {
        status: d.status,
        playing: d.playing,
        sync: d.sync,
        cueLamp: engine.getFeedback(`deck${index + 1}.cue`) > 0.5,
        hotcues: d.hotcues,
        loop: d.loop ? { beats: d.loop.beats, active: d.loop.active } : null,
        slip: d.slip,
        slipping: d.slipping,
        roll: d.roll,
        pitchShift: d.pitchShift,
        hasBpm: !!(d.beatGrid?.bpm || d.track?.bpm),
        gridReliable: gridReliable(d.beatGrid),
        blocked: engine.performanceBlocked(index),
        stemMuted: d.stems.muted,
        stemSoloed: d.stems.soloed,
        stemHeld: d.stems.held,
        stemGain: d.stems.volume,
      };
    },
    deckInWorkspace: (index) => index < 2 || workspace.get().deckMode === 4,
    feedback: (key) => engine.getFeedback(key),
    samplerSlots(): SamplerSlotView[] {
      const st = production.getState();
      const pads = st.project.sampler.pads;
      // Rebuilt only when the pads or the playing set change (the LED engine asks every frame).
      if (slotsKey && slotsKey[0] === pads && slotsKey[1] === st.padsPlaying) return slots;
      const playing = new Set(st.padsPlaying);
      const anySolo = pads.some((p) => p.sample && p.params.solo);
      slots = pads.map((p, i) => ({
        label: samplerSlotLabel(i + 1),
        loaded: !!p.sample,
        name: p.sample?.name ?? null,
        mode: p.sample?.playbackMode ?? null,
        playing: playing.has(i),
        queued: false,
        silenced: !!p.sample && (p.params.muted || (anySolo && !p.params.solo)),
      }));
      slotsKey = [pads, st.padsPlaying];
      return slots;
    },
    beatClock(): BeatClock | null {
      const snap = clock.snapshot();
      const t = snap.timing;
      return t ? { bpm: t.bpm, phase: t.phase, beatInBar: t.beatInBar, playing: t.playing, epoch: snap.epoch } : null;
    },
    stems: stems ?? null,
    mixer: mixer ?? null,
    meters: meters ?? null,
    lighting: lighting ?? null,
    intel: intel ?? null,
    show: show ?? null,
    dj: dj ?? null,
    autoDj: autoDj ?? null,
    laser: laser ?? null,
    visuals: visuals ?? null,
    unified: unified ?? null,
    keys: keys ?? null,
    fx(unit): FxUnitView | null {
      const f = engine.getState().fx[unit];
      if (!f) return null;
      return { slots: f.slots, mix: f.mix, beats: f.beats, decks: f.decks, target: f.target, owner: fxOwner?.(unit) ?? null };
    },
    releaseOwner(owner) {
      // A controller that disappears takes its queued actions and momentary stem holds with it.
      stems?.scheduler.cancelOwner(owner);
      engine.releaseStemHolds(owner);
      // Phase L2: momentary lighting effects held by that controller stop (never restoring old values).
      lighting?.releaseOwner(owner);
      // Phase L3: momentary reactive mappings held by that controller stop.
      intel?.releaseOwner(owner);
      // Phase L4: queued pattern / clip launches and held show actions from that controller.
      show?.releaseOwner(owner);
      // LS6: laser triggers held by that controller end (physical output switch is never touched).
      laser?.releaseHolds();
      // WP4: a held VDJ clip (Hold mode) is released when its controller disappears.
      visuals?.releaseHolds?.();
    },
    subscribe(listener) {
      const offs = [engine.on("state", () => listener()), production.subscribe(() => listener()), workspace.on("change", () => listener())];
      if (stems) offs.push(stems.on("change", () => listener()));
      if (mixer) offs.push(mixer.on("change", () => listener()));
      if (lighting) offs.push(lighting.on("change", () => listener()));
      if (intel) offs.push(intel.on("change", () => listener()));
      if (show) offs.push(show.on("change", () => listener()));
      if (dj) offs.push(dj.on("change", () => listener()));
      if (autoDj) offs.push(autoDj.on("change", () => listener()));
      if (laser) offs.push(laser.on("change", () => listener()));
      if (visuals) offs.push(visuals.on("change", () => listener()));
      if (unified) offs.push(unified.on("change", () => listener()));
      if (keys) offs.push(keys.on("change", () => listener()));
      return () => offs.forEach((off) => off());
    },
  };
}
