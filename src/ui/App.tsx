import { PackageHost } from "./package/PackageDialogs";
import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import type { App as AppServices } from "../app/createApp";
import type { ControllerInfo } from "../controllers/ControllerManager";
import type { LogEntry } from "../core/log";
import { AppContext, useApp, useEngineState } from "./context";
import { ControllerTest, LiveEvents, MidiMonitor } from "./ControllerPanels";
import { Deck } from "./Deck";
import { DownloadDesktopButton } from "./DownloadDesktop";
import { UpdateBadge } from "./Updates";
import { NavIcon, ToolsIcon } from "./NavIcons";
import { useFrameStore, useTick } from "./hooks";
import { LibraryPanel, type MainBrowserArea } from "./LibraryPanel";
import { MatchDialogHost } from "./MatchDialog";
import { Mixer } from "./Mixer";
import { Diagnostics, Settings, showSettingsCategory } from "./SystemPanels";
import { FxBar, FxSummary } from "./FxBar";
import { LiveSamplerBar } from "./LiveSamplerBar";
import { HOTCUE_COLORS, STEM_COLORS, getLayout, setLayout, useLayout, zoom, type LayoutMode, type LibraryViewMode } from "./layout";
import { WaveformStack } from "./Waveforms";
import brandLogo from "../assets/donkey-billabong-dj-logo.png";
import { About } from "./About";
import { CompactDecks } from "./library/CompactDecks";
import { HelpCenter } from "./help/HelpCenter";
import { WaveStylePicker } from "./WaveStylePicker";
import { LightingWorkspace } from "./lighting/LightingWorkspace";
import { RemoteStatusBadge } from "./remote/RemoteStatusBadge";
import { AudioOutputSwitch } from "./remote/RemoteAudioPanel";
import { DjLightingDashboard } from "./lighting/DjLightingDashboard";
import { ProductionStudioWorkspace } from "./ProductionStudioWorkspace";
import { SetStudioWorkspace } from "./setstudio/SetStudioWorkspace";
import { useConsolePrefs } from "./minidj/MiniConsole";
import { projector } from "../mapping/projector";
import { FloatingMiniConsole } from "./minidj/FloatingConsole";
const PerformanceKeysWorkspace = lazy(() => import("./PerformanceKeysWorkspace").then((m) => ({ default: m.PerformanceKeysWorkspace })));
const MappingStudio = lazy(() => import("./mapping/MappingStudio").then((m) => ({ default: m.MappingStudio })));
const VdjStudioWorkspace = lazy(() => import("./vdj/VdjStudioWorkspace").then((m) => ({ default: m.VdjStudioWorkspace })));
import { CompactDeck, DeckModeSwitch, FourDeckBar, MicroDeck, useWorkspace } from "./FourDeck";
import { useMediaQuery } from "./workspaceHooks";
import { KeyboardShortcutsPanel } from "./KeyboardShortcutsPanel";
import { keyBindingLabel } from "../input/keyboard";
import { LaunchpadWorkspace } from "./launchpad/LaunchpadWorkspace";
import { StartupModeChooser } from "./distributed/StartupModeChooser";
import { LaunchpadPerformancePopup } from "./launchpad/LaunchpadPerformancePopup";
import { useLaunchpad } from "./launchpad/hooks";
import { StemBlendPanel } from "./StemBlendPanel";
import { MixRecorderBar } from "./MixRecorderBar";
import { deckTheme } from "./deckTheme";

/** 4 DECK mode on a narrow or short window: decks A/B use the compact deck design so all four decks and channels fit. */
const SMALL_FOUR_DECK = "(max-width: 1279px), (max-height: 819px)";
import { STEM_NAMES, deckLetter } from "../core/actions";

/** Contains UI crashes to one panel; the engine/audio keep running regardless. */
export class Boundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="panel-error">
          ⚠ {this.props.name} crashed: {this.state.error.message}{" "}
          <button onClick={() => this.setState({ error: null })}>Retry</button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Open Tools → Settings and scroll to a section (a CSS selector inside the Settings panel). */
function openSettingsAt(selector: string) {
  showSettingsCategory(selector === ".launchpad-settings" || selector.includes("controllers") ? "controllers" : "audio");
  window.dispatchEvent(new CustomEvent("dbdj:open-tool", { detail: "Settings" }));
  // The panel mounts after the tab opens; retry briefly until the section exists.
  let tries = 0;
  const go = () => {
    const el = document.querySelector(selector);
    if (el) el.scrollIntoView({ block: "start", behavior: "smooth" });
    else if (++tries < 15) setTimeout(go, 50);
  };
  setTimeout(go, 50);
}

function ControllerStatus() {
  const { controllers } = useApp();
  const list = useFrameStore<ControllerInfo[]>(
    useCallback((cb) => controllers.on("controllers", cb), [controllers]),
    () => controllers.getControllers(),
  );
  useTick(1000);
  const mapped = list.filter((c) => c.mappingId);
  const connected = mapped.find((c) => c.connected);
  const open = () => openSettingsAt("[data-settings='controllers']");
  const title = "Open the controller settings";
  if (controllers.getAvailability() === "unsupported") return <button className="status warn" title={title} onClick={open}>▲ MIDI unavailable</button>;
  if (controllers.getAvailability() === "denied") return <button className="status warn" title={title} onClick={open}>▲ MIDI access denied</button>;
  if (connected) return <button className="status ok" title={title} onClick={open}>● {connected.mappingName} — Connected</button>;
  const lost = mapped.find((c) => !c.connected);
  if (lost) return <button className="status warn" title={title} onClick={open}>▲ {lost.mappingName} disconnected — playback continues</button>;
  return <button className="status idle" title={title} onClick={open}>○ No DJ Controller Detected</button>;
}

/** Launchpad hardware link. The on-screen Launchpad works without it, so "none" is neutral, not an error. */
function LaunchpadStatusBadge() {
  const snap = useLaunchpad();
  const open = () => openSettingsAt(".launchpad-settings");
  const connected = snap.devices.filter((d) => d.connected);
  const active = connected.find((d) => d.active) ?? connected[0];
  if (active) {
    return (
      <button className={`status ${active.active ? "ok" : "warn"}`} title={`${active.portName} — click for the Launchpad connection settings`} onClick={open}>
        {active.active ? "●" : "▲"} Launchpad — {active.active ? "Connected" : "Connected, idle"}
      </button>
    );
  }
  return <button className="status idle" title="No Launchpad detected — the on-screen Launchpad still works. Click for the Launchpad connection settings" onClick={open}>○ No Launchpad Detected</button>;
}

