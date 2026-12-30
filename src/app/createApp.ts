/**
 * Composition root: the only place where layers are wired together.
 *
 *   UI ─┐                         ┌─ AudioEngine (Web Audio worklets)
 *   Keyboard ─┼→ CommandBus → DJEngine ─┼─ LibraryStore (browser port)
 *   Controllers┘      ↑                 └─ AnalysisService (worker)
 *        └──── LED feedback ←── engine state
 */
import { EventVisuals } from "../vdj/layers/eventVisuals";
import { createUnifiedPadControl } from "../controllers/launchpad/unifiedAdapter";
import { createVisualControl } from "../controllers/launchpad/visualAdapter";
import { LibraryFiles } from "../library/LibraryFiles";
import { AnalysisService } from "../analysis/AnalysisService";
import { LaserOutputPolicy } from "../laser/policy";
import { WebAudioEngine } from "../audio/WebAudioEngine";
import { CommandBus } from "../core/commands";
import { DJEngine, DEFAULT_ENGINE_SETTINGS, cueSourceFor, type EngineSettings } from "../core/engine/DJEngine";
import { DEFAULT_AUDIO_CONFIG, type AudioConfig } from "../core/engine/types";
import { EventLog } from "../core/log";
import { ControllerManager } from "../controllers/ControllerManager";
import { buildDdjSbMapping } from "../controllers/profiles/pioneer-ddj-sb";
import { applyKeymapOverrides, DEFAULT_KEYMAP, KeyboardShortcuts, type KeyBinding, type KeymapOverrides } from "../input/keyboard";
import { DeckLayers, DEFAULT_LAYER_SETTINGS, registerLayerActions, type LayerSettings } from "../controllers/layers";
import { DEFAULT_TAKEOVER, SoftTakeover, type TakeoverSettings } from "../controllers/softTakeover";
import { LaunchpadPerformance } from "../controllers/launchpad/LaunchpadPerformance";
import { LaunchpadMk2Driver } from "../controllers/launchpad/Mk2Driver";
import { createPerformanceHost } from "../controllers/launchpad/host";
import { MixerRegistry } from "../core/mixer/registry";
import { djMixerProvider, keysProvider, looperProvider, registerMixerBusActions, samplerProvider, vocalProvider } from "../core/mixer/channels";
import { MeterBank } from "../core/mixer/meters";
import { ActionScheduler } from "../core/engine/scheduler";
import { StemPerformance, localKV } from "../stems/StemPerformance";
import { WorkspaceStore } from "../workspace/WorkspaceStore";
import { LibraryStore } from "../library/LibraryStore";
import { createPlatform, type AudioFileRef, type Platform } from "../platform";
import { PROVIDER_CAPABILITIES } from "../providers/MusicProvider";
import { StreamingStore } from "../providers/StreamingStore";
import type { TrackInfo } from "../core/engine/types";
import { applyTags, type TagPatch } from "../library/tags";
import { MatchingService } from "./matching";
import { AudiusClient } from "../providers/audius/AudiusClient";
import { AudiusSource } from "../providers/audius/AudiusSource";
import { AudiusStore, BrowserRouter } from "../providers/audius/AudiusStore";
import { audiusIdFromRef } from "../providers/audius/audiusTracks";
import { StemService } from "../stems/StemService";
import { RemoteHost } from "../remote/RemoteHost";
import { LocalAdapter } from "../distributed/service";
import { createDesktopExecutor } from "../distributed/live/host";
import { RemoteMidiHost } from "../distributed/midi/host";
import { ImportService } from "../distributed/library/importer";
import type { OrganiseSources } from "../remote/organise";
import type { DesktopOps } from "../distributed/live/ops";
import { TrackIdIndex } from "../remote/trackIds";
import { HostRouter } from "../distributed/host";
import { HostRelay } from "../distributed/rendererHost";
import { LightingService } from "../lighting/LightingService";
import { resetAllLighting } from "../lighting/resetAll";
import { LightingPerformance } from "../lighting/performance/LightingPerformance";
import { IntelligentLighting } from "../lighting/intelligence/IntelligentLighting";
import { ShowStudio } from "../lighting/show/ShowStudio";
import { DjLightingIntegration } from "../lighting/integration/DjLightingIntegration";
import { CombinedRecorder } from "../lighting/integration/CombinedRecorder";
import { MasterRecorder } from "../recording/MasterRecorder";
import { VirtualStage } from "../lighting/stage/VirtualStage";
import { walk as walkLayers, findLayer as findLayerIn } from "../vdj/layers/types";
import { EFFECTS as EFFECT_LIST } from "../lighting/performance/effects";
import { programFeed } from "../unified/programFeed";
import { mappingMusicSource, type MappingMusic } from "../mapping/musicSource";
import { UnifiedControl } from "../unified/UnifiedControl";
import { PixelStudio } from "../lighting/pixel/PixelStudio";
import { LightingAcademy } from "../lighting/training/LightingAcademy";
import { groupTransitionLighting } from "../lighting/integration/config";
import { deckTiming as gridTiming } from "../core/engine/timing";
import { sanitiseTrackLighting } from "../lighting/intelligence/config";
import type { TrackLightingMeta } from "../lighting/intelligence/types";
import { readSpectrum } from "../lighting/audioInputs";
import { SharedAnalysis } from "../audio/analysis/SharedAnalysis";
import { VisualAudioAdapter, type VisualAudioPorts } from "../vdj/audio/VisualAudioAdapter";
import { faderToGain } from "../core/engine/mixerMath";
import { TransitionService } from "../transitions/TransitionService";
import { TrainingService } from "../training/TrainingService";
import { PlaylistStore } from "../library/PlaylistStore";
import { CollectionStore } from "../library/CollectionStore";
import { buildContext } from "../library/query/context";
import { PackageService } from "../package/PackageService";
import { TrackIntelligenceStore } from "../library/TrackIntelligenceStore";
import { ResolvedTrackIntelligenceService } from "../library/ResolvedTrackIntelligence";
import { LegacyIntelligenceReviewService } from "../library/LegacyIntelligenceReview";
import { AssistantService } from "../library/assistant/service";
import { EventService } from "../library/events/EventStore";
import { EventPlanService } from "../library/events/EventPlanService";
import { PlanningIndexService } from "../library/events/PlanningIndexService";
import { EventOptimisationService } from "../library/events/EventOptimisationService";
import type { PlanningTrack } from "../library/events/planningIndexCore";
import { LiveService } from "../library/live/LiveService";
import { AUTO_DJ_DECKS, AutoDJ } from "../autodj/AutoDJ";
import { DEFAULT_AUTO_DJ } from "../autodj/transition";
import { PreparationStore } from "../preparation/PreparationStore";
import { BeatGridService } from "../preparation/BeatGridService";
import { GridAuditService } from "../preparation/GridAuditService";
import { CueSourceRouter, toDeckFields } from "../preparation/CueSourceRouter";
import type { EmbeddedCue } from "../library/embeddedCues";
import { LiveMashupService } from "../mashup/LiveMashupService";
import { PracticeService } from "../practice/PracticeService";
import { SpotifyLocalService, type FileCheck } from "../acquire/SpotifyLocalService";
import { AudiusAcquisition, informationalProviders, SpotDLAcquisition, type Downloader } from "../acquire/providers";
import { ProductionStudio } from "../production/ProductionStudio";
import { VocalStudio } from "../production/vocal/VocalStudio";
import { VocalPitch } from "../production/vocal/VocalPitch";
import { LiveLooper } from "../production/looper/LiveLooper";
import { TeachLoopService } from "../teachloop/TeachLoopService";
import { HeadphonePreview } from "../audio/HeadphonePreview";
import { browserSpotifySessionStore, RecordingSourceAdapter, SpotifyPlaybackAdapter, SpotifySessionCoordinator } from "../acquire/SpotifySessionCoordinator";
import { VdjStudio } from "../vdj/studio/VdjStudio";
import { LayerStudio } from "../vdj/layers/LayerStudio";
import type { OutputBridge } from "../vdj/output/outputController";
import type { PortLike } from "../vdj/engine/transport";
import { VDJ_SETTINGS_KEY } from "../vdj/settings/settings";
import { SetStore } from "../setstudio/SetStore";
import { LibraryIntelligence } from "../setstudio/LibraryIntelligence";
import { SetStudioService } from "../setstudio/SetStudioService";
import { regionsFromEnvelope, vocalEnvelopeFromStems } from "../transitions/vocals";
import { migrateTemplate } from "../tracer/arrangement/templates";
import type { ArrangementTemplate } from "../tracer/arrangement/types";
import { actionCatalog } from "../core/actions";
import { PerformanceKeys, PerformanceKeysDriver } from "../performance-keys";
import { PerformanceSound } from "../performance-keys/audio/PerformanceSound";
import { MusicalContextService, type DeckMusicInput } from "../performance-keys/music/context";
import { SmartPlay } from "../performance-keys/music/smartplay";
import { RhythmEngine } from "../performance-keys/rhythm/engine";
import { LivePresets, type LiveDeps } from "../performance-keys/livepresets";
import { PkRegistry, previewImport, applyImport, buildBundle, parseBundle, type PkBundle, type PackMeta, type ResRef, type ImportPreview, type ImportResult, type ImportOptions } from "../performance-keys/packs/bundle";
import { makeAdapters } from "../performance-keys/packs/adapters";
import { createPkPadControl } from "../controllers/launchpad/keysAdapter";
import { STYLES } from "../performance-keys/rhythm/patterns";
import { PackManager, indexedDbPackStore, memoryPackStore } from "../performance-keys/packs/manager";
import { SessionLibrary, mergeLive, type SessionState } from "../performance-keys/packs/sessions";
import { toCamelot } from "../performance-keys/music/theory";
import { PresetLibrary } from "../performance-keys/audio/library";
import { SamplerLibrary, indexedDbSampleStore } from "../performance-keys/sampler/library";
import { ZoneEngine } from "../performance-keys/fx/zones";
import { MacroEngine } from "../performance-keys/fx/macros";
import { PerformanceRecorder } from "../performance-keys/record/recorder";
import { ShowBridge } from "../performance-keys/show/bridge";
import { ALL_GLOBAL_SPECS } from "../vdj/presets/registry";
import { KeysAudioRecorder } from "../performance-keys/record/audioRecorder";
import { workletTapCapture } from "../performance-keys/record/tapCapture";
import { PUBLISH_KINDS, PublishedLibrary, loadPublished, openTakeInProduction, publishAudio, publishSynth, type OpenOptions, type OpenResult, type PublishKind } from "../performance-keys/record/production";
import { keyName } from "../performance-keys/music/theory";
import { captureToSample, mixStemRegion, resolveRegion, type CaptureRegion, type DeckFacts } from "../performance-keys/sampler/capture";
import type { StemPart } from "../production/stemTracks";
import { DocStore, LocalStorageDocs, withLocalFallback } from "../setstudio/DocStore";
import { DrumTranscriber } from "../production/drums/DrumTranscriber";
import { TrackTracer } from "../tracer/TrackTracer";
import { LaserStudio } from "../laser/LaserStudio";
import { migrateProfileState, type LaserProfileState } from "../laser/profile";
import { migrateCatalogue, type PatternCatalogueDoc } from "../laser/patterns";
import { migrateVerification, type LaserVerificationRecord } from "../laser/verification";
import { migratePreview, type SavedPreview } from "../laser/preview";
import { EffectLibrary } from "../laser/effects/EffectLibrary";
import { migrateEffect, type EffectDoc } from "../laser/effects/model";
import { ShowLibrary } from "../laser/show/ShowLibrary";
import { migrateShow, type ShowDoc } from "../laser/show/model";
import { LaserRehearsal } from "../laser/rehearsal";
import { LaserDeckSync } from "../laser/deckSync";
import { LaserPerformance } from "../laser/performance";
import { StagePreviewDriver } from "../laser/stagePreview";
import { drawState } from "../laser/effects/render";
import { CoachService } from "../tracer/coach/CoachService";
import { workerAnalyse } from "../tracer/analysis/runner";
import { migrateReference, type ReferenceDoc } from "../tracer/types";
import { migrateMapPreset, migrateTranscription, type DrumMapPreset, type DrumTranscription } from "../production/drums/types";
import { contentTrackId } from "../preparation/types";
import { isManualGrid } from "../preparation/beatGrid";
import { AutoCueService } from "../setstudio/AutoCueService";
import { TransitionLabService } from "../setstudio/TransitionLabService";
import { BlendGroupService, migrateGroup, migrateJourney, type BlendGroup, type GroupJourney } from "../setstudio/BlendGroups";
import { findPrepared, migratePreset, migrateTransition, type PreparedTransition, type TransitionPreset } from "../setstudio/transitionModel";
import { KaraokeService } from "../vdj/karaoke/KaraokeService";

declare const __APP_VERSION__: string;

