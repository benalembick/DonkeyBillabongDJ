/**
 * Client-mode application factory (Desktop Remote). It builds the object the existing desktop components read from
 * `useApp()`, but nothing in it is an engine: no audio output, no decoding, no database, no library, no controllers.
 *
 *   engine / bus / audio / analysis / autoDJ  mirrors of the master (src/distributed/live/client.ts)
 *   workspace                                  this computer's own layout preferences (deck mode follows the master)
 *   everything else the live components touch   small explicit stand-ins that tell the operator what is not remote yet
 *
 * Anything not named here resolves to a "ghost": a callable, chainable no-op that is logged once. A component that
 * reaches for a service a remote does not have therefore shows nothing instead of crashing the console, and the touch is
 * visible in the log so it can be turned into a real feature (or a clear message) later.
 */
import { EventLog } from "../core/log";
import type { App } from "./createApp";
import type { DistBridge } from "../distributed/bridge";
import { IpcAdapter } from "../distributed/ipcAdapter";
import { createRemoteLive, type RemoteLive } from "../distributed/live/client";
import type { DesktopOps } from "../distributed/live/ops";
import { DeckLayers, DEFAULT_LAYER_SETTINGS } from "../controllers/layers";
import { WorkspaceStore, type DeckMode } from "../workspace/WorkspaceStore";

const NOT_YET = "This is not available on a remote computer yet.";

/** A callable, chainable placeholder for a service a remote does not have. Never throws, never returns data. */
export function ghost(path: string, seen: Set<string>, log: (p: string) => void): unknown {
  const target = function () { /* callable */ };
  return new Proxy(target, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === "then" || k === "toJSON" || typeof k === "symbol") return undefined;
      return ghost(`${path}.${k}`, seen, log);
    },
    apply() { if (!seen.has(path)) { seen.add(path); log(path); } return ghost(`${path}()`, seen, log); },
  });
}

/** Layout preferences live on this computer under their own key, so a remote never disturbs the standalone layout. */
class RemoteStorage { getItem(k: string) { try { return localStorage.getItem(`dbdj.remote.${k}`); } catch { return null; } } setItem(k: string, v: string) { try { localStorage.setItem(`dbdj.remote.${k}`, v); } catch { /* best effort */ } } }

/** Deck mode is the master's: a request to change it is a registered (and confirmed) command, applied here when the master's state arrives. */
export class RemoteWorkspaceStore extends WorkspaceStore {
  constructor(private ask: (mode: DeckMode) => void) { super(new RemoteStorage()); }
  override setDeckMode(mode: DeckMode): void { if (mode !== this.get().deckMode) this.ask(mode); }
  applyMaster(mode: DeckMode): void { super.setDeckMode(mode); }
}

export interface RemoteAppBundle { app: App; live: RemoteLive; service: IpcAdapter<DesktopOps>; log: EventLog; dispose(): void; touched(): string[] }

export function createRemoteApp(bridge: DistBridge): RemoteAppBundle {
  const log = new EventLog();
  const service = new IpcAdapter<DesktopOps>(bridge);
  const live = createRemoteLive(service);
  const seen = new Set<string>();
  const workspace = new RemoteWorkspaceStore((mode) => {
    if (!live.link.isLive()) { live.link.notify("warn", "Not connected to the master: controls are off until it reconnects."); return; }
    void Promise.resolve(live.link.confirmer(`Switch the master to ${mode} DECK mode? This changes the master's screen layout; playback is not affected.`)).then((ok) => {
      if (ok) service.command("workspace.setDeckMode", { mode }, { confirm: true }).catch((e) => live.link.explain(e, "Deck mode"));
    });
  });
  const off = live.engine.on("state", () => { const n = live.engine.deckCount(); if (n === 2 || n === 4) workspace.applyMaster(n); });
  const sync = () => { const n = live.engine.deckCount(); if (live.engine.hasState() && workspace.get().deckMode !== n) workspace.applyMaster(n as DeckMode); };
  sync();

  const notYet = (what: string) => () => { live.link.notify("info", `${what}: ${NOT_YET}`); };
  const base: Record<string, unknown> = {
    platform: { kind: "desktop", pickAudioFiles: async () => { live.link.notify("info", "Load tracks from the master's library with the Find tracks panel."); return []; }, refsFromDrop: async () => { live.link.notify("info", "Files on this computer are not loaded into the master. Use Find tracks."); return []; }, embeddedCues: false },
    remote: { live, service, bridge },
    // Lighting: a READ-ONLY mirror (no arm / blackout / DMX methods exist on it) and this computer's own Virtual Stage.
    lighting: new Proxy(live.lighting as unknown as Record<string, unknown>, { get: (t, k) => (typeof k === "symbol" || k in t ? (t[k as string] as unknown) : ghost(`lighting.${String(k)}`, seen, (p) => log.add("debug", "remote", `A component used "${p}", which a Desktop Remote does not have.`))) }),
    virtualStage: live.stage,
    service, engine: live.engine, bus: live.bus, audio: live.audio, analysis: live.analysis, autoDJ: live.autoDJ, workspace, log,
    keyboard: { bindingFor: () => null, on: () => () => undefined },
    controllers: { layers: new DeckLayers({ ...DEFAULT_LAYER_SETTINGS }), takeover: undefined, getControllers: () => [] },
    matching: { loadToDeck: (deck: number, track: { ref?: string; id?: string }) => { const id = track.id ?? track.ref; if (id) void live.engine.loadTrackById(deck, id); } },
    addFiles: async () => { live.link.notify("info", "Load tracks from the master's library with the Find tracks panel."); },
    preparation: { get: () => undefined },
    stems: { envelopes: () => null, enabled: () => false, muted: () => false, volume: () => 1 },
    transitions: { markersFor: () => [] },
    beatGrid: { shift: notYet("Beat grid editing") },
    saveEngineSettings: notYet("Engine settings"),
    saveSuggestedCuesToEmbedded: notYet("Saving cues into the file"),
    regenerateSuggestedCues: notYet("Regenerating suggested cues"),
  };
  const app = new Proxy(base, {
    get(t, k) {
      if (typeof k === "symbol" || k in t) return t[k as string];
      if (k === "then" || k === "toJSON") return undefined;
      return ghost(String(k), seen, (p) => log.add("debug", "remote", `A component used "${p}", which a Desktop Remote does not have.`));
    },
  }) as unknown as App;
  return { app, live, service, log, dispose: () => { off(); live.dispose(); service.dispose(); }, touched: () => [...seen] };
}