/** DMX lighting link: outputs configured, their state, and whether output is armed (nothing is sent while disarmed). */
function LightsStatusBadge() {
  const { lighting } = useApp();
  const [, bump] = useState(0);
  useEffect(() => {
    const refresh = () => bump((n) => n + 1);
    const offs = [lighting.on("status", refresh), lighting.on("config", refresh)];
    return () => offs.forEach((off) => off());
  }, [lighting]);
  useTick(1000);
  const open = () => window.dispatchEvent(new CustomEvent("dbdj:open-lighting-io"));
  const outs = lighting.getConfig().universes.filter((u) => u.output !== "none").map((u) => ({ u: u.universe, st: lighting.statusOf(u.universe) }));
  const detail = outs.map((o) => `Universe ${o.u}: ${o.st.output}${o.st.detail ? ` (${o.st.detail})` : ""}`).join("\n");
  const title = `${detail ? detail + "\n" : ""}Click for the lighting inputs / outputs settings`;
  if (!outs.length) return <button className="status idle" title={title} onClick={open}>○ No DMX Lights Set Up</button>;
  const bad = outs.find((o) => o.st.output === "error");
  if (bad) return <button className="status warn" title={title} onClick={open}>▲ DMX error{bad.st.detail ? ` — ${bad.st.detail}` : ""}</button>;
  const down = outs.find((o) => o.st.output === "disconnected" || o.st.output === "unavailable");
  if (down) return <button className="status warn" title={title} onClick={open}>▲ DMX {down.st.output === "unavailable" ? "unavailable" : "disconnected"}</button>;
  if (lighting.engine.isBlackout()) return <button className="status warn" title={title} onClick={open}>● DMX Connected — BLACKOUT</button>;
  if (!lighting.isArmed()) return <button className="status warn" title={`${title}\nOutput is not armed: nothing is being sent to the lights (arm it in Lighting).`} onClick={open}>● DMX Connected — output OFF</button>;
  return <button className="status ok" title={title} onClick={open}>● DMX Lights — Sending</button>;
}

/** One-click sound-responsive lights (bass / mids / highs and beats from the mix drive the selected fixtures). */
function MiniDjToggle() {
  const [prefs, update] = useConsolePrefs();
  return <button className={`minidj-toggle${prefs.open ? " active" : ""}`} aria-pressed={prefs.open} data-testid="mdj-toggle" onClick={() => update({ open: !prefs.open, collapsed: false })} title="Show or hide the floating Mini DJ Console: transport, mixer, waveforms and meters">Mini DJ</button>;
}

function SoundLightsToggle() {
  const { lighting, log } = useApp();
  const [, bump] = useState(0);
  useEffect(() => lighting.on("config", () => bump((n) => n + 1)), [lighting]);
  const cfg = lighting.getConfig();
  if (!cfg.fixtures.length) return null;
  const on = cfg.sound.enabled;
  const toggle = () => {
    lighting.setSound({ enabled: !on });
    if (on) return;
    if (!lighting.isArmed()) log.warn("lighting", "Sound-responsive lights are on, but lighting output isn't armed — arm it in Lighting to send DMX.");
    else if (!cfg.sound.fixtures.length) log.warn("lighting", "Sound-responsive lights are on, but no fixtures are selected for sound control (Lighting → Live Performance → Console).");
  };
  return (
    <button className={`sound-lights-trigger${on ? " active" : ""}`} aria-pressed={on} onClick={toggle} title={on ? "Sound-responsive lights are ON — click to switch them off" : "Sound-responsive lights: click to let the music drive your fixtures"} aria-label="Toggle sound-responsive lights">
      ♪
    </button>
  );
}

function AudioStatusBadge() {
  const { audio } = useApp();
  useTick(1000);
  const s = audio.getStatus();
  if (s.state === "suspended") {
    return (
      <button className="status warn" onClick={() => void audio.start()}>
        ▲ Audio suspended — click to start
      </button>
    );
  }
  if (s.state !== "running") return <span className="status warn">▲ Audio {s.state}{s.error ? `: ${s.error}` : ""}</span>;
  return (
    <span className="status ok" title={s.backend}>
      ● Audio {s.sampleRate / 1000} kHz · {((s.baseLatency + s.outputLatency) * 1000).toFixed(0)} ms · {s.routing}
    </span>
  );
}

const TOOL_TABS = ["Help", "Controller events", "Controller test", "MIDI monitor", "Launchpad", "Keyboard shortcuts", "Diagnostics", "Settings", "About"] as const;
type ToolTab = (typeof TOOL_TABS)[number];

/** Transient notices for warnings/errors (e.g. "deck is playing", "Spotify audio can't be mixed"). */
function Toasts() {
  const { log } = useApp();
  const [items, setItems] = useState<LogEntry[]>([]);
  useEffect(
    () =>
      log.on("entry", (e) => {
        const notable = e.level === "warn" || e.level === "error" || e.source === "mashup" || (e.source === "library" && e.message.startsWith("Added")) || e.source === "streaming" || (e.source === "matching" && !e.message.startsWith("Resolving")) || (e.source === "library" && e.message.startsWith("Read tags"));
        if (!notable || e.source === "controllers") return;
        setItems((xs) => [...xs.slice(-3), e]);
        setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== e.id)), e.level === "info" ? 3500 : 7000);
      }),
    [log],
  );
  return (
    <div className="toasts">
      {items.map((e) => (
        <div key={e.id} className={`toast toast-${e.level}`} onClick={() => setItems((xs) => xs.filter((x) => x.id !== e.id))}>
          {e.level === "error" ? "⛔ " : e.level === "warn" ? "⚠ " : "✓ "}
          {e.message}
        </div>
      ))}
    </div>
  );
}

/** Close a popover on a click outside `ref` or on Escape. */
function useDismiss(open: boolean, close: () => void, ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => { window.removeEventListener("pointerdown", outside); window.removeEventListener("keydown", escape); };
  }, [open, close, ref]);
}

const MODES: { id: LayoutMode; label: string; title: string }[] = [
  { id: "horizontal", label: "HORIZONTAL", title: "Stacked horizontal waveforms, decks and mixer below" },
  { id: "vertical", label: "VERTICAL", title: "Parallel vertical waveforms in the centre, decks either side" },
  { id: "classic", label: "CLASSIC", title: "Slim waveforms, compact decks, bigger library" },
];