export interface App {
  /** Performance Keys: MIDI keyboards, profiles, MIDI Learn, note ownership, Panic (WP1; no sound yet). */
  performanceKeys: PerformanceKeys;
  /** Performance Keys instruments, presets and performance mixer (WP2). */
  performanceSound: PerformanceSound;
  musicalContext: MusicalContextService;
  smartPlay: SmartPlay;
  rhythm: RhythmEngine;
  livePresets: LivePresets;
  samplerLibrary: SamplerLibrary;
  zones: ZoneEngine;
  recorder: PerformanceRecorder;
  /** Performance Keys audio recording: selected taps of the Keys graph written as WAV files (WP11). */
  keysAudio: KeysAudioRecorder;
  sessions: SessionLibrary;
  /** Installed Performance Packs (WP14). */
  packs: PackManager;
  pkBundles: { registry: PkRegistry; build(roots: ResRef[], name: string, pack?: PackMeta): PkBundle; parse(text: string): ReturnType<typeof parseBundle>; preview(b: PkBundle): ImportPreview; apply(b: PkBundle, o: ImportOptions): ImportResult };
  /** Resources published from Production Studio for the keys to load (WP11). */
  published: PublishedLibrary;
  /** Open a take (and its audio) as Production Studio content, with no MIDI file round trip. */
  openTakeInStudio(takeId: string, opts: OpenOptions): Promise<OpenResult>;
  /** The finished WAV of a Performance Keys audio recording (for the comping view). Null when it cannot be read. */
  readKeysRecording(recordingId: string): Promise<ArrayBuffer | null>;
  /** Publish Studio material to Performance Keys. */
  publishToKeys(what: { kind: PublishKind; clipId?: string; trackId?: string; name?: string }): Promise<{ ok: boolean; message: string }>;
  loadPublishedResource(id: string): { ok: boolean; message: string };
  show: ShowBridge;
  macros: MacroEngine;
  /** Which macro the modulation wheel (pk.mod) drives; null = none. */
  wheelMacro: { get(): string | null; set(id: string | null): void };
  /** Copies the last N beats (snapped to the beat grid) of a deck into the sample library. Never changes the deck. */
  /** Copy a region of a deck's source audio (or its stems) into the sampler. Never changes the deck. */
  captureSample(deck: number, beats: number, opts?: { region?: CaptureRegion; parts?: StemPart[] }): Promise<{ ok: true; id: string } | { ok: false; error: string }>;
  /** Stem availability for a deck's track: "complete" means a stem capture can be made now. */
  stemCaptureStatus(deck: number): "complete" | "partial" | "none" | "no-track";
  /** Shared on-demand audio analysis registry (VDJ Studio V1.1). */
  sharedAnalysis: SharedAnalysis;
  /** VDJ Studio audio input adapter; inert until start(). */
  vdjAudio: VisualAudioAdapter;
  mappingMusic: MappingMusic;
  /** VDJ Studio operator controller. Inert until the Live Visuals workspace is opened (no renderer, engine, frame loop or analysis lease before then). */
  vdjStudio: VdjStudio;
  /** Timed lyrics per track and the karaoke overlay shown with the visuals. */
  karaoke: KaraokeService;
  /** VML: layered composition controller + media/scene library. Inert until the Layer Composer is opened (init()). */
  layerStudio: LayerStudio;
  /** Event Set stage → scene/playlist mapping and stage stepping (WP7). */
  eventVisuals: EventVisuals;
  bus: CommandBus;
  log: EventLog;
  audio: WebAudioEngine;
  engine: DJEngine;
  controllers: ControllerManager;
  /** Novation Launchpad MK2: performance profiles, LED feedback, virtual Launchpad (docs/architecture/launchpad-performance-integration.md). */
  launchpad: LaunchpadPerformance;
  /** Quantised performance actions (beat/bar boundaries on the shared timing; audio-clock execution). */
  scheduler: ActionScheduler;
  /** Shared mixer channel registry (Phase 2C, core/mixer/registry.ts) and its pad-meter ballistics. */
  mixer: MixerRegistry;
  meters: MeterBank;
  /** Live stem performance: mute/solo/levels, stem swapping between paired decks, blend presets. */
  stemPerformance: StemPerformance;
  library: LibraryStore;
  /** Remote Access (phone companion): publishes state and executes validated remote commands. Null in browser mode. */
  remote: RemoteHost | null;
  /** Common application service (distributed desktop, WP1). Standalone and Master use the local adapter; a Desktop Remote will inject a RemoteAdapter instead. */
  service: LocalAdapter<DesktopOps>;
  playlists: PlaylistStore;
  /** Virtual folders and crates; memberships point at library refs and never alter files. */
  collections: CollectionStore;
  /** User-owned descriptive metadata, review state and tags; separate from analysis estimates. */
  trackIntelligence: TrackIntelligenceStore;
  /** Read-only provenance-aware view across canonical library metadata and legacy Set Studio values. */
  resolvedIntelligence: ResolvedTrackIntelligenceService;
  legacyIntelligence: LegacyIntelligenceReviewService;
  /** AI Library Assistant (Phase 4): suggestions, jobs, natural-language search. Local-only until the user opts in. */
  assistant: AssistantService;
  /** Event Sets (Phase 5): planning data only; never plays, queues for playback, or touches Auto DJ / lighting. */
  events: EventService;
  /** Phase 7B: immutable full-event planning documents only; never executes audio. */
  eventPlans: EventPlanService;
  /** Compact cancellable worker index for large-library planning. */
  planningIndex: PlanningIndexService;
  /** Phase 7C: reviewable event-wide optimisation proposals; never a playback coordinator. */
  eventOptimisation: EventOptimisationService;
  /** Live Performance Browser (Phase 6): advisory recommendations, session timing and played tracking. Read-only toward playback. */
  live: LiveService;
  autoDJ: AutoDJ;
  analysis: AnalysisService;
  preparation: PreparationStore;
  /** Beat grid edits (deck editor, waveform drag, Transition Guides): saved as set by hand, pushed to the decks. */
  beatGrid: BeatGridService;
  liveMashup: LiveMashupService;
  practice: PracticeService;
  /** STEM separation (desktop only; local ONNX model). */
  stems: StemService;
  /** DMX lighting: fixtures, desk, virtual console, sound-to-light, Art-Net / sACN / USB DMX output. */
  lighting: LightingService;
  /** Lighting performance controls (Phase L1): groups, colours, scenes, preview, ownership — Launchpad + catalogue. */
  lightingPerformance: LightingPerformance;
  /** Music-reactive lighting (Phase L3): shared analysis, reactive mappings, rule-based Lighting Director. */
  intelligentLighting: IntelligentLighting;
  /** Lighting Show Studio (Phase L4): shows, patterns, sequencer, live patterns — reads deck timing, never drives decks. */
  showStudio: ShowStudio;
  /** Lighting Phase L5: DJ ↔ lighting integration (Auto DJ lighting, cross-deck blends, DJ triggers). Off by default. */
  djLighting: DjLightingIntegration;
  /** Stops every lighting source (desk, shows, Director, reactive, DJ integration, sound-to-light, effects) and clears all layers. Never arms output or clears blackout. */
  resetLighting(): string;
  combinedRecorder: CombinedRecorder;
  mixRecorder: MasterRecorder;
  virtualStage: VirtualStage;
  /** Unified Show Control: links VDJ visuals and DMX lighting (colour sync, region maps, combined scenes, linked blackout). Never arms output. */
  unified: UnifiedControl;
  /** The shared, throttled Program picture (Virtual Stage screens); exposed for diagnostics. */
  programFeed: typeof programFeed;
  pixelStudio: PixelStudio;
  lightingAcademy: LightingAcademy;
  transitions: TransitionService;
  training: TrainingService;
  keyboard: KeyboardShortcuts;
  platform: Platform;
  streaming: StreamingStore;
  matching: MatchingService;
  /** Spotify → Local: Spotify playlists prepared as local playlists of real files. */
  spotifyLocal: SpotifyLocalService;
  /** Spotify selection/playback/session boundary; never exposes Spotify audio to the decks. */
  spotifySession: SpotifySessionCoordinator;
  audius: AudiusStore;
  /** Which list the controller's browse encoder / LOAD buttons act on. */
  browser: BrowserRouter;
  /** Core DAW project, transport, recording and rendering service. */
  production: ProductionStudio;
  /** Vocal Studio (recording, takes, monitoring) on top of Production Studio. */
  vocal: VocalStudio;
  /** Vocal Studio pitch correction (Phase 2). */
  pitch: VocalPitch;
  /** Live Looper (Production Studio → LOOPER). */
  looper: LiveLooper;
  /** Production Studio → Drum Transcriber: audio → editable MIDI drums (see docs/DRUM-TRANSCRIBER.md). */
  drums: DrumTranscriber;
  /** Production Studio → Track Tracer: reference-track mapping (docs/architecture/TRACK_TRACER_DISCOVERY.md). */
  tracer: TrackTracer;
  /** Laser Studio (Phases LS1A/LS1B): fixture profiles, verification, pattern library, virtual preview. Virtual-only — physical output is decided by lighting.laser (src/laser/policy.ts). */
  laserStudio: LaserStudio;
  /** Laser Studio LS2/LS3A: reusable effects, song shows and the isolated rehearsal clock. Virtual only. */
  laserEffects: EffectLibrary;
  laserShows: ShowLibrary;
  laserRehearsal: LaserRehearsal;
  /** LS4: follows a DJ deck as the show clock (read-only; never controls a deck). */
  laserDeckSync: LaserDeckSync;
  /** LS6: live laser performance (pad / screen triggers, record). Physical output is a separate on-screen switch. */
  laserPerformance: LaserPerformance;
  coach: CoachService;
  /** Learn → Teach Me: Live Looping — isolated lesson sandbox (its own ProductionStudio + LiveLooper, pad-only). */
  teachLoop: TeachLoopService;
  /** Library track preview in the headphones only (needs 4-channel routing); never touches the decks or master. */
  preview: HeadphonePreview;
  /** AI Set Studio: saved sets, set builder, recommendations and playlist/deck/Auto DJ integration. */
  setStudio: SetStudioService;
  /** Portable packages: export playlists / crates / sets … with their music, import them on another machine. */
  packages: PackageService;
  /** AI Set Studio: Analyse Library job (reuses AnalysisService) and per-track set intelligence. */
  libraryIntel: LibraryIntelligence;
  sets: SetStore;
  /** AI Set Studio Phase 2. */
  autoCue: AutoCueService;
  transitionLab: TransitionLabService;
  blendGroups: BlendGroupService;
  preparedTransitions: DocStore<PreparedTransition>;
  /** Set a local track's star rating (persisted). */
  setRating(ref: string, rating: number): Promise<void>;
  /**
   * Removes a duplicate from the library (never deletes the audio file). Anywhere it sat in a crate or playlist, the
   * kept track takes its place, so nothing disappears from your lists.
   */
  /** `moveFile`: also move the removed copy's audio file into the "ToDelete" folder. */
  removeDuplicateTrack(removeRef: string, keepRef: string, moveFile?: boolean): Promise<{ ok: boolean; error?: string; crates: number; playlists: number }>;
  /** Renames/retags/re-covers a local track, writing the change into the file itself (desktop only). */
  updateTrackMetadata(ref: string, patch: TagPatch): Promise<{ ok: boolean; error?: string; artworkUrl?: string | null }>;
  /** Add files to the library and optionally load the first one into a deck. */
  addFiles(refs: AudioFileRef[], loadIntoDeck?: number): Promise<number>;
  /** Home music folder, missing files and tidying. */
  files: LibraryFiles;
  saveAudioConfig(c: AudioConfig): void;
  saveEngineSettings(s: Partial<EngineSettings>): void;
  /** Overwrites a deck's loaded track's embedded hot cues with its currently suggested ones. Desktop + MP3/WAV only. */
  saveSuggestedCuesToEmbedded(deck: number): Promise<void>;
  /** Four-deck workspace: 2/4 DECK mode, C/D density, waveform lanes, mixer order, focused deck. */
  workspace: WorkspaceStore;
  /** Controller deck layers (left A/C, right B/D) and soft takeover settings (persisted). */
  saveControllerPrefs(p: { layers?: Partial<LayerSettings>; takeover?: Partial<TakeoverSettings> }): void;
  /** Performance prefs: background-work deferral and master clip protection (persisted). */
  performancePrefs(): PerformancePrefs;
  savePerformancePrefs(p: Partial<PerformancePrefs>): void;
  /** Change (or clear, with null) the keyboard shortcut of a rebindable action; persisted. */
  rebindShortcut(action: string, binding: Omit<KeyBinding, "action"> | null): void;
  /** Restore every rebindable shortcut to its default. */
  resetShortcuts(): void;
  /** Forces a fresh analysis and replaces a deck's auto-suggested hot cues with it, keeping any the user placed or edited. */
  regenerateSuggestedCues(deck: number): Promise<void>;
}

const AUDIO_KEY = "dbdj.audioConfig.v1";
const ENGINE_KEY = "dbdj.engineSettings.v1";
const CONTROLLER_PREFS_KEY = "dbdj.controllerLayers.v1";
const PERFORMANCE_KEY = "dbdj.performance.v1";
const KEYMAP_KEY = "dbdj.keymap.overrides.v1";

/** Number of decks the engine and audio graph run (2 DECK mode just shows fewer of them). */
export const DECK_COUNT = 4;

export interface PerformancePrefs {
  /** Background library analysis / STEMS pre-analysis waits while at least this many decks play (0 = never). */
  deferBackgroundAt: 0 | 1 | 2 | 3 | 4;
  /** Master clip protection (soft limit above -1 dBFS). */
  clipGuard: boolean;
}
const PK_STATE_KEY = "dbdj.performancekeys.v1";
const PK_SOUND_KEY = "dbdj.performancekeys.sound.v1";
const PK_SMART_KEY = "dbdj.performancekeys.smart.v1";
const PK_RHYTHM_KEY = "dbdj.performancekeys.rhythm.v1";
const PK_LIVE_KEY = "dbdj.performancekeys.liveset.v1";
const PK_ZONES_KEY = "dbdj.performancekeys.zones.v1";
const PK_MACROS_KEY = "dbdj.performancekeys.macros.v1";
const PK_WHEEL_KEY = "dbdj.performancekeys.wheelmacro.v1";
const PK_TAKES_KEY = "dbdj.performancekeys.takes.v1";
const PK_DRAFT_KEY = "dbdj.performancekeys.takedraft.v1";
const PK_SHOW_KEY = "dbdj.performancekeys.show.v1";
const PK_PUBLISHED_KEY = "dbdj.performancekeys.published.v1";
const PK_SAMPLER_KEY = "dbdj.performancekeys.sampler.v1";
const DEFAULT_PERFORMANCE: PerformancePrefs = { deferBackgroundAt: 1, clipGuard: true };

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* settings persistence is best-effort */
  }
}