function LayoutSwitch() {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const { mode, zoomSeconds } = useLayout();
  const app = useApp();
  const ws = useWorkspace();
    useDismiss(open, useCallback(() => setOpen(false), []), menuRef);
  return (
    <div className="layout-actions">
      <DeckModeSwitch />
      <AudioOutputSwitch />
      <div className="view-menu-wrap" ref={menuRef}>
        <button className={`view-menu-trigger ${open ? "active" : ""}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}><span>▣</span> VIEW</button>
        {open && <div className="view-popover" role="menu">
          <b>DECK VIEW</b>
          <div className="layout-switch" role="group" aria-label="View options">
            {MODES.map((m) => <button key={m.id} className={mode === m.id ? "active" : ""} title={m.title} onClick={() => { setLayout({ mode: m.id }); setOpen(false); }}>{m.label}</button>)}
          </div>
          <b>WAVEFORM STYLE</b>
          <WaveStylePicker compact />
          {ws.deckMode === 4 && <>
            <b>4 DECK MIXER ORDER</b>
            <div className="layout-switch" role="group" aria-label="Mixer channel order">
              {(["3-1-2-4", "1-2-3-4"] as const).map((o) => <button key={o} className={ws.mixerOrder === o ? "active" : ""} title={o === "3-1-2-4" ? "C A | B D — channels follow the controller sides" : "A B | C D"} onClick={() => app.workspace.set({ mixerOrder: o })}>{o.split("-").map((n) => deckLetter(Number(n) - 1)).join(" ")}</button>)}
            </div>
          </>}
          <div className="view-zoom"><span>WAVEFORM ZOOM</span><button className="tiny" onClick={() => zoom(-1)} aria-label="Zoom in">＋</button><output>{zoomSeconds}s</output><button className="tiny" onClick={() => zoom(1)} aria-label="Zoom out">－</button></div>
        </div>}
      </div>
    </div>
  );
}

const UTILITIES: { tool: ToolTab; icon: string; label: string; title: string; extra?: string }[] = [
  { tool: "Help", icon: "?", label: "Help", title: "Illustrated how-to guides (start here: Using your Launchpad)" },
  { tool: "Controller events", icon: "🎛", label: "Controller", title: "Controller events, test and MIDI monitor", extra: "open-tools" },
  { tool: "Launchpad", icon: "▦", label: "Launchpad", title: "Launchpad MK2: Virtual Launchpad, mappings, profiles and diagnostics" },
  { tool: "Keyboard shortcuts", icon: "⌨", label: "Shortcuts", title: "View all active keyboard shortcuts" },
  { tool: "Diagnostics", icon: "◫", label: "Diagnostics", title: "Audio, engine and performance diagnostics" },
  { tool: "Settings", icon: "⚙", label: "Settings", title: "Audio output, library and app settings (Ctrl+, / Cmd+,)" },
  { tool: "About", icon: "ⓘ", label: "About", title: "Version, updates and features" },
];

/** Shortcuts, Controller, Diagnostics, Settings and About behind one icon at the far right of the top bar. */
function UtilityMenu({ onOpen }: { onOpen: (t: ToolTab) => void }) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState({ top: 48, right: 10 });
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, useCallback(() => setOpen(false), []), ref);
  // Fixed position (the status area clips overflow), anchored under the trigger when it opens.
  const toggle = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAnchor({ top: Math.round(r.bottom + 6), right: Math.max(4, Math.round(window.innerWidth - r.right)) });
    setOpen((v) => !v);
  };
  return (
    <div className="utility-menu-wrap" ref={ref}>
      <button className={`utility-menu-trigger${open ? " active" : ""}`} aria-haspopup="menu" aria-expanded={open} aria-label="Tools: Help, Shortcuts, Controller, Diagnostics, Settings, About" title="Help · Shortcuts · Controller · Diagnostics · Settings · About" onClick={toggle}>
        <ToolsIcon />
      </button>
      {/* Always mounted (just hidden) so smoke tests can still click .open-tools / the last utility-button directly. */}
      <div className="utility-menu" role="menu" hidden={!open} style={anchor}>
        {UTILITIES.map((u) => (
          <button key={u.tool} role="menuitem" className={`utility-button${u.extra ? ` ${u.extra}` : ""}`} title={u.title} onClick={() => { setOpen(false); onOpen(u.tool); }}>
            <span aria-hidden="true">{u.icon}</span> {u.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const FX_OPEN_KEY = "dbdj.ui.fxOpen";
const readFxOpen = (): boolean => { try { return localStorage.getItem(FX_OPEN_KEY) === "1"; } catch { return false; } };

/** True while a training step is outlining FX1/FX2, so the full controls show even if the strip is collapsed. */
function useTrainingWantsFx(): boolean {
  const [wants, setWants] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setWants(/(^|\s)fx-\d/.test(root.getAttribute("data-train-hl") ?? ""));
    read();
    const watch = new MutationObserver(read);
    watch.observe(root, { attributes: true, attributeFilter: ["data-train-hl"] });
    return () => watch.disconnect();
  }, []);
  return wants;
}

/**
 * FX1/FX2 + Sampler. Collapsed (the default) it's one slim row: an FX toggle with a status chip per unit
 * (lit effects only; it stays visible when expanded too), then the sampler head. Expanded, the full FX units open beneath
 * that row, so the FX toggle stays where it was clicked.
 */
const BLEND_OPEN_KEY = "dbdj.ui.stemBlendOpen";

function TopTools() {
  const [fxOpen, setFxOpen] = useState(readFxOpen);
  const [blendOpen, setBlendOpen] = useState(() => { try { return localStorage.getItem(BLEND_OPEN_KEY) === "1"; } catch { return false; } });
  const toggleBlend = () => setBlendOpen((was) => { try { localStorage.setItem(BLEND_OPEN_KEY, was ? "0" : "1"); } catch { /* storage unavailable */ } return !was; });
  const training = useTrainingWantsFx();
  const showFx = fxOpen || training;
  const toggleFx = (to = !fxOpen) => { setFxOpen(to); try { localStorage.setItem(FX_OPEN_KEY, to ? "1" : "0"); } catch { /* storage unavailable */ } };
  const fxLeading = (
    <>
      <button className="fx-strip-toggle" aria-expanded={showFx} aria-controls="fx-bar" disabled={training && !fxOpen} onClick={() => toggleFx()} title={showFx ? "Hide the FX controls" : "Show the FX controls"}>
        <span aria-hidden>{showFx ? "▾" : "▸"}</span> FX
      </button>
      <FxSummary expanded={showFx} onToggle={() => { if (!(training && !fxOpen)) toggleFx(); }} />
      <button className="fx-strip-toggle" aria-expanded={blendOpen} aria-controls="stem-blend" onClick={toggleBlend} title={blendOpen ? "Hide the stem blend panel" : "Stem blend: choose which deck supplies each stem, presets, quantised swaps"}>
        <span aria-hidden>{blendOpen ? "▾" : "▸"}</span> STEM BLEND
      </button>
      <span className="top-tools-divider" aria-hidden />
    </>
  );
  return (
    <div className={`top-tools${showFx ? " fx-open" : ""}`}>
      <Boundary name="Mix recorder"><MixRecorderBar /></Boundary>
      <Boundary name="Sampler"><LiveSamplerBar leading={fxLeading} afterHead={(showFx || blendOpen) && <>{showFx && <div id="fx-bar" className="fx-bar-slot"><Boundary name="FX"><FxBar /></Boundary></div>}{blendOpen && <div id="stem-blend" className="fx-bar-slot"><Boundary name="Stem blend"><StemBlendPanel /></Boundary></div>}</>} /></Boundary>
    </div>
  );
}

function ToolsOverlay({ tab, setTab, onClose }: { tab: ToolTab; setTab: (t: ToolTab) => void; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="tools-overlay" role="dialog" aria-label="Tools">
      <div className="tools-head">
        <nav className="tabs">
          {TOOL_TABS.map((t) => (
            <button key={t} className={t === tab ? "active" : ""} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
        <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="tools-body">
        <Boundary name={tab}>
          {tab === "Help" && <HelpCenter />}
          {tab === "Controller events" && <LiveEvents />}
          {tab === "Controller test" && <ControllerTest />}
          {tab === "MIDI monitor" && <MidiMonitor />}
          {tab === "Launchpad" && <LaunchpadWorkspace />}
          {tab === "Keyboard shortcuts" && <KeyboardShortcutsPanel />}
          {tab === "Diagnostics" && <Diagnostics />}
          {tab === "Settings" && <Settings />}
          {tab === "About" && <About />}
        </Boundary>
      </div>
    </div>
  );
}

/** Library height kept on screen by default (the grid's minmax(min(140px, --lib-h), …)); dragging lower is allowed. */
const MIN_LIBRARY_H = 140;
/** Smallest library height when dragged right down: the separator's EXPAND pill (20 px, centred on the 6 px line) stays whole. */
const LIBRARY_BOTTOM_H = 10;
/** Height of the deck ↔ library separator row. */
const SPLITTER_H = 6;
/** Smallest waveform area (all lanes together) — by dragging or by fitting the decks on screen. */
const MIN_WAVE_H = 64;

/** Layout-prefs key for the waveform-area height: per layout and per 2/4 DECK. */
const waveKey = (mode: LayoutMode, deckMode: number) => `${mode}-${deckMode}`;

/**
 * Follows one pointer on the window until it is released (a 6 px handle loses the pointer on the first
 * move). `onMove` gets the distance from the start; it is only called once the pointer has moved
 * `threshold` px, so a click on a button inside the handle stays a click. Returns a cancel function.
 */
function followPointer(e: ReactPointerEvent<HTMLElement>, onMove: (dy: number) => void, onFirstMove?: () => void, threshold = 4): () => void {
  const id = e.pointerId, startY = e.clientY;
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    const dy = ev.clientY - startY;
    if (!moved) {
      if (Math.abs(dy) < threshold) return;
      moved = true;
      document.body.classList.add("splitter-dragging");
      onFirstMove?.();
    }
    onMove(dy);
  };
  const end = (ev: PointerEvent) => { if (ev.pointerId === id) stop(); };
  function stop() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    document.body.classList.remove("splitter-dragging");
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  return stop;
}

/**
 * Keeps the deck ↔ library separator on screen whatever the decks need, and fits the decks in.
 *
 * - The deck area is capped at the room left above the separator and the library's minimum (--stage-max;
 *   this also caps its min-content contribution to the app grid). The library's minimum is 140 px, or
 *   less when the user has dragged it smaller (down to just the separator at the bottom of the window).
 * - Waveform area (Horizontal and Classic): the user's dragged height for this layout and 2/4 DECK, or, when
 *   none is set and the decks don't fit under the default height, the default shrunk just enough
 *   (not below MIN_WAVE_H). --wave-row + data-wave-set on .app.
 * - Anything still too tall scrolls: data-overflow on the deck area (only then, so popovers aren't
 *   clipped the rest of the time).
 *
 * Data attributes and custom properties are set directly on the DOM; React doesn't manage them, so its
 * re-renders don't undo them.
 */
function useStageFit(appRef: RefObject<HTMLDivElement | null>, libMin: number, userWave: number) {
  const opts = useRef({ libMin, userWave });
  opts.current = { libMin, userWave };
  const fitNow = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const app = appRef.current;
    if (!app) return;
    let raf = 0;
    const stageOf = () => app.querySelector<HTMLElement>(":scope > .stage");
    const fit = () => {
      raf = 0;
      const stage = stageOf();
      if (!stage || app.classList.contains("lower-maximized")) return;
      let above = 0;
      for (const el of app.children) {
        if (el === stage) break;
        above += el.getBoundingClientRect().height;
      }
      app.style.setProperty("--stage-max", `${Math.max(0, Math.floor(app.clientHeight - above - SPLITTER_H - opts.current.libMin))}px`);
      // Measure without the scrollbar: it narrows the decks, which can make them taller and keep them overflowing.
      const scrollTop = stage.scrollTop;
      delete stage.dataset.overflow;
      const wave = stage.querySelector<HTMLElement>(":scope > .wave-stack");
      let row = 0;
      if (wave && (stage.classList.contains("horizontal") || stage.classList.contains("classic"))) {
        if (opts.current.userWave > 0) row = opts.current.userWave;
        else {
          // Measure under the default height (synchronous: nothing is painted in between).
          delete app.dataset.waveSet;
          const over = stage.scrollHeight - stage.clientHeight;
          if (over > 1) row = Math.max(MIN_WAVE_H, Math.floor(wave.getBoundingClientRect().height - over));
        }
      }
      if (row > 0) {
        app.style.setProperty("--wave-row", `${row}px`);
        app.dataset.waveSet = "";
        // Automatic: the decks can reflow at the new size (scrollbar, rounding): trim until they fit.
        for (let i = 0; i < 3 && opts.current.userWave <= 0 && row > MIN_WAVE_H; i++) {
          const over = stage.scrollHeight - stage.clientHeight;
          if (over <= 1) break;
          row = Math.max(MIN_WAVE_H, row - over);
          app.style.setProperty("--wave-row", `${row}px`);
        }
      } else delete app.dataset.waveSet;
      if (stage.scrollHeight > stage.clientHeight + 1) {
        stage.dataset.overflow = "";
        stage.scrollTop = scrollTop;
      }
    };
    fitNow.current = fit;
    const schedule = () => { if (!raf) raf = requestAnimationFrame(fit); };
    const ro = new ResizeObserver(schedule);
    // The app, the rows above the decks (top bar, FX/sampler bar), and the deck area's contents (which can
    // outgrow the capped deck area without resizing it).
    const mo = new MutationObserver(() => { observeAll(); schedule(); });
    function observeAll() {
      ro.disconnect();
      ro.observe(app!);
      for (const el of app!.children) ro.observe(el);
      mo.observe(app!, { childList: true });
      const stage = stageOf();
      if (stage) {
        for (const el of stage.children) ro.observe(el);
        mo.observe(stage, { childList: true });
      }
    }
    observeAll();
    fit();
    return () => { ro.disconnect(); mo.disconnect(); cancelAnimationFrame(raf); fitNow.current = () => {}; };
  }, [appRef]);
  // A new library minimum or waveform height: refit before paint (no frame at the old size).
  useLayoutEffect(() => fitNow.current(), [libMin, userWave]);
}

/**
 * Drag handle under the scrolling waveforms (Horizontal and Classic): drag to make the waveform area
 * taller or shorter, which gives the decks (and the library) the room. Saved per layout and per 2/4 DECK;
 * double-click returns to automatic (default height, shrunk to fit the decks when needed).
 */
function WaveResizer({ mode }: { mode: LayoutMode }) {
  const ws = useWorkspace();
  const key = waveKey(mode, ws.deckMode);
  const custom = (useLayout().waveHeight[key] ?? 0) > 0;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const begin = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const wave = e.currentTarget.parentElement?.querySelector<HTMLElement>(":scope > .wave-stack");
    if (!wave) return;
    e.preventDefault();
    const startH = wave.getBoundingClientRect().height;
    const maxH = Math.max(MIN_WAVE_H, Math.round(window.innerHeight * 0.7));
    stop.current?.();
    stop.current = followPointer(e, (dy) => {
      const h = Math.round(Math.max(MIN_WAVE_H, Math.min(maxH, startH + dy)));
      setLayout({ waveHeight: { ...getLayout().waveHeight, [key]: h } });
    }, undefined, 1);
  };
  const reset = () => {
    const { [key]: _drop, ...rest } = getLayout().waveHeight;
    setLayout({ waveHeight: rest });
  };
  return (
    <div
      className={`wave-resizer${custom ? " custom" : ""}`}
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize the waveforms"
      title={custom ? "Drag to resize the waveforms · double-click for automatic height" : "Drag to resize the waveforms (automatic height: shrinks to fit the decks)"}
      onPointerDown={begin}
      onDoubleClick={reset}
    >
      <span className="wave-resizer-grip" aria-hidden="true" />
    </div>
  );
}

/** Within this many px of the decks' bottom edge a drag snaps back to the home position. */
const HOME_SNAP_PX = 12;

/**
 * Drag handle between the performance area and the library.
 *
 * Home position: the decks at full size, the library below them. Dragging down shrinks the library
 * (height saved per layout); dragging up grows it until the decks reach their natural height, then
 * slides the panel up over the decks (`raise`, not saved: the app always opens with the decks visible).
 * Off home, the EXPAND pill turns amber so it is obvious that part of the decks is covered.
 */
function Splitter({ mode, viewMode, onViewMode, maximized, raise, onRaise, onToggleMaximize }: { mode: LayoutMode; viewMode: LibraryViewMode; onViewMode: (mode: LibraryViewMode) => void; maximized: boolean; raise: number; onRaise: (px: number) => void; onToggleMaximize: () => void }) {
  /** Ends the drag in progress (removes its window listeners). */
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const shortcut = useApp().keyboard.bindingFor("workspace.bottomPanel.toggle");
  const shortcutLabel = shortcut ? keyBindingLabel(shortcut) : null;
  const raised = !maximized && raise > 0;
  const keyHint = shortcutLabel ? ` or ${shortcutLabel}` : "";
  const begin = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (maximized || e.button !== 0) return;
    const app = e.currentTarget.closest(".app") as HTMLElement | null;
    const lower = app?.querySelector<HTMLElement>(":scope > .lower");
    const stage = app?.querySelector<HTMLElement>(":scope > .stage");
    if (!app || !lower || !stage) return;
    e.preventDefault(); // no text selection in the track list while dragging
    // Measure the home position: with the library allowed to fill, the grid gives the decks only
    // their natural height and the library everything else. Synchronous, so nothing is painted.
    const startH = lower.getBoundingClientRect().height; // includes any part raised over the decks
    // Home keeps the default library minimum, so measure with the deck-area cap that goes with it.
    const saved = app.style.getPropertyValue("--lib-h"), savedMax = app.style.getPropertyValue("--stage-max");
    const libH = getLayout().libraryHeight[mode], libMin = libH ? Math.min(MIN_LIBRARY_H, libH) : MIN_LIBRARY_H;
    app.style.setProperty("--lib-h", "100000px");
    if (savedMax) app.style.setProperty("--stage-max", `${Math.max(0, parseFloat(savedMax) - (MIN_LIBRARY_H - libMin))}px`);
    const gridMax = lower.getBoundingClientRect().height - raise;
    const maxRaise = Math.max(0, stage.getBoundingClientRect().height);
    app.style.setProperty("--lib-h", saved);
    if (savedMax) app.style.setProperty("--stage-max", savedMax);
    stopDrag.current?.();
    stopDrag.current = followPointer(e, (dy) => {
      const h = Math.max(LIBRARY_BOTTOM_H, startH - dy);
      const heights = getLayout().libraryHeight;
      if (h >= gridMax - HOME_SNAP_PX) {
        // At or above home: the library fills down from the decks; any extra slides over them.
        const over = Math.min(maxRaise, h - gridMax);
        onRaise(over > HOME_SNAP_PX ? Math.round(over) : 0);
        if (heights[mode] !== 0) setLayout({ libraryHeight: { ...heights, [mode]: 0 } });
      } else {
        // Smaller, down to the bottom of the window (just the separator and its pill).
        onRaise(0);
        setLayout({ libraryHeight: { ...heights, [mode]: Math.round(h) } });
      }
    });
  };
  const modes = [["perform", "PERFORM", "Full decks and mixer, compact library underneath"], ["browse", "BROWSE", "Decks collapse to compact controls; the library gets most of the screen"], ["prepare", "PREPARE", "Maximised library for crates, playlists, tagging and preparation"]] as const;
  return (
    <div
      className={`splitter${maximized ? " maximized" : ""}${raised ? " raised" : ""}`}
      title={maximized ? `Library view: ${viewMode}. Double-click the line${keyHint ? ` (or ${shortcutLabel})` : ""} to return to the decks` : raised ? "Drag down to uncover the decks · double-click to put the panel back" : `Drag to resize the library, or up over the decks · double-click for Prepare${keyHint ? ` (${shortcutLabel})` : ""}`}
      onPointerDown={begin}
      onDoubleClick={(e) => {
        if (e.target !== e.currentTarget) return;
        if (raised) onRaise(0);
        else onToggleMaximize();
      }}
    >
      {/* A slim three-way switch centred on the line (the row stays 6 px). Presentation only: decks, mixer and engine stay mounted and untouched. */}
      <div className={`library-view-switch${raised ? " off-home" : ""}`} role="group" aria-label="Library view mode">
        {modes.map(([value, label, hint]) => (
          <button key={value} data-library-mode={value} className={viewMode === value && !raised ? "active" : ""} aria-pressed={viewMode === value && !raised} title={`${label} — ${hint}`}
            onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onViewMode(value); }}>{label}</button>
        ))}
      </div>
    </div>
  );
}

/**
 * One side of the deck area: the principal deck (A left, B right) and its controller-side partner
 * (C left, D right). 4 DECK: the partner in its chosen density. 2 DECK: the partner is hidden — unless it
 * is playing, when a slim indicator keeps it visible and controllable (never silently hidden).
 */
function DeckColumn({ side, variant: preferred }: { side: 0 | 1; variant: "full" | "compact" }) {
  const ws = useWorkspace();
  const s = useEngineState();
  const four = ws.deckMode === 4;
  const small = useMediaQuery(SMALL_FOUR_DECK);
  const variant = four && small ? "compact" : preferred;
  const partner = side + 2;
  const p = s.decks[partner];
  const density = ws.density[side];
  return (
    <div className={`deck-col${four ? ` four partner-${density}` : ""}`}>
      <Boundary name={`Deck ${deckLetter(side)}`}><Deck deck={side} variant={variant} fourDeck={four} /></Boundary>
      {four && p && (
        <Boundary name={`Deck ${deckLetter(partner)}`}>
          {density === "full" ? <Deck deck={partner} variant={variant} fourDeck /> : density === "compact" ? <CompactDeck deck={partner} /> : <MicroDeck deck={partner} />}
        </Boundary>
      )}
      {!four && p?.playing && <Boundary name={`Deck ${deckLetter(partner)}`}><MicroDeck deck={partner} indicator /></Boundary>}
    </div>
  );
}

/** The decks, waveforms and mixer. `remote` omits the master-local panels (lighting dashboard, controller-side selector). */
export function Stage({ mode, remote = false }: { mode: LayoutMode; remote?: boolean }) {
  const ws = useWorkspace();
  const four = ws.deckMode === 4;
  if (mode === "vertical") {
    return (
      <main className={`stage vertical${four ? " four" : ""}`}>
        {four && !remote && <Boundary name="Four-deck bar"><FourDeckBar /></Boundary>}
        <DeckColumn side={0} variant="full" />
        <div className="center-col">
          {!remote && <Boundary name="Lighting dashboard"><DjLightingDashboard /></Boundary>}
          <Boundary name="Waveforms"><WaveformStack orientation="vertical" /></Boundary>
          <Boundary name="Mixer"><Mixer dense /></Boundary>
        </div>
        <DeckColumn side={1} variant="full" />
      </main>
    );
  }
  const compact = mode === "classic";
  return (
    <main className={`stage ${mode}${four ? " four" : ""}`}>
      <Boundary name="Waveforms"><WaveformStack orientation="horizontal" /></Boundary>
      <WaveResizer mode={mode} />
      {!remote && <Boundary name="Lighting dashboard"><DjLightingDashboard /></Boundary>}
      {four && !remote && <Boundary name="Four-deck bar"><FourDeckBar /></Boundary>}
      <div className={`deck-row-3${four ? " four" : ""}`}>
        <DeckColumn side={0} variant={compact ? "compact" : "full"} />
        <Boundary name="Mixer"><Mixer dense={compact} /></Boundary>
        <DeckColumn side={1} variant={compact ? "compact" : "full"} />
      </div>
    </main>
  );
}

function Shell() {
  const [tool, setTool] = useState<ToolTab | null>(null);
  const [launchpadPopup, setLaunchpadPopup] = useState(false);
  // Other parts of the UI (e.g. Settings → Launchpad) can open a Tools tab: dispatch "dbdj:open-tool".
  useEffect(() => {
    const open = (e: Event) => {
      const t = (e as CustomEvent<string>).detail;
      if ((TOOL_TABS as readonly string[]).includes(t)) setTool(t as ToolTab);
    };
    window.addEventListener("dbdj:open-tool", open);
    return () => window.removeEventListener("dbdj:open-tool", open);
  }, []);
  // Ctrl+, (Windows/Linux) or Cmd+, (macOS) opens Settings — the usual shortcut for preferences.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "," || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      setTool("Settings");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  // The top-bar DMX badge: open Lighting → Fixtures & Patch → Inputs & Outputs.
  useEffect(() => {
    const open = () => {
      try { localStorage.setItem("dbdj.ui.lightingNav", "io"); } catch { /* preference only */ }
      setTool(null);
      setLowerMaximized(true);
      setNavigation((n) => ({ area: "lighting", id: n.id + 1 }));
      // Already on Lighting: the workspace is mounted, so tell it to switch tab.
      setTimeout(() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: "io" })), 0);
    };
    window.addEventListener("dbdj:open-lighting-io", open);
    return () => window.removeEventListener("dbdj:open-lighting-io", open);
  }, []);
  // Performance view: a live Launchpad reference that can sit beside the decks without covering them.
  useEffect(() => {
    const toggle = () => { setTool(null); setLaunchpadPopup((open) => !open); };
    window.addEventListener("dbdj:toggle-launchpad-popup", toggle);
    return () => window.removeEventListener("dbdj:toggle-launchpad-popup", toggle);
  }, []);
  /** Another area (Learn, Lighting, AI Set Studio…) asked for the expanded lower pane. Independent of the library view mode. */
  const [lowerMaximized, setLowerMaximized] = useState(false);
  /** The user's chosen library view (PERFORM / BROWSE / PREPARE), saved with the layout. */
  const [libraryViewPref, setLibraryViewPref] = useState<LibraryViewMode>(() => getLayout().libraryViewMode);
  const appRef = useRef<HTMLDivElement>(null);
  /** px the bottom panel is dragged up over the decks (0 = home). Not saved: the app opens with the decks visible. */
  const [lowerRaise, setLowerRaise] = useState(0);
  const lowerRaised = lowerRaise > 0 && !lowerMaximized;
  // The shortcut that used to expand the library: Perform <-> Prepare.
  useEffect(() => {
    const toggle = () => { if (stageHiddenRef.current) showDecksRef.current(); else setLibraryViewModeRef.current("prepare"); };
    window.addEventListener("dbdj:toggle-bottom-panel", toggle);
    return () => window.removeEventListener("dbdj:toggle-bottom-panel", toggle);
  }, []);
  // Other parts of the UI (About page, Practice home) can open an area: dispatch "dbdj:navigate".
  useEffect(() => {
    const go = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      setTool(null);
      // "learn:practice" / "learn:history" (Learn sub-menu) open those views of the library's Practice page.
      if (detail === "learn:practice" || detail === "learn:history") { setNavigation((n) => ({ area: "practice", id: n.id + 1, open: detail === "learn:practice" ? "learn-practice" : "learn-history" })); return; }
      setNavigation((n) => ({ area: detail as typeof navigation.area, id: n.id + 1 }));
    };
    window.addEventListener("dbdj:navigate", go);
    return () => window.removeEventListener("dbdj:navigate", go);
  }, []);
  // "Fix grid…" anywhere brings the decks into view (expanded pane, AI Set Studio, Lighting, Production Studio).
  useEffect(() => {
    const show = () => { setTool(null); setLowerMaximized(false); setLowerRaise(0); setNavigation((n) => (n.area === "production" ? { area: "collections", id: n.id + 1 } : n)); };
    window.addEventListener("dbdj:show-decks", show);
    return () => window.removeEventListener("dbdj:show-decks", show);
  }, []);
  // Online Media Studio needs the room, like Lighting and VDJ Studio: not saved, and "Show decks" restores.
  useEffect(() => {
    const maximise = () => setLowerMaximized(true);
    window.addEventListener("dbdj:maximise-lower", maximise);
    return () => window.removeEventListener("dbdj:maximise-lower", maximise);
  }, []);
  // `open: "all-tracks"` (DJ Deck) skips the Collections home and opens All Tracks directly.
  const [navigation, setNavigation] = useState<{ area: MainBrowserArea | "musiclibrary" | "lighting" | "transitions" | "training" | "production" | "teachloop" | "setstudio" | "vdj" | "keys" | "mapping"; id: number; open?: "all-tracks" | "learn-practice" | "learn-history" }>({ area: "collections", id: 0 });
  const projecting = useSyncExternalStore(projector.subscribe, projector.isOpen);
  const libraryNavigation = useRef<{ area: MainBrowserArea; id: number; open?: "all-tracks" | "learn-practice" | "learn-history" }>({ area: "collections", id: 0 });
  if (navigation.area !== "musiclibrary" && navigation.area !== "lighting" && navigation.area !== "production" && navigation.area !== "setstudio" && navigation.area !== "vdj" && navigation.area !== "keys" && navigation.area !== "mapping") libraryNavigation.current = navigation as { area: MainBrowserArea; id: number; open?: "all-tracks" | "learn-practice" | "learn-history" };
  /**
   * Library view mode. The dedicated Music Library module always lays out like Prepare (without touching the saved choice);
   * everywhere else the saved choice applies. Presentation only: the decks, mixer and engine stay mounted in every mode.
   */
  const inModule = navigation.area === "musiclibrary";
  const libraryViewMode: LibraryViewMode = inModule ? "prepare" : libraryViewPref;
  /** The deck area is hidden (compact strip or nothing in its place). */
  const stageHidden = lowerMaximized || libraryViewMode !== "perform";
  const setLibraryViewMode = (next: LibraryViewMode) => {
    setLibraryViewPref(next); setLayout({ libraryViewMode: next }); setLowerRaise(0); setLowerMaximized(false);
    // Choosing Perform or Browse leaves the dedicated module (Prepare is what the module already is).
    if (next !== "prepare") setNavigation((n) => (n.area === "musiclibrary" ? { area: "collections", id: n.id + 1 } : n));
  };
  /** "Show the decks": Perform, from wherever the lower pane was expanded. */
  const showDecks = () => setLibraryViewMode("perform");
  const stageHiddenRef = useRef(false), showDecksRef = useRef(showDecks), setLibraryViewModeRef = useRef(setLibraryViewMode);
  stageHiddenRef.current = stageHidden; showDecksRef.current = showDecks; setLibraryViewModeRef.current = setLibraryViewMode;
  /** DJ Deck: the decks come back if Prepare (or the module) was hiding them; Browse already is the deck view, so it is kept. */
  const openDjDeck = () => { setTool(null); setLowerMaximized(false); setLowerRaise(0); if (libraryViewMode === "prepare") { setLibraryViewPref("perform"); setLayout({ libraryViewMode: "perform" }); } setNavigation((n) => ({ area: "collections", id: n.id + 1 })); };
  const openMusicLibrary = () => { setTool(null); setLowerMaximized(false); setLowerRaise(0); setNavigation((n) => ({ area: "musiclibrary", id: n.id + 1 })); };
  const app = useApp();
  const { platform } = app;
  const layout = useLayout();
  // Launchpad LEDs use the same deck identity and hot cue colours as the screen.
  useEffect(() => app.launchpad.setColours({ decks: [0, 1, 2, 3].map((d) => deckTheme(d).primary), hotcues: [...HOTCUE_COLORS], stems: STEM_NAMES.map((s) => STEM_COLORS[s]) }), [app.launchpad]);
  // Opt-in Launchpad studio following (Settings → Launchpad): Production Studio vs. the DJ decks.
  useEffect(() => app.launchpad.setActiveStudio(navigation.area === "production" ? "production" : navigation.area === "lighting" ? "lighting" : "dj"), [app.launchpad, navigation.area]);
  const workspace = useWorkspace();
  const libraryH = layout.libraryHeight[layout.mode];
  useStageFit(appRef, libraryH ? Math.min(MIN_LIBRARY_H, libraryH) : MIN_LIBRARY_H, layout.waveHeight[waveKey(layout.mode, workspace.deckMode)] ?? 0);
  useEffect(() => {
    document.title = "Donkey Billabong DJ";
  }, []);
  // AI Set Studio needs the room: entering it expands the lower pane ("Show decks" restores them).
  useEffect(() => { if (navigation.area === "setstudio") setLowerMaximized(true); }, [navigation.area, navigation.id]);
  // Other parts of the app (e.g. Event Sets) can ask to open AI Set Studio. This only changes the screen; it never loads or plays anything.
  useEffect(() => { const h = (e: Event) => { const d = (e as CustomEvent<{ area: string }>).detail; if (d?.area === "setstudio") setNavigation((n) => ({ area: "setstudio", id: n.id + 1 })); }; window.addEventListener("dbdj:open-area", h); return () => window.removeEventListener("dbdj:open-area", h); }, []);
  // Esc shows the decks: from Browse/Prepare/expanded, or from a panel dragged up over them (back to home either way).
  // Ignored while typing or while a popover/dialog consumed the key.
  useEffect(() => {
    if (!stageHidden && !lowerRaised) return;
    const restore = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.closest(".modal-backdrop, .lib-popover-panel"))) return;
      showDecks();
    };
    window.addEventListener("keydown", restore);
    return () => window.removeEventListener("keydown", restore);
  }, [stageHidden, lowerRaised]); // eslint-disable-line react-hooks/exhaustive-deps
  // A different layout has a different home position: switching starts it with the decks visible.
  useEffect(() => setLowerRaise(0), [layout.mode]);

  // Files dropped anywhere that isn't a deck or the library are added to the library.
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    };
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.files.length) return;
      e.preventDefault();
      const files = [...e.dataTransfer.files];
      void platform.refsFromDrop(files).then((refs) => app.addFiles(refs));
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [platform, app]);

  return (
    <div ref={appRef} className={`app layout-${layout.mode} library-mode-${libraryViewMode}${inModule ? " dedicated-library" : ""}${stageHidden ? " lower-maximized" : ""}${lowerRaised ? " lower-raised" : ""}`} style={{ ["--lib-h" as string]: `${layout.libraryHeight[layout.mode] || 100000}px`, ["--lib-raise" as string]: `${lowerRaised ? lowerRaise : 0}px` }}>
      <header className="topbar">
        <div className="brand">
          <img className="brand-logo" src={brandLogo} alt="Donkey Billabong DJ" width={800} height={267} draggable={false} />
        </div>
        <nav className="main-navigation" aria-label="Main browser areas">
          <button title="DJ Deck" className={`nav-decks ${navigation.area === "collections" || navigation.area === "playlists" ? "active" : ""}`} onClick={openDjDeck}><NavIcon area="decks"/><span className="nav-label">DJ Deck</span></button>
          <button title="Music Library" className={`nav-musiclibrary ${inModule ? "active" : ""}`} onClick={openMusicLibrary}><NavIcon area="musiclibrary"/><span className="nav-label">Music Library</span></button>
          {([["mashups","Mashup Projects"],["setstudio","AI Set Studio"],["production","Production Studio"],["practice","Learn"],["streaming","Audio Sources"],["lighting","Lighting"],["vdj","VDJ Studio"],["mapping","Mapping"],["keys","Performance Keys"]] as const).map(([area,label])=><button key={area} title={area==="mapping"?"Projection Mapping":label} className={`nav-${area} ${navigation.area===area||(area==="practice"&&(navigation.area==="transitions"||navigation.area==="training"||navigation.area==="teachloop"))?"active":""}`} onClick={()=>{ if(area==="practice"||area==="lighting"||area==="vdj"||area==="keys") setLowerMaximized(true); /* Learn, Lighting, VDJ Studio and Performance Keys open with the lower pane expanded ("Show decks" restores) */ setNavigation(n=>({area,id:n.id+1})); }}><NavIcon area={area}/><span className="nav-label">{label}</span></button>)}
        </nav>
        <LayoutSwitch />
        <div className="statuses">
          <div className="system-status-grid"><AudioStatusBadge /><ControllerStatus /><LaunchpadStatusBadge /><LightsStatusBadge /><RemoteStatusBadge onOpen={() => openSettingsAt("[data-settings='remote']")} /></div>
          <MiniDjToggle />
          <SoundLightsToggle />
          {platform.kind === "desktop" ? <UpdateBadge onOpen={() => setTool("About")} /> : <DownloadDesktopButton />}
          <button className={`launchpad-popup-trigger${launchpadPopup ? " active" : ""}`} aria-pressed={launchpadPopup} onClick={() => setLaunchpadPopup((open) => !open)} title={launchpadPopup ? "Hide the Launchpad live reference" : "Show a movable Launchpad live reference over the decks"} aria-label="Toggle Launchpad live reference">▦</button>
          <UtilityMenu onOpen={setTool} />
        </div>
      </header>
      {/* While the projector is live the mapping studio stays mounted (hidden elsewhere) so the picture keeps running. */}
      {(navigation.area === "mapping" || projecting) && <div style={{ display: navigation.area === "mapping" ? "contents" : "none" }}><Boundary name="Projection Mapping"><Suspense fallback={<div className="hint" style={{ padding: 12 }}>Loading Projection Mapping…</div>}><MappingStudio /></Suspense></Boundary></div>}
      {navigation.area === "mapping" ? null : navigation.area === "production" ? <Boundary name="Production Studio"><ProductionStudioWorkspace /></Boundary> : <>
      <TopTools />
      <Stage mode={layout.mode} />
      <Splitter mode={layout.mode} viewMode={libraryViewMode} onViewMode={setLibraryViewMode} maximized={stageHidden} raise={lowerRaise} onRaise={setLowerRaise} onToggleMaximize={() => (stageHidden ? showDecks() : setLibraryViewMode("prepare"))} />
      <section className="lower">
        {libraryViewMode !== "perform" && <Boundary name="Deck status"><CompactDecks mode={libraryViewMode} onMode={setLibraryViewMode} /></Boundary>}
        {/* The library stays mounted (hidden) while Lighting is open, so it comes back exactly as it was. */}
        <div className="lower-pane" hidden={navigation.area === "lighting" || navigation.area === "setstudio" || navigation.area === "vdj" || navigation.area === "keys"}>
          <Boundary name="Library"><LibraryPanel navigation={inModule ? { area: "collections", id: navigation.id } : libraryNavigation.current} onNavigateArea={(area) => setNavigation((n) => ({ area, id: n.id + 1 }))} expanded={stageHidden} onToggleExpanded={() => (stageHidden ? showDecks() : setLibraryViewMode("prepare"))} /></Boundary>
        </div>
        {navigation.area === "lighting" && <Boundary name="Lighting"><LightingWorkspace /></Boundary>}
        {navigation.area === "setstudio" && <Boundary name="AI Set Studio"><SetStudioWorkspace /></Boundary>}
        {navigation.area === "keys" && <Boundary name="Performance Keys"><Suspense fallback={<div className="hint" style={{ padding: 12 }}>Loading Performance Keys…</div>}><PerformanceKeysWorkspace /></Suspense></Boundary>}
        {navigation.area === "vdj" && <Boundary name="VDJ Studio"><Suspense fallback={<div className="hint" style={{ padding: 12 }}>Loading VDJ Studio…</div>}><VdjStudioWorkspace /></Suspense></Boundary>}
      </section>
      </>}
      {tool && <ToolsOverlay tab={tool} setTab={setTool} onClose={() => setTool(null)} />}
      <StartupModeChooser />
      {launchpadPopup && <Boundary name="Launchpad live reference"><LaunchpadPerformancePopup onClose={() => setLaunchpadPopup(false)} onOpenTools={() => { setLaunchpadPopup(false); setTool("Launchpad"); }} /></Boundary>}
      <Boundary name="Mini DJ Console"><FloatingMiniConsole /></Boundary>
      <Toasts />
      <MatchDialogHost />
    </div>
  );
}

export function AppRoot({ app }: { app: AppServices }) {
  return (
    <AppContext.Provider value={app}>
      <Shell />
      <PackageHost />
    </AppContext.Provider>
  );
}