export function createApp(): App {
  const log = new EventLog();
  const bus = new CommandBus();
  const platform = createPlatform();
  const library = new LibraryStore();
  const audiusClient = new AudiusClient();
  const audiusStore = new AudiusStore(audiusClient, log);
  const browser = new BrowserRouter(library);
  const audioConfig = load<AudioConfig>(AUDIO_KEY, DEFAULT_AUDIO_CONFIG);
  const audio = new WebAudioEngine(DECK_COUNT, audioConfig);
  const desktop = platform.kind === "desktop" ? window.dbdjDesktop : undefined;
  if (desktop?.platform === "darwin" && desktop.transcodeAudio) audio.setDecodeFallback((bytes) => desktop.transcodeAudio!(bytes));
  const storedSettings = load<Partial<EngineSettings>>(ENGINE_KEY, {});
  const engine = new DJEngine({
    bus,
    audio,
    log,
    browser,
    // Audius: stream the full track into memory (Range-resume on network drops); local: read the file.
    loadBytes: (t, { onProgress, signal }) =>
      t.source === "audius" ? audiusClient.downloadAudio(audiusIdFromRef(t.ref), onProgress, signal) : platform.readAudio(t.ref),
    onBrowserLoad: (deck, t) => void matching.loadToDeck(deck, t),
    deckCount: DECK_COUNT,
    canLoad: (t) => {
      const cap = PROVIDER_CAPABILITIES[t.source];
      return cap?.canLoadIntoDeck ? { ok: true } : { ok: false, reason: cap?.restriction ?? "source not permitted" };
    },
    settings: { ...storedSettings, jog: { ...DEFAULT_ENGINE_SETTINGS.jog, ...storedSettings.jog } },
  });
  // Crossfader assignments changed from a controller/key are persisted like any other engine setting.
  engine.on("event", (e) => { if (e.type === "settingsChanged") save(ENGINE_KEY, engine.getSettings()); });
  let perfPrefs: PerformancePrefs = { ...DEFAULT_PERFORMANCE, ...load<Partial<PerformancePrefs>>(PERFORMANCE_KEY, {}) };
  audio.setClipGuard(perfPrefs.clipGuard);
  /** Live playback first: background analysis waits while enough decks play. */
  const deferBackground = (): string | null => {
    const n = engine.getState().decks.filter((d) => d.playing).length;
    return perfPrefs.deferBackgroundAt && n >= perfPrefs.deferBackgroundAt ? `${n} decks playing` : null;
  };
  const preparation = new PreparationStore(platform.preparation, (err) => log.warn("analysis", `Preparation storage: ${String(err)}`));
  const beatGrid = new BeatGridService({ preparation, engine, log: (level, m) => log[level]("analysis", m) });
  engine.setPreparationPort(new CueSourceRouter(preparation, platform.embeddedCues, (deck) => cueSourceFor(engine.getSettings(), deck), (msg) => log.warn("cues", msg)));
  const analysis = new AnalysisService(engine, {
    preparation,
    audio,
    readAudio: (ref) => platform.readAudio(ref),
    onError: (err) => log.warn("analysis", err instanceof Error ? err.message : String(err)),
    onInfo: (message) => log.info("analysis", message),
    readTagKey: async (ref) => { const tags = (await platform.readTags([ref]))[0]; return tags?.ok ? tags.key ?? null : undefined; },
    probeDuration: async (ref) => ((await platform.readTags([ref]))[0]?.durationMs ?? 0) / 1000 || null,
    deferWhile: deferBackground,
  });
  // Older analyses get the whole-track beat-grid fit from their cached bands (no decoding), once, in the
  // background after startup has settled. Tracks loaded onto a deck before then are re-fitted on load.
  // The grid audit (read-only notes: hand grids that don't fit the audio, possible half/double-time) follows records as they
  // change, and sweeps the library once the re-fit has finished.
  const gridAudit = new GridAuditService(preparation, (m) => log.info("analysis", m));
  gridAudit.start(false);
  void preparation.ready.then(() => setTimeout(() => void analysis.refitLibrary().catch((err) => log.warn("analysis", `Beat grid re-fit: ${String(err)}`)).finally(() => gridAudit.enqueue(preparation.needingGridCheck())), 10_000)).catch(() => undefined);
  const playlists = new PlaylistStore(platform.playlists, (err) => log.warn("library", `Playlist storage: ${String(err)}`));
  void playlists.load();
  const collections = new CollectionStore(platform.collections, (err) => log.warn("library", `Collection storage: ${String(err)}`));
  void collections.load();
  const trackIntelligence = new TrackIntelligenceStore(platform.trackIntelligence, (err) => log.warn("library", `Track intelligence storage: ${String(err)}`));
  void trackIntelligence.load();
  const resolvedIntelligence = new ResolvedTrackIntelligenceService({ library, preparation, intelligence: trackIntelligence });
  const legacyIntelligence = new LegacyIntelligenceReviewService({ library, preparation, intelligence: trackIntelligence, resolved: resolvedIntelligence,
    persist: withLocalFallback(platform.setStudioDocs, new LocalStorageDocs("dbdj.legacyreview.docs.")), onError: (err) => log.warn("library", `Legacy review storage: ${String(err)}`) });
  void legacyIntelligence.load();
  const assistant = new AssistantService({ library, intel: trackIntelligence, collections, playlists, docs: withLocalFallback(platform.setStudioDocs, new LocalStorageDocs("dbdj.assistant.docs.")), bridge: platform.ai, isPlaying: () => engine.getState().decks.some((d) => d.playing), onError: (err) => log.warn("library", `AI assistant storage: ${String(err)}`) });
  void assistant.load();
  const events = new EventService(withLocalFallback(platform.setStudioDocs, new LocalStorageDocs("dbdj.events.docs.")),
    { tracks: () => library.getState().tracks, byRef: (r) => library.getByRef(r), intel: () => trackIntelligence.getState(), resolved: (ref) => resolvedIntelligence.resolve(ref), collections: () => collections.getState().collections, playlists: () => playlists.getState().playlists },
    { get: () => { try { return localStorage.getItem("dbdj.events.active.v1"); } catch { return null; } }, set: (v) => { try { localStorage.setItem("dbdj.events.active.v1", v); } catch { /* ignore */ } } },
    (err) => log.warn("library", `Event storage: ${String(err)}`));
  const eventsLoaded = events.load();
  const stems = new StemService(engine, audio, log, platform.kind === "desktop" ? (window.dbdjDesktop?.stems ?? null) : null);
  stems.setDeferral(deferBackground);
  const production = new ProductionStudio(audio, platform, stems);
  const preview = new HeadphonePreview(audio, (ref) => platform.readAudio(ref));
  const vocal = new VocalStudio(audio, production);
  const pitch = new VocalPitch(production);
  vocal.onTakeRecorded = (_track, takeId) => void pitch.analyseTake(takeId);
  const looper = new LiveLooper(audio, production, vocal);
  const teachLoop = new TeachLoopService(audio, platform, stems);
  // Sampler pads: press/release (gate pads play while held), load the Sampler editor's sample, eject.
  // Pads 1-16 address the current bank (A-D); a release goes to the pad that was pressed even if the bank changed.
  const padInBank = (s: number) => production.getState().project.sampler.bank * 16 + s - 1;
  const pressedPad = new Map<number, number>();
  for (let s = 1; s <= 16; s++) {
    const warn = (err: unknown) => log.warn("sampler", `Pad ${s}: ${err instanceof Error ? err.message : String(err)}`);
    bus.handle(`sampler${s}.play`, (v) => {
      const pad = v > 0 ? padInBank(s) : pressedPad.get(s) ?? padInBank(s);
      if (v > 0) pressedPad.set(s, pad); else pressedPad.delete(s);
      try { if (v > 0) production.padDown(pad); else production.padUp(pad); } catch (err) { warn(err); }
    });
    bus.handle(`sampler${s}.stop`, (v) => { if (v > 0) production.stopPad(padInBank(s)); });
    bus.handle(`sampler${s}.load`, (v) => { if (v > 0) production.assignSamplerToPad(padInBank(s)); });
    bus.handle(`sampler${s}.eject`, (v) => { if (v > 0) { production.stopPad(padInBank(s)); production.clearSamplerPad(padInBank(s)); } });
  }
  // Fixed slots 1-64 (A1-D16) regardless of the selected bank (Launchpad Sampler Performance profile).
  for (let n = 1; n <= 64; n++) {
    const warn = (err: unknown) => log.warn("sampler", `Slot ${n}: ${err instanceof Error ? err.message : String(err)}`);
    bus.handle(`sampler.pad${n}.play`, (v) => { try { if (v > 0) production.padDown(n - 1); else production.padUp(n - 1); } catch (err) { warn(err); } });
    bus.handle(`sampler.pad${n}.stop`, (v) => { if (v > 0) production.stopPad(n - 1); });
  }
  ["a", "b", "c", "d"].forEach((bank, i) => bus.handle(`sampler.bank.${bank}`, (v) => { if (v > 0) production.setSamplerBank(i); }));
  bus.handle("sampler.bank.next", (v) => { if (v > 0) production.setSamplerBank(production.getState().project.sampler.bank + 1); });
  bus.handle("sampler.bank.prev", (v) => { if (v > 0) production.setSamplerBank(production.getState().project.sampler.bank - 1); });
  bus.handle("sampler.stopall", (v) => { if (v > 0) production.stopAllPads(); });
  bus.handle("sampler.volume", (v) => production.setPadVolume(v * 1.5));
  const transitions = new TransitionService({ engine, bus, library, preparation, analysis, stems, log, readAudio: (ref) => platform.readAudio(ref), grid: beatGrid });
  const training = new TrainingService({ engine, bus, audio, library, preparation, analysis,
    // Coaching names the keyboard/mouse controls when no mapped controller is connected.
    keyboardOnly: () => !controllers.getControllers().some((c) => c.connected && c.mappingId),
    keyFor: (action, value) => keyboard.getKeymap().find((k) => k.action === action && !k.shift && !k.ctrl && !k.alt && Math.sign(k.value ?? 1) === Math.sign(value))?.code ?? null });
  // Owner decision 2026-12-20: laser emission is enabled and operator-managed (physical safety is handled outside the software).
  const lighting = new LightingService({ laserPolicy: new LaserOutputPolicy({ emissionSupported: true, operatorManaged: true }), bus, log, dj: engine, audio, sections: (deck) => analysis.get(deck)?.sections ?? null, bridge: platform.kind === "desktop" ? (window.dbdjDesktop?.lighting ?? null) : null });
  void lighting.start();
  const autoDJ = new AutoDJ({ engine, bus, audio, library, playlists, analysis, stemAvailable: (ref) => stems.index()[ref] === "complete",
    // AI Set Studio prepared transitions: the playing set's (found via the playlist made from it), else a set-independent one.
    preparedTransitions: { find: (outRef, inRef, playlistId) => {
      const set = playlistId ? sets.getState().sets.find((s) => s.playlistIds?.includes(playlistId)) : undefined;
      if (set?.preparedTransitions === false) return null;
      return findPrepared(preparedTransitions.all(), preparation.forRef(outRef)?.trackId ?? null, preparation.forRef(inRef)?.trackId ?? null, set?.id ?? null);
    }, get: (id) => preparedTransitions.get(id) },
    validatePreparedRef: (plan, ref) => events.eligibility(plan.eventId, ref, plan.stageId),
    validatePreparedContext: (plan) => events.executionContextIssues(plan.eventId, plan.stageId),
    settings: load("dbdj.autoDJ.v1", DEFAULT_AUTO_DJ), saveSettings: (s) => save("dbdj.autoDJ.v1", s),
    rememberedQueue: load("dbdj.autoDJ.queue.v1", { playlistId: null, current: null, upcoming: [], played: [] }), saveQueue: (q) => save("dbdj.autoDJ.queue.v1", q) });
  // Shared deck-load guard (S02-D4): Auto DJ / event facts for DJEngine.deckLoadVerdict.
  engine.setLoadGuardContext(() => { const a = autoDJ.getState(); const ex = a.execution; return { status: a.status, transitionDecks: a.status === "TRANSITIONING" ? [a.deck, 1 - a.deck] : [], eventDecks: ex ? [...AUTO_DJ_DECKS] : [], eventRunning: !!ex && (ex.status === "starting" || ex.status === "running" || ex.status === "paused") }; });
  // Ownership: while Auto DJ is mid-transition it owns decks A/B's timing, so time-moving performance
  // actions there (beat jump, beat roll, performance FX — from any controller or the screen) are refused
  // with a message instead of silently breaking the mix. Decks C/D, and everything outside a transition, stay free.
  engine.setPerformanceGuard((deck) => autoDJ.getState().status === "TRANSITIONING" && (AUTO_DJ_DECKS as readonly number[]).includes(deck) ? "Auto DJ is mid-transition on decks A and B — wait for it to finish, or stop Auto DJ" : null);
  // One scheduler for quantised performance actions: the audio engine is its audio clock, the same Auto DJ
  // ownership rule is re-checked when each queued action fires.
  const scheduler = new ActionScheduler({ engine, audioClock: audio, guard: (deck) => engine.performanceBlocked(deck) });
  const stemPerformance = new StemPerformance(engine, scheduler, { prepare: (deck) => stems.prepare(deck), log, settings: localKV("dbdj.stemPerformance.v1"), presets: localKV("dbdj.stemBlendPresets.v1") });
  stemPerformance.registerBusActions(bus);
  // Lighting performance (Phase L1): the same scheduler as stems (lighting actions run on a JS timer at the
  // boundary — they are never audio-scheduled), writing only the lighting engine's performance layer.
  const lightingPerformance = new LightingPerformance({ host: lighting, scheduler, log });
  // Phase L5A: lighting timing diagnostics observe the shared scheduler's lighting actions (passive).
  scheduler.on("action", (a) => lighting.timing.observe(a));
  lightingPerformance.registerBusActions(bus);
  // Music-reactive lighting (Phase L3): reads the existing analysis taps, stem envelopes, scheduler timing and
  // track analysis — no second audio engine, stem separation or clock. The microphone is opened only while asked for.
  const MIC_CLAIM = "intelligent-lighting";
  let micAskedAt = -Infinity;
  const trackLightingCache = new WeakMap<object, TrackLightingMeta | null>();
  const prepOf = (deck: number) => {
    const ref = engine.getState().decks[deck]?.track?.ref;
    return ref ? preparation.forRef(ref) : undefined;
  };
  // Shared, on-demand analysis (VDJ Studio V1.1): one consumer registry and one read per tap, so Lighting and VDJ never duplicate FFT reads.
  // Inert until a consumer exists. Reads only (AnalyserNode copies on this thread); nothing is added to the audio thread.
  const sharedAnalysis = new SharedAnalysis({
    read: (tap) => {
      const an = audio.getAnalysisTap(tap);
      return an ? readSpectrum(an) : null;
    },
    now: () => performance.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  });
  const gridKeyOf = (d: { beatGrid: { bpm: number; firstBeat: number; phraseAnchor?: number | null } | null }) => (d.beatGrid ? `${d.beatGrid.bpm}:${d.beatGrid.firstBeat}:${d.beatGrid.phraseAnchor ?? ""}` : null);
  const visualAudioPorts: VisualAudioPorts = {
    now: () => performance.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    masterTiming: () => scheduler.masterTiming(),
    deckTiming: (deck) => scheduler.deckTiming(deck),
    decks: () => engine.getState().decks.map((d) => ({ status: d.status, playing: d.playing, gridKey: gridKeyOf(d), trackRef: d.track?.ref ?? null })),
    masterDeck: () => engine.getState().masterDeck,
    trackEnergy: (deck) => analysis.get(deck)?.energy ?? null,
  };
  const vdjAudio = new VisualAudioAdapter(sharedAnalysis, visualAudioPorts);
  // Projection Mapping listens through the same shared analysis; a separate adapter so neither can stop the other.
  const mappingMusic = mappingMusicSource(new VisualAudioAdapter(sharedAnalysis, visualAudioPorts), () => {
    let t = scheduler.masterTiming();
    if (!t?.playing || !t.reliable) t = [0, 1, 2, 3].map((d) => scheduler.deckTiming(d)).find((x) => x?.playing && x.reliable) ?? null;
    if (!t) return null;
    const d = engine.getState().decks[t.deck]; const g = d?.beatGrid;
    return { deck: t.deck, beat: t.beat, bpm: t.bpm, phraseAnchorBeat: g?.phraseAnchor != null ? Math.round(((g.phraseAnchor - g.firstBeat) * g.bpm) / 60) : 0, title: d?.track?.title ?? "" };
  });
  const vdjStudio = new VdjStudio({
    audio: vdjAudio,
    audioHealth: () => {
      try {
        const p = audio.getPerformance();
        return { underrunEvents: p.playbackStats?.underrunEvents ?? null, underrunDurationMs: p.playbackStats?.underrunDurationMs ?? null, clockStalls: p.clockStalls, clockStallMs: p.clockStallMs, renderLoad: p.renderCapacity };
      } catch { return null; }
    },
    store: { get: () => { try { return localStorage.getItem(VDJ_SETTINGS_KEY); } catch { return null; } }, set: (v) => { try { localStorage.setItem(VDJ_SETTINGS_KEY, v); return true; } catch { return false; } } },
    createRenderer: async (canvas) => new (await import("../vdj/engine/ThreeRenderer")).ThreeRenderer(canvas),
    now: () => performance.now(),
    raf: (cb) => requestAnimationFrame(cb),
    caf: (h) => cancelAnimationFrame(h),
    log: (level, message) => log[level]("vdj", message),
    outputBridge: (platform.kind === "desktop" ? window.dbdjDesktop?.audience : undefined) as OutputBridge | undefined,
  });
  // S01: the main process hands the audience renderer's MessagePort to this page; accept it only for the session this page opened.
  if (platform.kind === "desktop" && vdjStudio.output) {
    window.addEventListener("message", (ev: MessageEvent) => {
      const d = ev.data as { kind?: string; session?: string } | null;
      if (ev.source !== window || !d || d.kind !== "dbdj-audience-port" || typeof d.session !== "string" || !ev.ports[0]) return;
      vdjStudio.output?.attachPort(ev.ports[0] as unknown as PortLike, d.session);
    });
  }
  const layerStudio = new LayerStudio(vdjStudio);
  const karaoke = new KaraokeService({
    decks: () => engine.getState().decks.map((d, i) => ({ ref: d.track?.ref ?? null, title: d.track?.title ?? "", playing: d.playing, position: d.status === "ready" ? engine.getPosition(i) : 0 })),
    master: () => engine.getState().masterDeck ?? 0,
    send: (frame) => vdjStudio.output?.sendLyrics(frame),
    persist: platform.setStudioDocs,
    settings: { get: () => { try { return localStorage.getItem("dbdj.karaoke.v1"); } catch { return null; } }, set: (v) => { try { localStorage.setItem("dbdj.karaoke.v1", v); } catch { /* optional */ } } },
  });
  // WP8: beat-unit animations follow the master deck's existing beat grid (read-only; never a second detector, never touches audio).
  layerStudio.beatSource = () => { let tm = scheduler.masterTiming(); if (!tm) { for (let d = 0; d < 4 && !tm; d++) { const t = scheduler.deckTiming(d); if (t?.playing && t.reliable) tm = t; } } /* no master chosen: the first playing deck with a trustworthy grid */ return tm && tm.playing && tm.reliable && tm.bpm > 0 ? { bpm: tm.bpm, beatMs: (tm.phase * 60000) / tm.bpm } : null; };
  const eventVisuals = new EventVisuals({ prepareScene: (id) => layerStudio.prepare(id), preparePlaylist: (id) => layerStudio.preparePlaylist(id), takePrepared: () => layerStudio.take(), sceneExists: (id) => layerStudio.hasScene(id), playlistExists: (id) => layerStudio.hasPlaylist(id), blackoutActive: () => vdjStudio.getState().blackout }, () => eventPlans.all().map((p) => ({ id: p.id, eventId: p.eventId, eventName: p.eventName, version: p.version, status: p.status, stages: p.stages.map((s) => ({ stageId: s.stageId, name: s.name, order: s.order })) })));
  const intelligentLighting = new IntelligentLighting({
    lx: lightingPerformance,
    host: lighting,
    log,
    ports: {
      decks: () =>
        engine.getState().decks.map((d, i) => ({
          status: d.status,
          playing: d.playing,
          position: d.status === "ready" ? engine.getPosition(i) : 0,
          duration: d.duration,
          outputGain: engine.channelRouting(i).outputGain,
          stemsEnabled: d.stems.enabled,
          stemGains: engine.stemGains(i),
          stemMuted: d.stems.muted,
          stemSoloed: d.stems.soloed,
          stemVolume: d.stems.volume,
          stemReadiness: engine.stemReadiness(i),
          stemsAtPlayhead: audio.stemsReadyAtPlayhead(i),
          phraseAnchor: d.beatGrid?.phraseAnchor ?? null,
          gridKey: d.beatGrid ? `${d.beatGrid.bpm}:${d.beatGrid.firstBeat}:${d.beatGrid.phraseAnchor ?? ""}` : null,
        })),
      masterGain: () => faderToGain(engine.getState().mixer.masterLevel),
      timing: () => scheduler.masterTiming(),
      spectrum: (tap) => {
        if (tap === "mic") {
          micAskedAt = performance.now();
          lighting.claimMic(MIC_CLAIM, true);
        }
        // Master and deck taps go through the shared analysis so a second consumer (VDJ Studio) shares the read.
        if (tap === "master" || typeof tap === "number") return sharedAnalysis.read("lighting", tap);
        const an = tap === "mic" ? lighting.mic.analyser : audio.getAnalysisTap(tap);
        return an ? readSpectrum(an) : null;
      },
      stemEnvelopes: (deck) => stems.envelopes(deck),
      analysedSections: (deck) => analysis.get(deck)?.sections ?? null,
      trackEnergy: (deck) => analysis.get(deck)?.energy ?? null,
      trackLighting: (deck) => {
        const r = prepOf(deck);
        if (!r) return null;
        if (!trackLightingCache.has(r)) trackLightingCache.set(r, sanitiseTrackLighting(r.lighting));
        return trackLightingCache.get(r) ?? null;
      },
      audioIssue: () => {
        const st = audio.getStatus();
        if (st.state === "closed") return "Audio output is closed";
        return st.error ?? null;
      },
      saveTrackLighting: (deck, patch) => {
        const r = prepOf(deck);
        if (!r) return "This track hasn't been prepared yet — analyse it first";
        const clean = sanitiseTrackLighting(patch);
        preparation.updateLightingData(r.trackId, clean ? { ...clean } : null);
        return null;
      },
      prepareStems: (deck) => stems.prepare(deck),
    },
  });
  intelligentLighting.registerBusActions(bus);
  // Lighting Show Studio (Phase L4): reads deck beat timing (playhead or slip shadow) — never starts, stops or seeks a deck.
  const showStudio = new ShowStudio({
    lx: lightingPerformance,
    host: lighting,
    scheduler,
    intel: intelligentLighting,
    log,
    ports: {
      deckTiming: (deck) => scheduler.deckTiming(deck),
      slipBeat: (deck) => {
        const d = engine.getState().decks[deck];
        const pos = d?.status === "ready" && d.slipping ? engine.getSlipPosition(deck) : null;
        return pos === null || !d ? null : (gridTiming(deck, d.beatGrid, pos, d.rate, d.playing)?.beat ?? null);
      },
      deckTrack: (deck) => {
        const t = engine.getState().decks[deck]?.track;
        return t ? { ref: t.ref ?? null, title: t.title ?? null } : null;
      },
      masterDeck: () => engine.getState().masterDeck,
      deckCount: () => engine.getState().decks.length,
      // Track sections (Phase L3 structure) in beats of the deck's grid — read-only, never written back.
      sections: (deck) => {
        const d = engine.getState().decks[deck];
        if (d?.status !== "ready" || !d.beatGrid) return [];
        const beatOf = (sec: number) => gridTiming(deck, d.beatGrid, sec, d.rate, false)?.beat ?? null;
        return intelligentLighting.sectionsFor(deck).flatMap((s) => {
          const a = s.start === null ? null : beatOf(s.start);
          const b = s.end === null ? null : beatOf(s.end);
          return a === null || b === null ? [] : [{ label: s.label, start: a, end: b, provenance: s.source === "user" ? ("confirmed" as const) : s.source === "analysed" ? ("analysed" as const) : ("estimated" as const) }];
        });
      },
      deckBeats: (deck) => {
        const d = engine.getState().decks[deck];
        if (d?.status !== "ready" || !d.beatGrid || !(d.duration > 0)) return null;
        return gridTiming(deck, d.beatGrid, d.duration, d.rate, false)?.beat ?? null;
      },
    },
  });
  showStudio.registerBusActions(bus);
  lighting.on("tick", (now) => {
    if (now - micAskedAt > 2000) lighting.claimMic(MIC_CLAIM, false);
  });
  const liveMashup = new LiveMashupService({ engine, bus, preparation, persistence: platform.mashups, lookup: (ref) => library.getByRef(ref) ?? undefined, envelopes: (deck) => stems.envelopes(deck), renderData: (ref) => stems.renderData(ref), sourcePcm: (deck) => audio.exportPcm(deck), saveFile: (name,data) => platform.saveMashup(name,data), importRendered: async (file,track) => {
    library.addFiles([file]); library.patchTracks([track]); await platform.library?.save([track]);
    let mashups = playlists.getState().playlists.find((p) => p.name === "Mashups"); if (!mashups) mashups = playlists.create("Mashups"); playlists.addTracks(mashups.id,[file.ref]); analysis.queueTracks([track]);
  } });
  const practice = new PracticeService({ engine, bus, audio, library, playlists, preparation });
  // AI Set Studio — reuses the library, preparation records, AnalysisService, playlists, decks, preview and Auto DJ.
  const sets = new SetStore(platform.djSets, (err) => log.warn("setstudio", `Set storage: ${String(err)}`));
  void sets.load();
  const libraryIntel = new LibraryIntelligence({
    library, preparation, analysis,
    stemsComplete: (ref) => stems.index()[ref] === "complete",
    // Vocal presence only from completed STEMS separation (the app's only real vocal data).
    vocalFraction: async (ref) => {
      if (stems.index()[ref] !== "complete") return null;
      const data = await stems.renderData(ref);
      const total = data.pcm.byteLength / 12 / data.rate;
      if (!(total > 0)) return null;
      const regions = regionsFromEnvelope(vocalEnvelopeFromStems(new Int16Array(data.pcm), data.rate), 0.1);
      return Math.min(1, regions.reduce((a, [s, e]) => a + (e - s), 0) / total);
    },
    log: (level, message) => log[level]("setstudio", message),
  });
  const setStudio = new SetStudioService({ library, preparation, playlists, store: sets, intel: libraryIntel, resolved: resolvedIntelligence, trackIntelligence,
    fillSourceEnv: () => {
      const cols = collections.getState().collections, lists = playlists.getState().playlists;
      const ctx = buildContext({ tracks: library.getState().tracks, collections: cols, playlists: lists, intel: trackIntelligence.getState(), resolved: (ref) => resolvedIntelligence.resolve(ref) });
      return { collections: cols, playlists: lists, members: ctx.members };
    },
    eventEligibility: (eventId, ref, stageId) => events.eligibility(eventId, ref, stageId), compareEventSnapshot: (snapshot) => events.compareStageSnapshot(snapshot),
    preparedTransition: (outRef, inRef, setId) => findPrepared(preparedTransitions.all(), preparation.forRef(outRef)?.trackId ?? null, preparation.forRef(inRef)?.trackId ?? null, setId), engine, autoDJ, preview,
    play: (deck, on) => { if (engine.getState().decks[deck]?.playing !== on) bus.send(`deck${deck + 1}.play`, 1, "system"); },
    send: (action, value) => bus.send(action, value, "system"),
    saveText: (name, text, ext) => platform.saveTextFile(name, text, ext), pickText: () => platform.pickTextFile(".json,application/json"),
    log, appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "" });
  const eventPlans = new EventPlanService(withLocalFallback(platform.setStudioDocs, new LocalStorageDocs("dbdj.eventplans.docs.")), {
    events, getSet: (id) => sets.get(id), validatePrepared: (set) => setStudio.validatePrepared(set),
  }, (err) => log.warn("library", `Event plan storage: ${String(err)}`));
  void eventPlans.load();
  const planningIndex = new PlanningIndexService();
  let planningIndexRevision = 0, planningIndexTimer: ReturnType<typeof setTimeout> | null = null;
  let planningRows = new Map<string, { fingerprint: string; row: PlanningTrack }>();
  const syncPlanningIndex = async () => {
    planningIndexTimer = null; const next = new Map<string, { fingerprint: string; row: PlanningTrack }>();
    for (const t of library.getState().tracks) {
      const x = resolvedIntelligence.resolve(t), row: PlanningTrack = { ref: t.ref, contentId: x.contentId, artist: t.artist, genre: x.genre.value, energy: x.energy.effective.value, bpm: x.bpm.value, key: x.key.value, durationMs: t.durationMs ?? null, available: !t.unavailableReason, family: x.familySuitability.value ?? "unreviewed", content: x.contentStatus.value ?? "unverified", revision: Math.max(x.energy.effective.revision ?? 0, x.genre.revision ?? 0) };
      next.set(t.ref, { row, fingerprint: JSON.stringify(row) });
    }
    const revision = ++planningIndexRevision;
    if (!planningRows.size) await planningIndex.build([...next.values()].map((x) => x.row), revision);
    else {
      const changed = [...next].filter(([ref, x]) => planningRows.get(ref)?.fingerprint !== x.fingerprint).map(([, x]) => x.row);
      const removed = [...planningRows.keys()].filter((ref) => !next.has(ref));
      if (changed.length || removed.length) await planningIndex.update(changed, removed, revision);
    }
    planningRows = next;
  };
  const queuePlanningIndex = () => { if (planningIndexTimer) clearTimeout(planningIndexTimer); const playing = engine.getState().decks.some((d) => d.playing); planningIndexTimer = setTimeout(() => void syncPlanningIndex().catch((e) => log.warn("library", `Planning index: ${String(e)}`)), playing ? 1000 : 100); };
  library.on("change", queuePlanningIndex); trackIntelligence.on("change", queuePlanningIndex); preparation.on("record", queuePlanningIndex); queuePlanningIndex();
  // AI Set Studio Phase 2: Auto Cue, Transition Lab (prepared transitions + presets), Blend Steering Groups.
  const docErr = (err: unknown) => log.warn("setstudio", `Preparation storage: ${String(err)}`);
  const preparedTransitions = new DocStore<PreparedTransition>("transition", platform.setStudioDocs, migrateTransition, docErr);
  const transitionPresets = new DocStore<TransitionPreset>("preset", platform.setStudioDocs, migratePreset, docErr);
  const groupDocs = new DocStore<BlendGroup>("group", platform.setStudioDocs, migrateGroup, docErr);
  const journeyDocs = new DocStore<GroupJourney>("journey", platform.setStudioDocs, migrateJourney, docErr);
  for (const s of [preparedTransitions, transitionPresets, groupDocs, journeyDocs]) void s.load();
  const eventOptimisation = new EventOptimisationService(withLocalFallback(platform.setStudioDocs, new LocalStorageDocs("dbdj.eventproposals.docs.")), {
    events, sets, studio: setStudio, index: planningIndex,
    preparedBoundary: (outRef, inRef) => findPrepared(preparedTransitions.all(), setStudio.profile(outRef)?.trackId ?? null, setStudio.profile(inRef)?.trackId ?? null, null),
  }, (err) => log.warn("library", `Event optimisation storage: ${String(err)}`));
  void eventOptimisation.load();
  // Drum Transcriber — reuses Production Studio sources (files, recordings, stems), the audio engine's decoder and
  // Production output, library beat grids (hand-edited ones win) and the shared versioned document store.
  // Saves fall back to localStorage if the running Electron main predates the drum document kinds (until restart).
  const drumDocs = withLocalFallback(platform.setStudioDocs, new LocalStorageDocs("dbdj.drums.docs.")); let drumsRef: DrumTranscriber | null = null; let tracerRef: TrackTracer | null = null;
  const drumsErr = (what: string) => (err: unknown) => { log.warn("drums", `${what}: ${String(err)}`); drumsRef?.reportError(`${what} storage problem — ${err instanceof Error ? err.message : String(err)}`); };
  const drums = new DrumTranscriber({
    readBytes: (ref) => production.sourceBytes(ref),
    decode: async (bytes) => { const d = await audio.decode(bytes); const b = d.handle as AudioBuffer; return { channels: Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)), sampleRate: b.sampleRate, duration: b.duration, buffer: b }; },
    hash: contentTrackId,
    store: new DocStore<DrumTranscription>("drumtx", drumDocs, migrateTranscription, drumsErr("Transcription")),
    presets: new DocStore<DrumMapPreset>("drummap", drumDocs, migrateMapPreset, drumsErr("Drum map")),
    pickFile: async () => (await platform.pickAudioFiles())[0] ?? null,
    output: () => audio.createProductionOutput(),
    libraryGrid: (hash, ref) => { const g = (preparation.get(hash) ?? preparation.forRef(ref))?.beatGrid; return g && g.bpm > 0 && Number.isFinite(g.firstBeat) ? { bpm: g.bpm, firstBeat: g.firstBeat, confidence: g.confidence, manual: isManualGrid(g) } : null; },
    download: (name, bytes, mime) => { const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime })); const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); },
    saveText: (name, text, ext) => platform.saveTextFile(name, text, ext),
    storage: (() => { try { return localStorage; } catch { return null; } })(),
  });
  drumsRef = drums;
  // Track Tracer — the reference plays on its own speakers-only channel (never the arrangement, export or recorder); the library is read-only here.
  const tracerDocs = withLocalFallback(platform.setStudioDocs, new LocalStorageDocs("dbdj.tracer.docs."));
  const tracer = new TrackTracer({
    readBytes: (ref) => production.sourceBytes(ref),
    decode: async (bytes) => { const d = await audio.decode(bytes); const b = d.handle as AudioBuffer; return { buffer: b, duration: b.duration }; },
    hash: contentTrackId,
    store: new DocStore<ReferenceDoc>("tracerref", tracerDocs, migrateReference, (err) => { log.warn("tracer", `Reference storage: ${String(err)}`); tracerRef?.reportError(`Reference storage problem — ${err instanceof Error ? err.message : String(err)}`); }),
    templates: new DocStore<ArrangementTemplate>("tracertemplate", tracerDocs, migrateTemplate, (err) => log.warn("tracer", `Template storage: ${String(err)}`)),
    output: () => audio.createReferenceOutput(),
    analyse: workerAnalyse(),
    stems: { status: (ref) => stems.index()[ref], data: (ref) => stems.renderData(ref) },
    // Live decks keep priority: while any deck plays, the analysis sleeps between its small work chunks.
    throttleMs: () => engine.getState().decks.some((d) => d.playing) ? 40 : 0,
    libraryGrid: (hash, ref) => { const g = (preparation.get(hash) ?? preparation.forRef(ref))?.beatGrid; return g && g.bpm > 0 && Number.isFinite(g.firstBeat) ? { bpm: g.bpm, firstBeat: g.firstBeat, confidence: g.confidence, manual: isManualGrid(g) } : null; },
    studio: production,
    storage: (() => { try { return localStorage; } catch { return null; } })(),
  });
  tracerRef = tracer;
  // Laser Studio — documents only; it never writes DMX (the central laser gate lives in LightingService).
  const laserDocs = withLocalFallback(platform.setStudioDocs, new LocalStorageDocs("dbdj.laser.docs."));
  const laserErr = (what: string) => (err: unknown) => log.warn("lighting", `Laser Studio ${what} storage: ${String(err)}`);
  const laserPatternStore = new DocStore<PatternCatalogueDoc>("laserpattern", laserDocs, migrateCatalogue, laserErr("pattern"));
  const laserPreviewStore = new DocStore<SavedPreview>("laserpreview", laserDocs, migratePreview, laserErr("preview"));
  const laserEffectStore = new DocStore<EffectDoc>("lasereffect", laserDocs, migrateEffect, laserErr("effect"));
  const laserShowStore = new DocStore<ShowDoc>("lasershow", laserDocs, migrateShow, laserErr("show"));
  const laserStudio = new LaserStudio({ lighting, stores: {
    profiles: new DocStore<LaserProfileState>("laserprofile", laserDocs, migrateProfileState, laserErr("profile")),
    patterns: laserPatternStore,
    verify: new DocStore<LaserVerificationRecord>("laserverify", laserDocs, migrateVerification, laserErr("verification")),
    previews: laserPreviewStore,
  }, onError: laserErr("import") });
  void laserStudio.load().catch(laserErr("load"));
  const laserEffects = new EffectLibrary({ store: laserEffectStore, studio: laserStudio });
  const laserShows = new ShowLibrary({ store: laserShowStore, studio: laserStudio, effects: laserEffects });
  void laserEffects.load().then(() => laserShows.load()).catch(laserErr("load"));
  // Rehearsal plays on the speakers-only reference channel (like Track Tracer) — never a deck, the master recorder or a loaded track. Track Tracer documents are read-only here.
  const rehearsalTracerDocs = new DocStore<ReferenceDoc>("tracerref", tracerDocs, migrateReference);
  const laserRehearsal = new LaserRehearsal({
    readBytes: async (ref) => { await rehearsalTracerDocs.load(); return production.sourceBytes(ref); },
    decode: async (bytes) => { const d = await audio.decode(bytes); const b = d.handle as AudioBuffer; return { buffer: b, duration: b.duration }; },
    hash: contentTrackId,
    output: () => audio.createReferenceOutput(),
    libraryGrid: (hash, ref) => { const g = (preparation.get(hash) ?? preparation.forRef(ref))?.beatGrid; return g && g.bpm > 0 && Number.isFinite(g.firstBeat) ? { bpm: g.bpm, firstBeat: g.firstBeat, confidence: g.confidence, manual: isManualGrid(g) } : null; },
    tracer: rehearsalTracerDocs,
  });
  const laserDeckSync = new LaserDeckSync({
    now: () => performance.now() / 1000,
    deckCount: () => engine.getState().decks.length,
    masterDeck: () => engine.getState().masterDeck,
    sample: (deck) => { const d = engine.getState().decks[deck]; if (!d || d.status !== "ready") return null; return { playing: d.playing, position: engine.getPosition(deck), rate: d.rate, trackId: d.track?.trackId ?? null, loop: d.loop?.active ? { start: d.loop.start, end: d.loop.end } : null, scratching: d.scratching, jogTouched: d.jogTouched }; },
  });
  // LS6: live performance. Output goes to the Virtual Stage always, and to the real lasers only while its on-screen switch is on.
  const perfStage = new StagePreviewDriver({ renderState: () => virtualStage.renderState(), setTestLook: (id, p) => virtualStage.setTestLook(id, p), clearTestLook: (id) => virtualStage.clearTestLook(id) }, 66, (st) => drawState(st));
  let perfWrote = false;
  const laserPerformance = new LaserPerformance({
    effect: (id) => laserEffects.get(id),
    now: () => performance.now() / 1000,
    clock: () => { const t = scheduler.masterTiming(); return t && t.bpm > 0 ? { bpm: t.bpm, beat: t.beat } : null; },
    output: (st, physical) => {
      const d = laserStudio.liveDriver();
      if (st) perfStage.apply(st); else perfStage.clear();
      if (physical && st) { d.setOverride(true); d.apply(st); perfWrote = true; }
      else { if (perfWrote) { d.apply(null); perfWrote = false; } d.setOverride(false); }
    },
    load: () => load<{ slots?: (string | null)[]; quantise?: "off" | "beat" | "bar" } | null>("dbdj.laser.perf", null),
    save: (v) => save("dbdj.laser.perf", v),
  });
  laserShows.trackAvailable = (show) => { const ref = show.track?.ref; if (!ref) return null; const t = library.getState().tracks.find((x) => x.ref === ref || (show.track?.trackId && x.trackId === show.track.trackId)); return t ? !t.unavailableReason : false; };
  // Production Coach: rule-based; the optional AI explanation uses the Library Assistant's provider and settings (text only, sent only on request).
  const coach = new CoachService({ tracer, studio: production, ai: { status: () => { const p = assistant.provider(); const a = assistant.aiAvailable(); return { ok: !!p && a.ok, reason: a.reason, label: p?.label ?? "Local only", remote: !!p && (p.remote || !p.simulated), simulated: p?.simulated }; },
    complete: async (system, user, signal) => { const p = assistant.provider(); if (!p || !assistant.aiAvailable().ok) throw new Error("AI is not available or not approved in Settings"); return p.complete({ system, user, maxTokens: 700, timeoutMs: 30000, signal }); } } });
  void preparation.ready.then(() => tracer.init()).catch((err) => log.warn("tracer", String(err)));
  void preparation.ready.then(() => drums.init()).catch((err) => log.warn("drums", String(err)));
  const autoCue = new AutoCueService({
    preparation,
    vocals: (ref) => transitions.vocalRegionsFor(ref),
    // Restore original pads without a backup: the deck's ↻ path (fresh analysis, re-suggest into empty pads; user cues kept).
    resuggest: async (trackId) => {
      const t = preparation.get(trackId)?.refs.map((r) => library.getByRef(r)).find((x): x is TrackInfo => !!x);
      if (!t) throw new Error("Track not in the library");
      await analysis.analyseOne(t, () => undefined, true, true);
    },
    // Accepted cues land in the app's cue database: refresh decks that show the Suggested cue source (Embedded decks are left alone).
    onCuesChanged: (trackId) => {
      const record = preparation.get(trackId);
      if (!record) return;
      for (const d of engine.getState().decks) {
        if (d.status !== "ready" || d.track?.trackId !== trackId || cueSourceFor(engine.getSettings(), d.index) !== "suggested") continue;
        const f = preparation.fields(record, d.duration);
        engine.refreshPreparation(trackId, { hotcues: f.hotcues, cueDetails: f.cueDetails });
      }
    },
  });
  const blendGroups = new BlendGroupService({
    groups: groupDocs, journeys: journeyDocs, pool: () => setStudio.pool(), resolve: (r) => setStudio.resolve(r).track, toRef: (t) => setStudio.toRef(t),
    usedInSets: () => new Set(sets.getState().sets.flatMap((s) => [...s.slots.map((x) => x.track?.ref), ...s.groups.flatMap((g) => g.tracks.map((t) => t.ref))]).filter((r): r is string => !!r)),
    recentlyPlayed: () => new Set(autoDJ.getState().played),
    onDeleted: (id) => setStudio.onGroupDeleted(id),
  });
  setStudio.attachGroups(blendGroups);
  const packages = new PackageService({
    packages: platform.packages, appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "",
    library, persistTracks: (tracks) => platform.library ? platform.library.save(tracks) : Promise.resolve(), addFiles: (refs) => addFiles(refs),
    collections, playlists, intelligence: trackIntelligence, preparation, blendGroups, sets, events,
    members: () => buildContext({ tracks: library.getState().tracks, collections: collections.getState().collections, playlists: playlists.getState().playlists, intel: trackIntelligence.getState(), resolved: (ref) => resolvedIntelligence.resolve(ref) }).members,
    pk: { preview: (b) => pkBundles.preview(b), apply: (b, o) => pkBundles.apply(b, o) },
    log: (level, message) => log[level]("library", message),
  });
  // Lighting Phase L5: DJ ↔ lighting integration. Reads DJ state through snapshots (never sends a DJ action);
  // writes lighting only through the Show Studio's integration seam. Off until the performer enables it.
  const activeSetId = () => {
    const pl = autoDJ.getState().playlistId;
    return pl ? (sets.getState().sets.find((s) => s.playlistIds?.includes(pl))?.id ?? null) : null;
  };
  const djLighting = new DjLightingIntegration({
    host: lighting,
    lx: lightingPerformance,
    shows: showStudio,
    log,
    ports: {
      decks: () => {
        const st = engine.getState();
        return st.decks.map((d, i) => {
          const r = engine.channelRouting(i);
          return { ready: d.status === "ready", playing: d.playing, ref: d.track?.ref ?? null, title: d.track?.title ?? null, outputGain: r.outputGain, assign: r.assign === "left" ? "A" : r.assign === "right" ? "B" : "thru", hotcues: d.hotcues, loop: !!d.loop, roll: d.roll, slipping: d.slipping, stemsMuted: d.stems.enabled ? d.stems.muted.map((m, s) => m || (d.stems.held.length > 0 && !d.stems.held.includes(s))) : [false, false, false, false] };
        });
      },
      crossfader: () => engine.getState().mixer.crossfader,
      masterDeck: () => engine.getState().masterDeck,
      autoDj: () => {
        const a = autoDJ.getState();
        const t = autoDJ.transitionProgress();
        return { status: a.status, deck: a.deck, current: a.current, next: a.upcoming[0] ?? null, transition: t ? { outDeck: t.outDeck, inDeck: t.inDeck, progress: t.progress, incoming: t.incoming, preparedId: t.preparedId, seconds: t.seconds } : null, nextSeconds: a.nextSeconds, message: a.message };
      },
      trackLighting: (ref) => {
        const rec = preparation.forRef(ref);
        return (rec?.lighting as never) ?? null;
      },
      section: (deck) => {
        const s = intelligentLighting.analysis.frame?.structure;
        return s && s.deck === deck && s.current ? { label: s.current.label, confidence: s.current.source === "user" ? 1 : s.current.confidence } : null;
      },
      transitionLighting: (id) => preparedTransitions.get(id)?.lighting ?? null,
      blendGroupLighting: (outRef, inRef) => {
        if (!outRef || !inRef) return null;
        const g = groupDocs.all().find((x) => x.lighting?.enabled && x.tracks.some((t) => t.ref.ref === outRef) && x.tracks.some((t) => t.ref.ref === inRef));
        return g?.lighting ? groupTransitionLighting(g.lighting) : null;
      },
      msToBoundary: (deck, beats) => {
        const tm = deck === null ? scheduler.masterTiming() : scheduler.deckTiming(deck);
        if (!tm || !tm.playing || !(tm.bpm > 0)) return null;
        const into = ((tm.beat % beats) + beats) % beats;
        const left = into < 0.02 ? 0 : beats - into;
        return (left * 60000) / tm.bpm;
      },
      msPerBeat: (deck) => {
        const tm = deck === null ? scheduler.masterTiming() : scheduler.deckTiming(deck);
        return tm && tm.bpm > 0 ? 60000 / tm.bpm : null;
      },
      setId: activeSetId,
      // Transition Lab preview (its own transition clock on the real decks) → lighting rehearsal in the preview.
      labPreview: () => {
        const s = transitionLab.getState();
        const c = s.candidates[s.selected]?.config;
        if (!c || (s.preview.status !== "playing" && s.preview.status !== "paused") || !(c.seconds > 0)) return null;
        return { outDeck: s.preview.outDeck, inDeck: s.preview.inDeck, progress: Math.max(0, Math.min(1, s.preview.time / c.seconds)), lighting: c.lighting ?? null };
      },
    },
  });
  bus.on("dispatched", (cmd) => djLighting.onCommand(cmd));
  scheduler.on("action", (a) => djLighting.onScheduled(a));
  const resetLighting = () => {
    const message = resetAllLighting({ lighting, lx: lightingPerformance, intel: intelligentLighting, shows: showStudio, dj: djLighting });
    log.info("lighting", message);
    return message;
  };
  bus.handle("lighting.reset", (v) => { if (v > 0) resetLighting(); });
  // L6A: one post-master recorder tap. Desktop chunks stream to a recoverable WAV; browser mode stays disabled.
  const mixRecorder = new MasterRecorder(audio, platform.mixRecording);
  const combinedRecorder = new CombinedRecorder({
    dj: djLighting,
    shows: showStudio,
    positions: () => engine.getState().decks.map((d, i) => (d.status === "ready" ? engine.getPosition(i) : null)),
    bpm: () => scheduler.masterTiming()?.bpm ?? null,
    master: () => engine.getState().masterDeck,
    audioClock: () => mixRecorder.audioClock(),
  });
  const transitionLab = new TransitionLabService({
    engine, send: (action, value = 1) => bus.send(action, value, "system"), audioRouting: () => audio.getStatus().routing, autoDJ, library, preparation,
    transitions: preparedTransitions, presets: transitionPresets, log: (level, m) => log[level]("setstudio", m),
  });
  // L6A shared controller actions expose the existing Live Looper and saved Transition Lab selection.
  const looperPressed = (fn: () => void | Promise<void>) => (value: number) => { if (value > 0) void fn(); };
  for (const control of ["record", "overdub", "play", "stop", "mute", "solo", "undo", "redo"] as const)
    bus.handle(`looper.${control}`, looperPressed(() => looper.perform(control)));
  let clearConfirmUntil = 0;
  bus.handle("looper.clear", looperPressed(() => {
    if (performance.now() > clearConfirmUntil) { clearConfirmUntil = performance.now() + 3000; log.warn("looper", "Press Live Looper clear again within 3 seconds to confirm"); return; }
    clearConfirmUntil = 0; return looper.perform("clear");
  }));
  for (let track = 1; track <= 8; track++) bus.handle(`looper.track.${track}.select`, looperPressed(() => { const row = looper.session().tracks[track - 1]; if (row) looper.select(row.id); }));
  bus.handle("looper.track.next", looperPressed(() => looper.perform("next-track")));
  bus.handle("looper.playAll", looperPressed(() => looper.playAll()));
  bus.handle("looper.stopAll", looperPressed(() => looper.stopAll()));
  bus.handle("transition.saved.next", looperPressed(() => { transitionLab.stepSaved(1); }));
  bus.handle("transition.saved.previous", looperPressed(() => { transitionLab.stepSaved(-1); }));
  // Grid edits (or any other preparation change) refresh the Lab's track cards: "grid unreliable", SYNCED.
  preparation.on("record", (r) => transitionLab.refreshTrack(r.trackId));
  // Four-deck workspace + controller deck layers (left side A/C, right side B/D) with soft takeover.
  const workspace = new WorkspaceStore();
  const remoteBridge = platform.kind === "desktop" ? (window.dbdjDesktop?.remote ?? null) : null;
  // R2.3: read-only windows onto the existing stores. Remote Access never owns or copies any of this data. (Desktop Remotes use the same read model.)
  const organise: OrganiseSources & { watch?(onChange: () => void): (() => void)[] } = {
    tracks: () => library.getState().tracks, byRef: (r) => library.getByRef(r), collections: () => collections.getState().collections, playlists: () => playlists.getState().playlists,
    intel: () => trackIntelligence.getState(), resolved: (ref) => resolvedIntelligence.resolve(ref),
    blends: { all: () => blendGroups.all(), get: (id) => blendGroups.get(id), journeys: () => blendGroups.journeys(), members: (g) => blendGroups.members(g) },
    sets: { all: () => sets.getState().sets, get: (id) => sets.get(id) },
    events: { all: () => events.all(), get: (id) => events.get(id), readiness: (id) => events.readiness(id), preview: (pool) => events.preview(pool) },
    watch: (onChange) => [collections.on("change", onChange), trackIntelligence.on("change", onChange), blendGroups.on("change", onChange), sets.on("change", onChange), events.on("change", onChange)],
  };
  const remote = remoteBridge ? new RemoteHost({
    bus, engine, audio, library, playlists, autoDJ, workspace, bridge: remoteBridge, log, analysis,
    organise,
  }) : null;
  remote?.start();
  // The desktop service: the same registered operations and topics serve this computer's own UI (LocalAdapter) and every authenticated Desktop Remote (HostRouter).
  const distIds = (() => { let salt = 0x5eed; try { const k = "dbdj.dist.idsalt.v1"; const s = localStorage.getItem(k); if (s) salt = Number(s) || salt; else { salt = Math.floor(Math.random() * 2 ** 31) + 1; localStorage.setItem(k, String(salt)); } } catch { /* private mode: fixed salt */ } return new TrackIdIndex(salt); })();
  let appRef: App | null = null;
  const hostLabelRef = { name: "DonkeyBillabongDJ" };
  const distBridgeForImport = platform.kind === "desktop" ? (window.dbdjDesktop?.distributed ?? null) : null;
  const importer = distBridgeForImport?.importConfig ? new ImportService({ bridge: distBridgeForImport, addFiles: (refs) => addFiles(refs), library, ids: distIds, log }) : undefined;
  const virtualStage = new VirtualStage(lighting);
  const unified = new UnifiedControl({
    storage: (() => { try { return localStorage; } catch { return null; } })(),
    addFrameTap: (fn) => layerStudio.addTap((_st, final) => fn(final)),
    clock: () => { const v = layerStudio.clock.view(); return { pos: v.pos, run: v.run, bpm: v.bpm, bt: v.bt }; },
    leadMs: () => djLighting.compensation().ms,
    latency: { get: () => { const l = djLighting.config().latency; return { artnet: l.artnet, sacn: l.sacn, usb: l.usb }; }, set: (p) => djLighting.setLatency(p) },
    readiness: () => { const c = lighting.getConfig(); return {
      universes: (c.universes ?? []).map((u) => ({ universe: u.universe, output: u.output, host: u.output === "artnet" ? u.artnet?.host : u.output === "sacn" ? u.sacn?.host ?? "multicast" : undefined })),
      noRapidFlashing: c.safety?.noRapidFlashing === true, maxOutput: c.safety?.maxOutput ?? 1, latency: (() => { const l = djLighting.config().latency; return { artnet: l.artnet, sacn: l.sacn, usb: l.usb }; })(),
      stageFixtureIds: virtualStage.active().fixtures.map((f) => f.fixtureId).filter((x): x is string => !!x),
      moveReason: (id: string) => { const f = lightingPerformance.fixtures().find((x) => x.id === id); return f && f.type === "moving-head" ? lightingPerformance.moveReason(f) : null; },
      channelCount: (id: string) => c.fixtures.find((x) => x.id === id)?.channelCount ?? 1,
    }; },
    follow: {
      sources: (ids) => {
        const all = lightingPerformance.fixtures().filter((f) => f.type !== "laser" && f.canColour && (!ids.length || ids.includes(f.id)));
        return all.map((f) => { const l = lightingPerformance.resolvedLook(f.id, "live"); const c = l?.colour; return { id: f.id, colour: c ? "#" + [c.r, c.g, c.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("") : null, level: l?.dimmer ?? 1 }; });
      },
      layers: () => { const out: { id: string; name: string; kind: string; colour: boolean }[] = []; walkLayers(layerStudio.getState().comp.layers, (l) => out.push({ id: l.id, name: l.name, kind: l.kind, colour: ["solid", "shape", "text", "effect", "gradient"].includes(l.kind) })); return out; },
      getColour: (id) => { const l = findLayerIn(layerStudio.getState().comp, id); return !l ? null : l.kind === "solid" || l.kind === "text" || l.kind === "effect" ? l.color : l.kind === "shape" ? l.fill : l.kind === "gradient" ? l.from : null; },
      setColour: (id, hex) => { const l = findLayerIn(layerStudio.getState().comp, id); if (!l) return; layerStudio.update(id, l.kind === "shape" ? { fill: hex } as never : l.kind === "gradient" ? { from: hex } as never : { color: hex } as never, false); },
      getOpacity: (id) => findLayerIn(layerStudio.getState().comp, id)?.opacity ?? null,
      setOpacity: (id, v) => layerStudio.update(id, { opacity: v }, false),
    },
    movement: {
      presets: () => lightingPerformance.effectPresets().filter((p) => EFFECT_LIST.find((e) => e.type === p.type)?.family === "movement").map((p) => ({ id: p.id, name: p.name })),
      heads: () => lightingPerformance.movingHeads().filter((f) => lightingPerformance.moveReason(f) === null).map((f) => f.id),
      start: (presetId, heads) => lightingPerformance.automate({ fixtureIds: heads, effectPreset: presetId, fadeMs: 0 }),
    },
    music: () => {
      const fr = intelligentLighting.analysis.frame; intelligentLighting.touch(); if (!fr) return null;
      const stale = performance.now() - fr.at > 3000 || !fr.signal;
      return { energy: fr.energy.smoothed, trend: fr.energy.trend, section: fr.structure.current?.label ?? null, confidence: fr.energy.confidence, events: fr.events.map((e) => e.type), stale };
    },
    after: (ms, fn) => { setTimeout(fn, ms); },
    lx: {
      fixtures: () => lightingPerformance.fixtures(), groups: () => lightingPerformance.groups(),
      automate: (p) => lightingPerformance.automate(p), releaseFixtures: (ids, fadeMs) => lightingPerformance.releaseAutomationFor(ids, fadeMs),
      ownedBy: (id) => lightingPerformance.ownedBy(id), isBlackout: () => lighting.engine.isBlackout(), isArmed: () => lighting.isArmed(),
      scenes: () => lightingPerformance.scenes(), launchScene: (slot) => lightingPerformance.launchScene(slot), activeSceneId: () => lightingPerformance.activeSceneId(),
    },
    lighting: { isBlackout: () => lighting.engine.isBlackout(), setBlackout: (on) => lighting.setBlackout(on), isArmed: () => lighting.isArmed(), onBlackoutChange: (fn) => lighting.engine.on("change", fn) },
    visual: {
      blackoutActive: () => { const s = vdjStudio.getState(); return s.engineState !== "none" && s.blackout; }, operatorBlackout: () => { const s = vdjStudio.getState(); return s.engineState !== "none" && s.blackoutReason === "operator"; }, blackout: () => vdjStudio.blackout(), restore: () => vdjStudio.restore(), onChange: (fn) => vdjStudio.subscribe(fn),
      saveScene: (name) => layerStudio.saveScene(name), recall: (id) => layerStudio.recall(id), prepare: (id) => layerStudio.prepare(id), hasScene: (id) => layerStudio.hasScene(id),
      sceneName: (id) => layerStudio.getState().scenes.find((x) => x.id === id)?.name ?? null, programSceneId: () => layerStudio.programSceneId(),
    },
  });
  unified.start();
  programFeed.attach((fn) => layerStudio.addTap((_st, final) => fn(final)));
  // IHA-01 persistent Program: the visual engine stays alive after VDJ Studio closes while colour sync is on or a Virtual Stage screen shows the Program.
  {
    let relSync: (() => void) | null = null, relStage: (() => void) | null = null;
    const syncWant = () => { const on = unified.sync.config.enabled; if (on && !relSync) relSync = vdjStudio.retain("unified-sync"); else if (!on && relSync) { relSync(); relSync = null; } };
    unified.subscribe(syncWant); syncWant();
    programFeed.onUsers((n) => { if (n > 0 && !relStage) relStage = vdjStudio.retain("virtual-stage"); else if (n === 0 && relStage) { relStage(); relStage = null; } });
  }
  const midiHost = new RemoteMidiHost({ log });
  const desktopHost = createDesktopExecutor({
    midiHost,
    lightingTools: { lighting, stage: virtualStage },
    showTools: { lighting, laser: { lasereffect: laserEffectStore, lasershow: laserShowStore, laserpreview: laserPreviewStore, laserpattern: laserPatternStore } as never },
    bus, engine, audio, library, playlists, autoDJ, workspace, analysis, ids: distIds, log,
    audioTools: remote ? { audioHost: remote.audio, hostName: () => hostLabelRef.name, readBytes: async (ref) => new Uint8Array(await platform.readAudio(ref)) } : undefined,
    libraryTools: { collections, intel: trackIntelligence, organise, edit: { setRating: (ref, rating) => appRef!.setRating(ref, rating), updateMetadata: (ref, patch) => appRef!.updateTrackMetadata(ref, patch) }, importer },
  });
  const sliceExecutor = desktopHost.executor;
  const service = new LocalAdapter<DesktopOps>(sliceExecutor);
  // Master endpoint (renderer half): authenticated Desktop Remotes arrive from the main process and are served by the same executor the local UI uses.
  const distBridge = platform.kind === "desktop" ? (window.dbdjDesktop?.distributed ?? null) : null;
  if (distBridge) {
    let hostLabel = { name: "DonkeyBillabongDJ", appVersion: "" };
    // Monitoring by Desktop Remotes follows the master's own setting (off by default).
    const applyAudio = (st: { settings: { audioMonitoring: boolean; remoteControllers: boolean; sessionName: string }; hostName: string }) => { remote?.audio.setDesktopEnabled(st.settings.audioMonitoring); midiHost.setEnabled(st.settings.remoteControllers); hostLabelRef.name = st.settings.sessionName || st.hostName; };
    distBridge.onStatus((st) => applyAudio(st));
    void distBridge.status().then((st) => { applyAudio(st); hostLabel = { name: st.settings.sessionName || st.hostName, appVersion: st.appVersion }; }).catch(() => undefined);
    const router = new HostRouter({ executor: sliceExecutor, host: () => ({ ...hostLabel, platform: window.dbdjDesktop?.platform ?? "unknown", deckCount: workspace.get().deckMode === 4 ? 4 : 2 }), onSession: desktopHost.collab.session });
    new HostRelay(router, distBridge).start();
  }
  const storedControllerPrefs = load<{ layers?: Partial<LayerSettings>; takeover?: Partial<TakeoverSettings> }>(CONTROLLER_PREFS_KEY, {});
  const layers = new DeckLayers({ ...DEFAULT_LAYER_SETTINGS, ...storedControllerPrefs.layers });
  const takeover = new SoftTakeover((action) => engine.getActionValue(action), { ...DEFAULT_TAKEOVER, ...storedControllerPrefs.takeover });
  layers.setEnabled(workspace.get().deckMode === 4);
  workspace.on("change", (p) => layers.setEnabled(p.deckMode === 4));
  // Follow Hardware Layer: a deck the controller switches to opens from its slim (micro) view.
  layers.on("change", (s) => {
    if (!s.changed || !layers.getSettings().followHardwareLayer) return;
    const deck = s[s.changed];
    if (deck >= 2 && workspace.densityOf(deck) === "micro") workspace.setDensity(deck, "compact");
  });
  // Launchpad MK2: one profile engine shared by the physical unit and the Virtual Launchpad; the MK2
  // adapter is a ControllerManager device driver, so DDJ-SB discovery, mapping and LEDs are untouched.
  // The engine's playhead is already the heard position (the audio engine extrapolates on the output
  // timestamp), so beat lighting needs no further latency compensation.
  // Shared mixer channel registry (Phase 2C): the real channels and what each can do, read from and written
  // through their existing owners (deck channels via the command bus, studios via their own setters).
  const mixer = new MixerRegistry();
  mixer.register(djMixerProvider({
    deckCount: engine.deckCount,
    getState: () => engine.getState(),
    subscribe: (l) => engine.on("state", l),
    send: (action, value) => void bus.send(action, value, "midi"),
    deckInWorkspace: (d) => d < 2 || workspace.get().deckMode === 4,
    levels: () => audio.getLevels(),
    quad: () => audio.getStatus().routing === "quad",
    autoDj: () => ({ transitioning: autoDJ.getState().status === "TRANSITIONING", decks: AUTO_DJ_DECKS }),
  }));
  // Performance Keys (WP1): MIDI keyboards claimed by a profile or by the user. The Launchpad driver is listed first and
  // DDJ-SB / Launchpad ports are refused by Performance Keys itself, so existing controllers are never taken over.
  let reapplyKeyboardPorts = () => {};
  const performanceKeys = new PerformanceKeys({
    store: { get: () => { try { return localStorage.getItem(PK_STATE_KEY); } catch { return null; } }, set: (v) => { try { localStorage.setItem(PK_STATE_KEY, v); return true; } catch { return false; } }, quarantine: (raw) => { try { localStorage.setItem(`${PK_STATE_KEY}.corrupt`, raw); } catch { /* best effort */ } } },
    dispatch: (action, value) => { bus.dispatch({ action, value, source: "midi" }); },
    hasCommand: (action) => actionCatalog().has(action),
    onClaimsChanged: () => reapplyKeyboardPorts(),
    warn: (msg) => log.warn("controllers", msg),
  });
  // Performance Keys sound (WP2): its own "keys" studio bus + the existing headphone monitor output. Built lazily; faults are contained there.
  const presetLibrary = new PresetLibrary({ get: () => { try { return localStorage.getItem(PK_SOUND_KEY); } catch { return null; } }, set: (v) => { try { localStorage.setItem(PK_SOUND_KEY, v); return true; } catch { return false; } }, quarantine: (raw) => { try { localStorage.setItem(`${PK_SOUND_KEY}.corrupt`, raw); } catch { /* best effort */ } } });
  const samplerLibrary = new SamplerLibrary({ get: () => { try { return localStorage.getItem(PK_SAMPLER_KEY); } catch { return null; } }, set: (v) => { try { localStorage.setItem(PK_SAMPLER_KEY, v); return true; } catch { return false; } }, quarantine: (raw) => { try { localStorage.setItem(`${PK_SAMPLER_KEY}.corrupt`, raw); } catch { /* best effort */ } } }, indexedDbSampleStore());
  void samplerLibrary.init().then(() => performanceSound.refreshSampler()).catch((e) => log.warn("audio", `Sampler library: ${String(e)}`));
  const performanceSound = new PerformanceSound({ openMaster: () => audio.createProductionOutput("keys"), openCue: () => audio.createMonitorOutput(), warn: (m) => log.warn("audio", m) }, performanceKeys, presetLibrary, samplerLibrary);
  performanceSound.setDeckBpm(() => musicalContext.tick().bpm);
  const stemCaptureStatus = (deck: number): "complete" | "partial" | "none" | "no-track" => {
    const ref = engine.getState().decks[deck]?.track?.ref; if (!ref) return "no-track";
    return stems.index()[ref] ?? "none";
  };
  const captureSample = async (deck: number, beats: number, opts?: { region?: CaptureRegion; parts?: StemPart[] }): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
    const d = engine.getState().decks[deck];
    if (!d || d.status !== "ready" || !d.track) return { ok: false, error: "That deck has no track loaded." };
    const g = d.beatGrid;
    const facts: DeckFacts = { bpm: g && g.bpm > 0 ? g.bpm : null, firstBeat: g && g.bpm > 0 ? g.firstBeat : null, positionSec: engine.getPosition(deck), loop: d.loop && d.loop.active ? { start: d.loop.start, end: d.loop.end } : null, durationSec: d.duration };
    const region = resolveRegion(opts?.region ?? { kind: "beats", beats }, facts);
    if (typeof region === "string") return { ok: false, error: region };
    const parts = opts?.parts && opts.parts.length ? opts.parts : undefined;
    const original = audio.exportRegion(deck, region.startSec, region.durSec);
    if (!original) return { ok: false, error: "The track audio isn't available to copy." };
    let pcm: { sampleRate: number; channels: Float32Array[] } | string = original;
    if (parts && parts.length < 5) {
      const status = stems.index()[d.track.ref];
      if (status !== "complete") return { ok: false, error: status === "partial" ? "This track's stems are only partly separated. Let the separation finish first, or capture the full mix." : "This track has no separated stems yet. Switch STEMS on for this deck to separate it, or capture the full mix." };
      try {
        const data = await stems.renderData(d.track.ref); const raw = new Int16Array(data.pcm);
        // The "instruments" stem is the original minus the other three, so it needs the same region of the original.
        pcm = mixStemRegion(raw, data.rate, parts, region.startSec, region.durSec, original);
      } catch (e) { return { ok: false, error: `The stems couldn't be read: ${String(e)}` }; }
      if (typeof pcm === "string") return { ok: false, error: pcm };
    }
    const sample = captureToSample(pcm, region, { title: d.track.title ?? `Deck ${String.fromCharCode(65 + deck)}`, deckLabel: `Deck ${String.fromCharCode(65 + deck)}`, bpm: facts.bpm, key: d.track.key ?? null, parts, srcRef: d.track.ref });
    if (!sample) return { ok: false, error: "The captured part was too short." };
    const stored = await samplerLibrary.addSample(sample); performanceSound.refreshSampler();
    return { ok: true, id: stored.id };
  };
  // Performance Keys WP6: zones / DJ FX keyboard and macros. Effects go through the existing app actions only.
  const lsStore = (key: string) => ({ get: () => { try { return localStorage.getItem(key); } catch { return null; } }, set: (v: string) => { try { localStorage.setItem(key, v); return true; } catch { return false; } } });
  const zones = new ZoneEngine(lsStore(PK_ZONES_KEY), { master: () => engine.getState().masterDeck, count: () => (workspace.get().deckMode === 4 ? 4 : 2) });
  performanceKeys.setZones(zones);
  const waitForBoundary = (q: "beat" | "bar", fn: () => void) => {
    const ctx = musicalContext.tick(); const b0 = musicalContext.beatOf(ctx.deck);
    if (b0 === null || !engine.getState().decks[ctx.deck ?? 0]?.playing) { fn(); return; }
    const size = q === "bar" ? 4 : 1; const target = (Math.floor(b0 / size) + 1) * size; const started = Date.now();
    const t = setInterval(() => { const b = musicalContext.beatOf(musicalContext.tick().deck); if ((b !== null && b >= target - 0.02) || Date.now() - started > 8000) { clearInterval(t); fn(); } }, 15);
  };
  const pkSpecial = (a: string): void => { if (a === "drums:on") rhythm.setDrums(true); else if (a === "drums:off") rhythm.setDrums(false); else if (a.startsWith("fill:")) rhythm.fill(a.slice(5)); else if (a.startsWith("sound:")) performanceSound.playTransition(a.slice(6)); else if (a.startsWith("macro:")) macros.trigger(a.slice(6)); };
  const macros = new MacroEngine({
    getParam: (id) => performanceKeys.getParam(id), setParam: (id, v) => performanceKeys.setParam(id, v),
    dispatch: (action, value) => { bus.dispatch({ action, value, source: "midi" }); }, hasCommand: (a) => actionCatalog().has(a),
    special: (a) => pkSpecial(a),
    schedule: (q, fn) => { if (q === "none") fn(); else waitForBoundary(q, fn); }, now: () => Date.now(),
  }, lsStore(PK_MACROS_KEY));
  let wheelMacro: string | null = (() => { try { return localStorage.getItem(PK_WHEEL_KEY); } catch { return null; } })();
  if (wheelMacro && !macros.get(wheelMacro)) wheelMacro = null;
  performanceKeys.on("param", (e) => { if (e.target === "pk.mod" && wheelMacro) macros.set(wheelMacro, e.value); });
  performanceKeys.on("panic", () => { macros.panic(); });
  const macroTimer = setInterval(() => { macros.tick(30); }, 30);
  // Performance Keys WP7: take recorder. Records only when the user presses Record; a draft is kept while recording.
  const recorder = new PerformanceRecorder(
    performanceKeys as never,
    { beat: () => musicalContext.beatOf(musicalContext.get().deck), bpm: () => musicalContext.get().bpm, key: () => { const k = musicalContext.get().key; return k ? toCamelot(k) : null; }, deck: () => musicalContext.get().deck, instrument: () => presetLibrary.active().name },
    lsStore(PK_TAKES_KEY), lsStore(PK_DRAFT_KEY));
  recorder.recoverDraft();
  // WP11: audio taps, Studio hand-off and publishing.
  const keysAudio = new KeysAudioRecorder(performanceSound, platform.mixRecording, workletTapCapture);
  const published = new PublishedLibrary(lsStore(PK_PUBLISHED_KEY));
  const openTakeInStudio = async (takeId: string, opts: OpenOptions): Promise<OpenResult> => {
    const t = recorder.get(takeId); if (!t) return { ok: false, created: [], notTransferred: [], warnings: ["That take no longer exists."] };
    const read = platform.mixRecording?.read;
    return openTakeInProduction(production, t, { ...opts, readAudio: read ? (id) => read.call(platform.mixRecording, id) : undefined });
  };
  const readKeysRecording = async (id: string): Promise<ArrayBuffer | null> => { const read = platform.mixRecording?.read; if (!read) return null; try { return await read.call(platform.mixRecording, id); } catch { return null; } };
  const publishToKeys = async (what: { kind: PublishKind; clipId?: string; trackId?: string; name?: string }): Promise<{ ok: boolean; message: string }> => {
    const proj = production.getState().project; const key = proj.key ? keyName({ root: proj.key.root, mode: proj.key.scale === "minor" ? "minor" : "major" }) : null;
    const kindInfo = PUBLISH_KINDS.find((k) => k.id === what.kind); if (!kindInfo) return { ok: false, message: "Unknown kind." };
    if (kindInfo.from === "synth") {
      const tr = proj.tracks.find((t) => t.id === what.trackId); if (!tr?.instrument || tr.instrument.type !== "synth") return { ok: false, message: "Select a synth track." };
      const r = publishSynth(presetLibrary, published, tr.instrument.synth, what.name ?? tr.name, { project: proj.name, trackId: tr.id }); return r.ok ? { ok: true, message: `Published “${r.resource.name}” as a Keys instrument.` } : { ok: false, message: r.error };
    }
    const clip = proj.tracks.flatMap((t) => t.clips).find((c) => c.id === what.clipId); if (!clip) return { ok: false, message: "Select a clip first." };
    if (kindInfo.from === "midi") {
      if (clip.type !== "midi") return { ok: false, message: "That kind needs a MIDI clip." };
      const r = published.publishMidi(what.kind, what.name ?? clip.name, clip.notes, { bpm: proj.bpm, key, project: proj.name, clipId: clip.id }); return r.ok ? { ok: true, message: `Published “${r.resource.name}”. Load it from Performance Keys → Recorder → Published.` } : { ok: false, message: r.error };
    }
    if (clip.type !== "audio") return { ok: false, message: "That kind needs an audio clip." };
    const pcm = await production.clipAudio(clip.id); if (!pcm) return { ok: false, message: "The clip's audio could not be read." };
    const r = await publishAudio(what.kind as "audio-loop" | "sample-kit", samplerLibrary, published, pcm, { name: what.name ?? clip.name, bpm: proj.bpm, key, project: proj.name, clipId: clip.id, beats: (clip.duration * proj.bpm) / 60 });
    if (r.ok) performanceSound.refreshSampler(); return r.ok ? { ok: true, message: `Published “${r.resource.name}”. It is in the sampler's sound sets.` } : { ok: false, message: r.error };
  };
  const loadPublishedResource = (id: string): { ok: boolean; message: string } => {
    const r = published.get(id); if (!r) return { ok: false, message: "That resource no longer exists." };
    const out = loadPublished(r, { savePattern: (p) => rhythm.savePattern(p), addTake: (t) => recorder.importTake(t), hasSample: (sid) => samplerLibrary.getSample(sid) !== null, hasPreset: (pid) => presetLibrary.get(pid) !== null, selectSource: (sid) => performanceSound.selectSource(sid), selectPreset: (pid) => performanceSound.selectPreset(pid) });
    return out;
  };
  performanceKeys.on("action", (e) => { if (e.pressed) recorder.mark(`Action ${e.id}`); });
  let lastMarkedPreset = presetLibrary.active().id; let lastMarkedKey = "";
  performanceSound.on("change", () => { const id = presetLibrary.active().id; if (id !== lastMarkedPreset) { lastMarkedPreset = id; recorder.mark(`Instrument: ${presetLibrary.active().name}`); } });
  const markTimer = setInterval(() => { if (!recorder.isRecording()) return; const c = musicalContext.get(); const k = c.key ? `${toCamelot(c.key)} · ${Math.round(c.bpm ?? 0)} BPM` : `no key · ${Math.round(c.bpm ?? 0)} BPM`; if (k !== lastMarkedKey) { lastMarkedKey = k; recorder.mark(`Context: ${k}`); } }, 1000);
  // Performance Keys WP8: show control. Uses the app's own lighting actions and the VDJ studio API; never arms outputs or touches blackout.
  const show = new ShowBridge({
    dispatch: (action, value) => { bus.dispatch({ action, value, source: "midi" }); }, hasCommand: (a) => actionCatalog().has(a),
    vdj: { available: () => true, selectLook: (id) => vdjStudio.selectVariation(id), setPalette: (id) => vdjStudio.setPalette(id), setParam01: (id, v) => { const sp = ALL_GLOBAL_SPECS.find((x) => x.id === id); if (!sp) return false; vdjStudio.setParam(id, sp.min + (sp.max - sp.min) * Math.max(0, Math.min(1, v))); return true; } },
    special: (a) => pkSpecial(a), schedule: (q, fn) => waitForBoundary(q, fn), now: () => Date.now(),
  }, lsStore(PK_SHOW_KEY));
  performanceKeys.setShowPort((id) => { const r = show.fire(id); return r.ok ? `${r.fired} step(s)${r.skipped.length ? `, skipped: ${r.skipped.join("; ")}` : ""}` : r.skipped.join("; "); });
  const showHeld = new Set<number>();
  performanceKeys.on("note", (e) => { if (e.target !== "drums" && e.origin !== "generated") { if (e.kind === "on") showHeld.add(e.voice); else { showHeld.delete(e.voice); } show.setKeysHeld(showHeld.size); } });
  performanceKeys.on("panic", () => { showHeld.clear(); show.setKeysHeld(0); });
  performanceKeys.on("note", (e) => { if (e.kind !== "on") return; if (e.target === "drums") show.feed("drum", 1); else if (e.origin !== "generated") { show.feed("velocity", e.velocity / 127); show.feed("pitch", Math.max(0, Math.min(1, (e.pitch - 36) / 60))); } });
  performanceKeys.on("param", (e) => { if (e.target === "pk.bend") show.feed("bend", e.value); else if (e.target === "pk.mod") show.feed("mod", e.value); else if (e.target === "pk.arp.rate") show.feed("arp-rate", e.value); });
  let lastShowChord = "", lastShowKey = "";
  const showTimer = setInterval(() => { if (!show.isEnabled()) return; show.tick(); const st = smartPlay.state(); const ch = st.last?.chord ?? ""; if (ch && ch !== lastShowChord) { lastShowChord = ch; show.feed("chord-change", 1); } const k = musicalContext.get().keyLabel; if (k !== lastShowKey) { if (lastShowKey) show.feed("key-change", 1); lastShowKey = k; } }, 250);
  // Performance Keys Smart Play (WP3): read-only musical context from the decks' existing track intelligence. It never changes a deck.
  const keyCache = new Map<string, { at: number; key: string | null; conf: number | null; src: DeckMusicInput["keySource"] }>();
  const trackKey = (ref: string, fallback: string | null) => {
    const now = Date.now(), hit = keyCache.get(ref);
    if (hit && now - hit.at < 2000) return hit;
    let key: string | null = fallback, conf: number | null = null, src: DeckMusicInput["keySource"] = fallback ? "imported" : "unknown";
    try {
      const k = resolvedIntelligence.resolve(ref).key;
      if (k.value) { key = k.value; conf = typeof k.confidence === "number" ? k.confidence : null; src = k.origin === "user-approved" || k.origin === "legacy-set-override" ? "manual" : k.origin === "audio-analysis" ? "analysed" : k.origin === "imported" ? "imported" : "unknown"; }
    } catch { /* fall back to the track's own key text */ }
    const v = { at: now, key, conf, src }; keyCache.set(ref, v); if (keyCache.size > 64) keyCache.clear();
    return v;
  };
  const musicalContext = new MusicalContextService({
    deckCount: () => (workspace.get().deckMode === 4 ? 4 : 2), // only the decks the current layout actually has
    masterDeck: () => engine.getState().masterDeck,
    decks: () => engine.getState().decks.map((d, i): DeckMusicInput => {
      const ref = d.track?.ref ?? null, k = ref ? trackKey(ref, d.track?.key ?? null) : null;
      return { deck: i, loaded: !!d.track && d.status === "ready", playing: d.playing, audibleGain: d.track ? engine.channelRouting(i).outputGain : null, key: k?.key ?? null, keyConfidence: k?.conf ?? null, keySource: k?.src ?? "unknown", rate: d.rate, keylock: d.keylock, pitchShift: d.pitchShift, bpm: d.beatGrid?.bpm ?? d.track?.bpm ?? null, beatGridConfidence: d.beatGrid ? d.beatGrid.confidence : null };
    }),
    beatPosition: (i) => { const d = engine.getState().decks[i]; const g = d?.beatGrid; return d && g && g.bpm > 0 && d.status === "ready" ? (engine.getPosition(i) - g.firstBeat) / (60 / g.bpm) : null; },
  });
  const smartPlay = new SmartPlay(() => musicalContext.tick(), { get: () => { try { return localStorage.getItem(PK_SMART_KEY); } catch { return null; } }, set: (v) => { try { localStorage.setItem(PK_SMART_KEY, v); return true; } catch { return false; } } });
  performanceKeys.setSmartPlay(smartPlay);
  // Performance Keys beat engine (WP4): reads the followed deck's beat position and tempo (read-only), schedules ~60 ms ahead.
  const rhythm = new RhythmEngine({
    store: { get: () => { try { return localStorage.getItem(PK_RHYTHM_KEY); } catch { return null; } }, set: (v) => { try { localStorage.setItem(PK_RHYTHM_KEY, v); return true; } catch { return false; } } },
    clock: () => {
      const ctx = musicalContext.tick(), deck = ctx.deck;
      const d = deck === null ? undefined : engine.getState().decks[deck];
      const beats = musicalContext.beatOf(deck);
      return { beats, bpm: ctx.bpm, playing: !!d?.playing, reliable: beats !== null && ctx.bpm !== null && ctx.beatGridConfidence !== null && ctx.beatGridConfidence >= 0.5, deck };
    },
    play: (n) => performanceKeys.playGenerated(n),
    warn: (m) => log.warn("audio", m),
  });
  performanceKeys.setRhythm(rhythm);
  rhythm.start();
  const liveDeps: LiveDeps = {
    capture: () => { const { custom: _c, ...r } = rhythm.config(); void _c; const mk = musicalContext.getManualKey(); return { smart: smartPlay.config(), rhythm: r, instrument: presetLibrary.active().id, follow: musicalContext.getFollow(), manualKey: mk ? toCamelot(mk) : null, timing: musicalContext.getTiming() }; },
    apply: (s) => { smartPlay.update(s.smart); rhythm.update({ ...s.rhythm, custom: rhythm.config().custom }); performanceSound.selectPreset(s.instrument); musicalContext.setTiming(s.timing); musicalContext.setManualKey(s.manualKey); musicalContext.setFollow(s.follow.kind === "deck" && s.follow.deck >= (workspace.get().deckMode === 4 ? 4 : 2) ? { kind: "master" } : s.follow); },
  };
  const livePresets = new LivePresets(liveDeps, { get: () => { try { return localStorage.getItem(PK_LIVE_KEY); } catch { return null; } }, set: (v) => { try { localStorage.setItem(PK_LIVE_KEY, v); return true; } catch { return false; } } });
  // WP12/WP13: Performance Sessions and the portable resource registry.
  const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0";
  const SESSIONS_KEY = "dbdj.performancekeys.sessions.v1";
  const sessionHost = {
    capture: (): SessionState => { const live = liveDeps.capture(); const pr = presetLibrary.prefs; return { live, sampler: samplerLibrary.activeId(), zones: zones.activeId(), macros: [], wheelMacro, mix: { pan: pr.pan, routing: pr.routing, lowDb: pr.lowDb, highDb: pr.highDb, volume: performanceKeys.getParam("pk.volume") ?? 0.5 }, mappings: show.maps().filter((m) => m.enabled).map((m) => m.id), showEnabled: show.isEnabled(), launchpad: null }; },
    apply: (st: SessionState): string[] => {
      const w: string[] = [];
      try { liveDeps.apply(mergeLive(liveDeps.capture(), st.live)); } catch (e) { w.push(`Could not apply the playing setup: ${String(e)}`); }
      if (st.sampler !== null) { if (samplerLibrary.select(st.sampler)) performanceSound.refreshSampler(); else w.push("The sound set could not be selected."); }
      if (st.zones !== null && !zones.select(st.zones)) w.push("The keyboard profile could not be selected.");
      if (st.wheelMacro !== null) { if (wheelMacro && wheelMacro !== st.wheelMacro) macros.release(wheelMacro); wheelMacro = macros.get(st.wheelMacro) ? st.wheelMacro : null; try { if (wheelMacro) localStorage.setItem(PK_WHEEL_KEY, wheelMacro); else localStorage.removeItem(PK_WHEEL_KEY); } catch { /* ignore */ } }
      const m = st.mix; if (m.pan !== undefined) performanceSound.setPan(m.pan); if (m.lowDb !== undefined || m.highDb !== undefined) performanceSound.setTone(m.lowDb ?? presetLibrary.prefs.lowDb, m.highDb ?? presetLibrary.prefs.highDb); if (m.routing !== undefined) void performanceSound.setRouting(m.routing); if (m.volume !== undefined) performanceKeys.setParam("pk.volume", m.volume);
      if (st.mappings) for (const mp of show.maps()) { const want = st.mappings.includes(mp.id); if (mp.enabled !== want) show.updateMapping(mp.id, { enabled: want }); }
      if (st.showEnabled !== null && st.showEnabled !== show.isEnabled()) show.setEnabled(st.showEnabled);
      return w;
    },
    has: (r: ResRef): boolean => pkRegistry.has(r),
    releaseTransient: (): void => { performanceKeys.panic(); rhythm.stopAll(); },
    schedule: (q: "beat" | "bar", fn: () => void): void => { waitForBoundary(q, fn); },
  };
  const sessions = new SessionLibrary(sessionHost, lsStore(SESSIONS_KEY), (st) => { const id = st.live.rhythm?.patternId; return id && id.startsWith("user.") ? [id] : []; });
  const pkRegistry = new PkRegistry(makeAdapters({ presets: presetLibrary, sampler: samplerLibrary, rhythm, macros, zones, show, published, sessions }));
  const packs = new PackManager(pkRegistry, lsStore("dbdj.performancekeys.packs.v1"), indexedDbPackStore() ?? memoryPackStore(), APP_VERSION, () => performanceSound.refreshSampler());
  const pkBundles = {
    registry: pkRegistry,
    build: (roots: ResRef[], name: string, pack?: PackMeta): PkBundle => buildBundle(pkRegistry, roots, { name, appVersion: APP_VERSION, ...(pack ? { pack } : {}) }),
    parse: (text: string) => parseBundle(text),
    preview: (b: PkBundle): ImportPreview => previewImport(b, pkRegistry, APP_VERSION),
    apply: (b: PkBundle, o: ImportOptions): ImportResult => { const r = applyImport(b, pkRegistry, o); performanceSound.refreshSampler(); return r; },
  };
  // Only runs while Smart Play is in use: advances beat-timed chord progressions and delayed reference changes.
  const smartTimer = window.setInterval(() => {
    if (smartPlay.config().mode === "traditional" && !musicalContext.pendingChange()) return;
    const ctx = musicalContext.tick();
    smartPlay.tick(musicalContext.beatOf(ctx.deck));
  }, 100);
  mixer.register(samplerProvider({ getPadVolume: () => production.getState().padVolume, setPadVolume: (v) => production.setPadVolume(v), subscribe: (l) => production.subscribe(l), level: () => audio.getLevels().buses?.studio ?? null }));
  mixer.register(looperProvider({
    getOutput: () => looper.getOutput(),
    setOutput: (p) => looper.setOutput(p),
    onOutput: (l) => looper.onOutput(l),
    tracks: () => looper.session().tracks,
    setTrack: (id, patch) => looper.setTrack(id, patch, false),
    subscribe: (l) => production.subscribe(l),
    level: () => audio.getLevels().buses?.looper ?? null,
  }));
  mixer.register(keysProvider({ getVolume: () => performanceKeys.getParam("pk.volume") ?? 0.5, setVolume: (v) => performanceKeys.setParam("pk.volume", v), isMuted: () => performanceSound.getStatus().muted, setMuted: (m) => performanceSound.setMuted(m), subscribe: (l) => { const a = performanceKeys.on("param", l); const b = performanceSound.on("change", l); return () => { a(); b(); }; }, level: () => audio.getLevels().buses?.keys ?? null }));
  mixer.register(vocalProvider({ getState: () => vocal.getState(), setSettings: (p) => vocal.setSettings(p), subscribe: (l) => vocal.subscribe(l) }));
  registerMixerBusActions(bus, mixer, (msg) => log.warn("mixer", msg));
  const meters = new MeterBank((id) => mixer.level(id));
  const pkPads = createPkPadControl({
    virtualNote: (down, n, v) => performanceKeys.virtualNote(down, n, v), playDrum: (pitch) => performanceKeys.playGenerated({ target: "drums", pitches: [pitch], velocity: 100, delayMs: 0, durMs: 120, tag: "launchpad" }), panic: () => performanceKeys.panic(),
    smart: smartPlay as never, rhythm: rhythm as never, styles: () => STYLES.map((s) => ({ id: s.id, name: s.name })),
    sampler: { active: () => samplerLibrary.active(), sampleName: (id) => (id ? samplerLibrary.listSamples().find((x) => x.id === id)?.name ?? "Sample" : "Sample") },
    sessions, instruments: { all: () => presetLibrary.all(), activeId: () => presetLibrary.active().id, select: (id) => performanceSound.selectPreset(id) }, macros,
  });
  const launchpad = new LaunchpadPerformance({ host: createPerformanceHost({ keys: pkPads, bus, engine, production, workspace, stems: stemPerformance, mixer, meters, laser: laserPerformance, visuals: createVisualControl(layerStudio, vdjStudio), unified: createUnifiedPadControl(unified, layerStudio, lightingPerformance), fxOwner: (u) => (autoDJ.echoUnit() === u ? `Auto DJ's Echo Out is using FX${u + 1} (it restores the unit afterwards)` : null), lighting: lightingPerformance, intel: intelligentLighting, show: showStudio, dj: djLighting, autoDj: autoDJ }), log });
  virtualStage.intel = intelligentLighting;
  const pixelStudio = new PixelStudio((frame, owner) => launchpad.setPixelDisplay(frame, owner === "editor" ? "hybrid" : "dedicated"));
  lighting.on("tick", () => {
    const preset = pixelStudio.reactivePreset();
    const f = intelligentLighting.analysis.frame;
    if (!preset || !f) return;
    const bands = Object.values(f.bands).map((band) => band.level);
    pixelStudio.updateReactive(preset === "beat" ? [f.timing.beatCrossed ? 1 : 0] : preset === "energy" ? [f.energy.smoothed] : preset === "vu" ? [f.level] : bands);
  });
  const lightingAcademy = new LightingAcademy();
  const launchpadDriver = new LaunchpadMk2Driver(launchpad, log);
  const controllers = new ControllerManager({ bus, feedback: engine, log, mappings: [buildDdjSbMapping()], layers, takeover, drivers: [launchpadDriver, new PerformanceKeysDriver(performanceKeys)] });
  reapplyKeyboardPorts = () => controllers.reapplyPorts();
  midiHost.bind(controllers);
  // A pad on a relayed controller can never arm output (arming is a deliberate decision on this computer).
  if (lightingPerformance) lightingPerformance.armGuard = () => (midiHost.relayedPadsAttached() ? "Output can only be armed from this computer while a Desktop Remote has a controller connected" : null);
  // MIDI keyboards and drum controllers without a DJ mapping play the Sampler pads / chromatic instrument.
  controllers.on("monitor", (entry) => { if (!entry.mapping && entry.message.deviceId !== "simulator") production.handleSamplerMidi(entry.message); });
  // No jog wheel left to drive it: a live Adjust Loop Out would otherwise get stuck showing its indicator.
  // Device-driver controllers (the Launchpad) have no jog wheel, so they don't count.
  controllers.on("controllers", (list) => { if (!list.some((c) => c.connected && !c.driverId)) engine.exitAllLoopOutAdjust(); });
  let keymapOverrides = load<KeymapOverrides>(KEYMAP_KEY, {});
  const keyboard = new KeyboardShortcuts(bus, applyKeymapOverrides(DEFAULT_KEYMAP, keymapOverrides));
  const pressed = (fn: () => void) => (v: number) => { if (v > 0) fn(); };
  const asyncPressed = (fn: () => Promise<unknown>) => (v: number) => { if (v > 0) void fn(); };
  for (let i = 0; i < 64; i++) bus.handle(`pixel.cell.${i}`, pressed(() => pixelStudio.togglePixel(i)));
  bus.handle("pixel.clear", pressed(() => pixelStudio.clear()));
  bus.handle("pixel.undo", pressed(() => pixelStudio.undoEdit()));
  bus.handle("pixel.redo", pressed(() => pixelStudio.redoEdit()));
  bus.handle("pixel.save", pressed(() => pixelStudio.saveArtwork(`Launchpad art ${new Date().toLocaleTimeString()}`)));
  bus.handle("pixel.exit", pressed(() => pixelStudio.setOwner("off")));
  bus.handle("pixel.stop", pressed(() => pixelStudio.stop(true)));
  for (const preset of ["spectrum", "vu", "beat", "energy"] as const) bus.handle(`pixel.preset.${preset}`, pressed(() => {
    const f = intelligentLighting.analysis.frame; const bands = f ? Object.values(f.bands).map((b) => b.level) : [];
    pixelStudio.reactive(preset, preset === "beat" ? [f?.timing.beatCrossed ? 1 : 0] : preset === "energy" ? [f?.energy.smoothed ?? 0] : preset === "vu" ? [f?.level ?? 0] : bands);
  }));
  bus.handle("pixel.animation.play", pressed(() => { const a = pixelStudio.snapshot().animations[0]; if (a) pixelStudio.play(a.id, scheduler.masterTiming()?.bpm ?? 120); }));
  bus.handle("pixel.animation.pause", pressed(() => pixelStudio.pause()));
  bus.handle("pixel.animation.stop", pressed(() => pixelStudio.stop(true)));
  bus.handle("pixel.animation.new", pressed(() => pixelStudio.createAnimation("Launchpad animation")));
  bus.handle("pixel.animation.frame.add", pressed(() => { const a = pixelStudio.snapshot().animations[0]; if (!a) return; a.frames.push({ pixels: Array(64).fill("#000000"), durationMs: 125, brightness: 1, transition: "cut" }); pixelStudio.updateAnimation(a); }));
  bus.handle("pixel.animation.frame.duplicate", pressed(() => { const a = pixelStudio.snapshot().animations[0]; const frame = a?.frames.at(-1); if (!a || !frame) return; a.frames.push(structuredClone(frame)); pixelStudio.updateAnimation(a); }));
  bus.handle("pixel.animation.frame.delete", pressed(() => { const a = pixelStudio.snapshot().animations[0]; if (!a || a.frames.length <= 1) return; a.frames.pop(); pixelStudio.updateAnimation(a); }));
  for (const view of ["perspective", "top", "front", "side"] as const) bus.handle(`stage.view.${view}`, pressed(() => virtualStage.setView(view)));
  for (const mode of ["design", "preview", "rehearsal", "live", "replay"] as const) bus.handle(`stage.mode.${mode}`, pressed(() => virtualStage.setMode(mode)));
  bus.handle("mixrec.record", asyncPressed(() => mixRecorder.start()));
  bus.handle("mixrec.pause", pressed(() => mixRecorder.pause()));
  bus.handle("mixrec.resume", pressed(() => mixRecorder.resume()));
  bus.handle("mixrec.stop", asyncPressed(() => mixRecorder.stop()));
  bus.handle("performance.replay", pressed(() => { const s = combinedRecorder.sessions()[0]; if (s) combinedRecorder.replay(s.id); }));
  bus.handle("performance.pause", pressed(() => combinedRecorder.pauseReplay()));
  bus.handle("performance.stop", pressed(() => combinedRecorder.stopReplay()));
  bus.handle("workspace.bottomPanel.toggle", pressed(() => window.dispatchEvent(new CustomEvent("dbdj:toggle-bottom-panel"))));
  bus.handle("workspace.deckMode.toggle", pressed(() => workspace.toggleDeckMode()));
  bus.handle("workspace.deckMode.2", pressed(() => workspace.setDeckMode(2)));
  bus.handle("workspace.deckMode.4", pressed(() => workspace.setDeckMode(4)));
  for (let d = 0; d < DECK_COUNT; d++) {
    bus.handle(`workspace.focus.deck${d + 1}`, pressed(() => {
      workspace.focus(d);
      // Opt-in only: on-screen focus never moves the hardware unless "Controller follows deck focus" is on.
      if (layers.getSettings().hardwareFollowsFocus) layers.set(DeckLayers.sideOf(d), d);
    }));
  }
  registerLayerActions(bus, layers, () => log.info("controllers", "Deck layers switch decks in 4 DECK mode"));
  bus.handle("browser.load.focused", pressed(() => bus.send(`browser.load.deck${workspace.get().focusedDeck + 1}`, 1, "system")));
  const streaming = new StreamingStore(platform.streaming, log);
  const spotifyPlayback = new SpotifyPlaybackAdapter(async (url) => { platform.openExternal(url); });
  const spotifySession = new SpotifySessionCoordinator(
    spotifyPlayback,
    new RecordingSourceAdapter({ providerAuthorized: false, processCaptureAvailable: false, silentRouting: false, reason: "Spotify playback is not authorization to record. No authorized Spotify recording adapter is configured." }),
    browserSpotifySessionStore(localStorage),
  );
  streaming.on("change", (state) => spotifyPlayback.setConnected(!!state.spotify.status?.connected));
  const matching = new MatchingService({ engine, log, library, storage: platform.mappingStorage, remoteSources: [new AudiusSource(audiusClient)] });
  // "Available" only after a real API request succeeds.
  void audiusStore.testConnection().then(() => matching.notifySourcesChanged());

  /** Read embedded tags (ISRC, duration, BPM, key) in the background and persist them. */
  let tagQueue: string[] = [];
  let tagging = false;
  const enrichTags = async (refs: string[]) => {
    tagQueue.push(...refs);
    if (tagging) return;
    tagging = true;
    let done = 0;
    let withIsrc = 0;
    try {
      while (tagQueue.length) {
        const batch = tagQueue.splice(0, 25);
        let results;
        try {
          results = await platform.readTags(batch);
        } catch (err) {
          log.warn("library", `Couldn't read tags: ${String(err)}`);
          continue;
        }
        const updated: TrackInfo[] = [];
        for (const r of results) {
          const t = library.getByRef(r.ref);
          if (!t) continue;
          const u = applyTags(t, r);
          if (u.isrc) withIsrc++;
          updated.push(u);
        }
        library.patchTracks(updated);
        await platform.library?.save(updated).catch((err) => log.warn("library", `Library database: ${String(err)}`));
        analysis.queueTracks(updated);
        done += updated.length;
      }
    } finally {
      tagging = false;
    }
    if (done) log.info("library", `Read tags for ${done} track(s) (${withIsrc} with ISRC)`);
  };

  // Restore the persisted library (desktop), then fill in any tags not read yet.
  const libraryReady = platform.library ? platform.library
      .load()
      .then((tracks) => {
        if (tracks.length === 0) return;
        const merged = [...tracks, ...library.getState().tracks.filter((t) => !tracks.some((x) => x.ref === t.ref))];
        void preparation.ready.then(() => {
          const decorated = merged.map((t) => preparation.decorate(t));
          library.hydrate(decorated);
          analysis.queueTracks(decorated.filter((t) => !t.prepared && !t.unavailableReason));
        });
        library.hydrate(merged);
        log.info("library", `Loaded ${tracks.length} track(s) from your library database`);
        const pending = tracks.filter((t) => !t.unavailableReason && (!t.tagsRead || !t.artworkRead)).map((t) => t.ref);
        if (pending.length) void enrichTags(pending);
      })
      .catch((err) => log.warn("library", `Library database unavailable: ${String(err)}`)) : Promise.resolve();
  library.on("change", ({ tracks }) => engine.refreshTrackMetadata(tracks));
  preparation.on("record", (record) => {
    const changed = library.getState().tracks.filter((t) => record.refs.includes(t.ref)).map((t) => preparation.decorate(t));
    if (!changed.length) return;
    library.patchTracks(changed);
    void platform.library?.save(changed).catch((err) => log.warn("library", `Library database: ${String(err)}`));
  });

  // Spotify → Local: Spotify supplies playlist + metadata; audio is always a validated local file.
  const acquire = desktop?.acquire ?? null;
  const downloader: Downloader | null = acquire
    ? {
        download: async (c, onProgress, signal) => {
          const id = `dl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
          const off = acquire.onProgress((x, p) => x === id && onProgress(p));
          const onAbort = () => void acquire.cancelDownload(id);
          signal.addEventListener("abort", onAbort, { once: true });
          try {
            return await acquire.download({ ...c, id, toleranceS: spotifyLocal.getState().match.durationToleranceS });
          } finally {
            off();
            signal.removeEventListener("abort", onAbort);
          }
        },
      }
    : null;
  const checkFile = async (ref: string, opts: { decode: boolean }): Promise<FileCheck> => {
    try {
      let quality: FileCheck["quality"];
      if (acquire) {
        const p = await acquire.probe(ref);
        if (!p.ok) return { ok: false, error: p.error };
        quality = p.quality;
      }
      if (opts.decode) {
        // Full decode (off the audio thread, one file at a time) proves the engine can play it.
        const bytes = await platform.readAudio(ref);
        if (!bytes.byteLength) return { ok: false, error: "File is empty" };
        const size = bytes.byteLength;
        const decoded = await audio.decode(bytes);
        quality = {
          codec: quality?.codec ?? null,
          container: quality?.container ?? null,
          bitrateKbps: quality?.bitrateKbps ?? null,
          lossless: quality?.lossless ?? null,
          sampleRate: quality?.sampleRate ?? decoded.sampleRate,
          channels: quality?.channels ?? decoded.channels,
          sizeBytes: quality?.sizeBytes ?? size,
          durationMs: Math.round(decoded.duration * 1000),
        };
      }
      return { ok: true, quality };
    } catch (err) {
      return { ok: false, error: `Couldn't decode the audio: ${err instanceof Error ? err.message : String(err)}` };
    }
  };
  const spotifyLocal = new SpotifyLocalService({
    metadata: platform.streaming?.spotifySource ? { resolve: (ref) => platform.streaming!.spotifySource!(ref) } : null,
    library,
    playlists,
    resolver: matching.resolver,
    addFiles: (refs) => addFiles(refs),
    checkFile,
    analysis,
    autoDJ,
    engine,
    providers: [
      new AudiusAcquisition(audiusClient),
      new SpotDLAcquisition(acquire?.toolStatus ? (force) => acquire.toolStatus!("spotdl", force) : null),
      ...informationalProviders(),
    ],
    downloader,
    persistence: platform.importJobs,
    log,
    desktop: acquire,
    pickFiles: () => platform.pickAudioFiles(),
    freshIndex: () => matching.flushIndex(),
    storage: (() => { try { return localStorage; } catch { return null; } })(),
  });
  void libraryReady.then(() => spotifyLocal.load());

  bus.on("failed", ({ cmd, error }) => log.error("engine", `Action ${cmd.action} failed: ${String(error)}`));
  // Headphone CUE only reaches headphones with 4-channel routing (e.g. the DDJ-SB sound card: master 1/2, phones 3/4).
  let warnedNoCue = false;
  bus.on("dispatched", (cmd) => {
    if (warnedNoCue || cmd.value <= 0 || !/^mixer\.channel\d+\.cue$/.test(cmd.action)) return;
    const st = audio.getStatus();
    if (st.routing === "quad") return;
    warnedNoCue = true;
    log.warn(
      "audio",
      st.maxOutputChannels >= 4
        ? "Headphone CUE is on, but audio is routed as stereo — set Settings → Audio → Routing to “4 channels” (DDJ-SB: master 1/2, headphones 3/4) and Apply."
        : `Headphone CUE needs a 4-channel output such as the DDJ-SB sound card. The current output has ${st.maxOutputChannels || 2} channels — choose the DDJ-SB in Settings → Audio, set Routing to “4 channels” and Apply.`,
    );
  });
  audio.on((e) => {
    if (e.type === "error") log.error("audio", e.message);
  });

  // Resilience: surface UI errors in the log; they never reach the audio thread.
  window.addEventListener("error", (e) => log.error("ui", e.message));
  window.addEventListener("unhandledrejection", (e) => log.error("ui", `Unhandled: ${String(e.reason)}`));
  window.addEventListener("beforeunload", () => { window.clearInterval(smartTimer); clearInterval(macroTimer); clearInterval(markTimer); clearInterval(showTimer); show.reset(); if (keysAudio.state().state === "recording") void keysAudio.stop(); macros.panic(); rhythm.dispose(); performanceKeys.shutdown(); controllers.shutdown(); });
  const kvOf = (key: string) => ({ get: () => { try { return localStorage.getItem(key); } catch { return null; } }, set: (v: string) => { try { localStorage.setItem(key, v); } catch { /* ignore */ } } });
  const live = new LiveService({
    events, env: () => events.env(), collections: () => collections.getState().collections, tagInfo: (id) => trackIntelligence.getState().tags.find((t) => t.id === id),
    // Read-only snapshot of the decks: loaded track, playing, the engine's own audible routing (fader × crossfader × mute × master) and effective tempo.
    decks: () => { const s = engine.getState(), master = faderToGain(s.mixer.masterLevel); return s.decks.map((d, i) => ({ deck: i, ref: d.track?.ref ?? null, playing: !!d.playing && !!d.track, outputGain: engine.channelRouting(i).outputGain * master, bpm: d.track ? (engine.getBpm(i) || null) : null, key: d.track?.camelot ?? d.track?.key ?? null, positionSec: engine.getPosition(i) })); },
    autoDjRunning: () => autoDJ.getState().status !== "OFF",
  }, kvOf("dbdj.live.session.v1"), kvOf("dbdj.live.prefs.v1"));
  // WP9: the live session's stage is the authoritative stage clock; EventVisuals follows it only when the operator has switched following on.
  let lastVisualStage: string | null = null;
  live.on("change", () => { const s = live.session; if (s && s.endedAt == null) { eventVisuals.onStageClock(s.eventId, s.stageId); unified?.onStage(s.eventId, s.stageId); if (s.stageId !== lastVisualStage) { if (lastVisualStage !== null) layerStudio.triggerAnims("stage"); lastVisualStage = s.stageId; } } });
  // The session refers to an event by id, so it can only be validated once the event documents have loaded.
  void eventsLoaded.then(() => live.load()).catch(() => live.load());
  // Library write-behind is lowest priority while anything is playing: smaller batches with pauses between them.
  const anyPlaying = () => engine.getState().decks.some((d) => d.playing);
  assistant.suggestions.drainBatch = () => (anyPlaying() ? 10 : 100); assistant.suggestions.drainDelay = () => (anyPlaying() ? 60 : 0);
  // One second is plenty for meaningful-play detection and costs nothing while no session runs.
  const liveTimer = window.setInterval(() => { if (!document.hidden) live.tick(); }, 1000);
  window.addEventListener("beforeunload", () => { window.clearInterval(liveTimer); if (planningIndexTimer) clearTimeout(planningIndexTimer); planningIndex.dispose(); live.flush(); autoDJ.dispose(); spotifyLocal.flush(); setStudio.flushSave(); void sets.flush(); void eventPlans.flush(); void eventOptimisation.flush(); void legacyIntelligence.flush(); transitionLab.stop(); drums.dispose(); tracer.dispose(); for (const s of [preparedTransitions, transitionPresets, groupDocs, journeyDocs]) void s.flush(); void playlists.flush(); void preparation.flush(); void collections.flush(); void trackIntelligence.flush(); void assistant.suggestions.flush(); void events.flush(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) { void playlists.flush(); void preparation.flush(); void collections.flush(); void trackIntelligence.flush(); void assistant.suggestions.flush(); void events.flush(); } });

  log.info("app", `Donkey Billabong DJ starting (${platform.kind} mode, ${platform.os})`);
  // Opening the output device can block this thread for seconds (the AudioContext constructor is synchronous),
  // so it waits for the first paint: the window shows the UI instead of staying black while CoreAudio opens.
  const startAudio = () => void audio.start().then(
    () => {
      const s = audio.getStatus();
      log.info("audio", `Audio running: ${s.sampleRate} Hz, base latency ${(s.baseLatency * 1000).toFixed(1)} ms, output latency ${(s.outputLatency * 1000).toFixed(1)} ms`);
    },
    () => undefined,
  );
  {
    let started = false;
    const once = () => { if (started) return; started = true; startAudio(); };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(once, 0));
    setTimeout(once, 750); // a hidden window never paints: don't wait for it
  }
  void controllers.init();
  keyboard.attach(window);
  // Sync phase lock (and other time-based engine work) runs off the UI frame loop.
  setInterval(() => { engine.tick(); autoDJ.tick(); liveMashup.tick(); practice.tick(); }, 40);

  const files = new LibraryFiles({
    ops: platform.libraryFiles ?? null,
    tracks: () => library.getState().tracks,
    has: (ref) => !!library.getByRef(ref),
    known: (ref) => { const p = preparation.forRef(ref); return { size: p?.fileSize ?? null, contentId: p?.trackId ?? null }; },
    readAudio: (ref) => platform.readAudio(ref),
    blocked: () => engine.getState().decks.some((d) => d.playing) ? "Stop the decks first." : analysis.getState().busy ? "Wait for track analysis to finish first." : null,
    flush: () => Promise.all([playlists.flush(), collections.flush(), preparation.flush(), trackIntelligence.flush(), events.flush()]),
    reload: () => window.location.reload(),
    warn: (message) => log.warn("library", message),
    storage: (() => { try { return localStorage; } catch { return null; } })(),
  });

  const built: App = {
    bus,
    service,
    log,
    audio,
    engine,
    controllers,
    performanceKeys,
    performanceSound,
    musicalContext,
    smartPlay,
    rhythm,
    livePresets,
    samplerLibrary,
    zones,
    recorder,
    keysAudio,
    sessions,
    packs,
    pkBundles,
    published,
    openTakeInStudio,
    readKeysRecording,
    publishToKeys,
    loadPublishedResource,
    show,
    macros,
    wheelMacro: { get: () => wheelMacro, set: (id) => { if (wheelMacro && wheelMacro !== id) macros.release(wheelMacro); wheelMacro = id && macros.get(id) ? id : null; try { if (wheelMacro) localStorage.setItem(PK_WHEEL_KEY, wheelMacro); else localStorage.removeItem(PK_WHEEL_KEY); } catch { /* ignore */ } } },
    captureSample,
    stemCaptureStatus,
    launchpad,
    scheduler,
    stemPerformance,
    mixer,
    meters,
    library,
    playlists,
    collections,
    trackIntelligence,
    resolvedIntelligence,
    legacyIntelligence,
    remote,
    assistant,
    events,
    eventPlans,
    planningIndex,
    eventOptimisation,
    live,
    autoDJ,
    analysis,
    preparation,
    liveMashup,
    practice,
    stems,
    lighting,
    lightingPerformance,
    intelligentLighting,
    sharedAnalysis,
    vdjAudio,
    mappingMusic,
    vdjStudio,
    layerStudio,
    karaoke,
    eventVisuals,
    unified, programFeed,
    showStudio,
    djLighting,
    resetLighting,
    combinedRecorder,
    mixRecorder,
    virtualStage,
    pixelStudio,
    lightingAcademy,
    transitions,
    training,
    keyboard,
    platform,
    streaming,
    matching,
    spotifyLocal,
    spotifySession,
    audius: audiusStore,
    browser,
    production,
    vocal,
    pitch,
    looper,
    drums,
    tracer,
    laserStudio,
    laserEffects,
    laserShows,
    laserRehearsal,
    laserDeckSync,
    laserPerformance,
    coach,
    teachLoop,
    preview,
    setStudio,
    packages,
    libraryIntel,
    sets,
    autoCue,
    transitionLab,
    beatGrid,
    blendGroups,
    preparedTransitions,
    setRating: async (ref, rating) => {
      const t = library.setRating(ref, rating);
      if (t) await platform.library?.save([t]).catch((err) => log.warn("library", `Library database: ${String(err)}`));
    },
    removeDuplicateTrack: async (removeRef, keepRef, moveFile) => {
      const refuse = (error: string) => ({ ok: false, error, crates: 0, playlists: 0 });
      if (removeRef === keepRef || !library.getByRef(removeRef) || !library.getByRef(keepRef)) return refuse("Those tracks are no longer in the library.");
      if (moveFile) {
        if (engine.getState().decks.some((d) => d.track?.ref === removeRef)) return refuse("That copy is loaded on a deck. Unload it first.");
        const moved = await platform.moveToDelete?.(removeRef, keepRef) ?? { ok: false, error: "Moving files is only available in the desktop app." };
        if (!moved.ok) return refuse(moved.error ?? "Couldn't move the file.");
      }
      const crates = collections.replaceTrack(removeRef, keepRef), lists = playlists.replaceTrack(removeRef, keepRef);
      library.removeTracks([removeRef]);
      await platform.library?.remove([removeRef]).catch((err) => log.warn("library", `Library database: ${String(err)}`));
      return { ok: true, crates, playlists: lists };
    },
    updateTrackMetadata: async (ref, patch) => {
      if (!platform.writeTags) return { ok: false, error: "Editing tags is only available in the desktop app." };
      const result = await platform.writeTags(ref, patch);
      if (!result.ok) return result;
      const t = library.getByRef(ref);
      if (t) {
        const updated: TrackInfo = {
          ...t,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.artist !== undefined ? { artist: patch.artist } : {}),
          ...(patch.album !== undefined ? { album: patch.album } : {}),
          ...(patch.genre !== undefined ? { genre: patch.genre || undefined } : {}),
          ...(patch.year !== undefined ? { year: patch.year ?? undefined } : {}),
          ...(result.artworkUrl !== undefined ? { artworkUrl: result.artworkUrl ?? undefined } : {}),
        };
        library.patchTracks([updated]);
        await platform.library?.save([updated]).catch((err) => log.warn("library", `Library database: ${String(err)}`));
      }
      return result;
    },
    // Only music you add yourself follows the home-folder choice; downloads and imports keep the paths they recorded.
    addFiles: async (refs, loadIntoDeck) => { await libraryReady; await files.intake(refs); return addFiles(refs, loadIntoDeck); },
    files,
    saveAudioConfig: (c) => save(AUDIO_KEY, c),
    saveEngineSettings: (s) => {
      engine.updateSettings(s);
      save(ENGINE_KEY, engine.getSettings());
      if ("cueSource" in s) void refreshLoadedCueSources();
    },
    saveSuggestedCuesToEmbedded,
    regenerateSuggestedCues,
    workspace,
    saveControllerPrefs: (p) => {
      if (p.layers) layers.updateSettings(p.layers);
      if (p.takeover) takeover.updateSettings(p.takeover);
      save(CONTROLLER_PREFS_KEY, { layers: layers.getSettings(), takeover: takeover.getSettings() });
    },
    performancePrefs: () => perfPrefs,
    savePerformancePrefs: (p) => {
      perfPrefs = { ...perfPrefs, ...p };
      audio.setClipGuard(perfPrefs.clipGuard);
      save(PERFORMANCE_KEY, perfPrefs);
    },
    rebindShortcut: (action, binding) => {
      keymapOverrides = { ...keymapOverrides, [action]: binding };
      keyboard.setKeymap(applyKeymapOverrides(DEFAULT_KEYMAP, keymapOverrides));
      save(KEYMAP_KEY, keymapOverrides);
    },
    resetShortcuts: () => {
      keymapOverrides = {};
      keyboard.setKeymap(DEFAULT_KEYMAP);
      save(KEYMAP_KEY, keymapOverrides);
    },
  };
  appRef = built;
  return built;

  async function addFiles(refs: AudioFileRef[], loadIntoDeck?: number): Promise<number> {
    await libraryReady;
    const restored = refs.map((r) => library.getByRef(r.ref)).filter((t): t is TrackInfo => !!t).map((t) => ({ ...t, unavailableReason: undefined }));
    library.patchTracks(restored);
    if (restored.length) {
      await platform.library?.save(restored).catch((err) => log.warn("library", String(err)));
      void enrichTags(restored.filter((t) => !t.tagsRead || !t.artworkRead).map((t) => t.ref));
      analysis.queueTracks(restored);
    }
    const added = library.addFiles(refs);
    if (refs.length === 0) {
      log.warn("library", "No supported audio files found (MP3, WAV, M4A/AAC, FLAC, OGG, AIFF).");
      return 0;
    }
    const n = added.length;
    if (n > 0) {
      log.info("library", `Added ${n} track(s) to the library`);
      await platform.library?.save(added).catch((err) => log.warn("library", `Library database: ${String(err)}`));
      void enrichTags(added.map((t) => t.ref));
      analysis.queueTracks(added);
    }
    if (loadIntoDeck !== undefined) {
      const t = library.getByRef(refs[0].ref);
      if (t) await engine.loadTrack(loadIntoDeck, t);
    }
    return n;
  }

  /** Re-populate hot cue pads for every already-loaded local deck after its cue source setting changes. */
  async function refreshLoadedCueSources(): Promise<void> {
    for (const d of engine.getState().decks) {
      if (d.status !== "ready" || !d.track || d.track.source !== "local") continue;
      const mode = cueSourceFor(engine.getSettings(), d.index);
      const trackId = d.track.trackId;
      if (!trackId) continue;
      if (mode === "suggested") {
        const record = preparation.get(trackId);
        if (record) { const f = preparation.fields(record, d.duration); engine.refreshPreparation(trackId, { hotcues: f.hotcues, cueDetails: f.cueDetails }); }
        continue;
      }
      if (!platform.embeddedCues) continue;
      const result = await platform.embeddedCues.read(d.track.ref);
      if (!result.ok) { log.warn("cues", `Couldn't read embedded hot cues for "${d.track.title}": ${result.error ?? "unknown error"}`); continue; }
      engine.refreshPreparation(trackId, toDeckFields(result.supported ? result.cues : [], d.duration));
    }
  }

  /** Overwrites a deck's loaded track's embedded hot cues with its currently suggested ones (from the preparation database). */
  async function saveSuggestedCuesToEmbedded(deck: number): Promise<void> {
    const d = engine.getState().decks[deck];
    if (!d.track || d.track.source !== "local" || !d.track.trackId) { log.warn("cues", "No local track loaded to save cues from."); return; }
    if (!platform.embeddedCues) { log.warn("cues", "Embedded hot cues are only available in the desktop app."); return; }
    const record = preparation.get(d.track.trackId);
    const cues: EmbeddedCue[] = (record?.cues ?? [])
      .filter((c) => c.type === "hotcue")
      .map((c) => ({ slot: c.slot, timestamp: c.timestamp, name: c.name, colour: c.colour }));
    const r = await platform.embeddedCues.write(d.track.ref, cues);
    if (!r.ok) { log.warn("cues", `Couldn't save suggested cues into "${d.track.title}": ${r.error ?? "unknown error"}`); return; }
    log.info("cues", `Saved ${cues.length} suggested hot cue(s) into "${d.track.title}"'s file tag.`);
    if (cueSourceFor(engine.getSettings(), deck) === "embedded") void refreshLoadedCueSources();
  }

  /** Forces a fresh analysis and regenerates a deck's auto-suggested hot cues from it, never touching a cue the user placed or edited. */
  async function regenerateSuggestedCues(deck: number): Promise<void> {
    const d = engine.getState().decks[deck];
    if (!d.track || d.track.source !== "local") { log.warn("cues", "No local track loaded to regenerate cues for."); return; }
    try {
      await analysis.analyseOne(d.track, () => undefined, true, true);
      log.info("cues", `Regenerated suggested hot cues for "${d.track.title}".`);
    } catch (err) {
      log.warn("cues", `Couldn't regenerate suggested cues for "${d.track.title}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
