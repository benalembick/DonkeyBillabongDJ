/**
 * LIGHTING workspace: Virtual Console | DMX Desk | Fixtures | Inputs / Outputs.
 * Presentation only — all state lives in the LightingService / DmxEngine, so the
 * lights keep running (and the DDJ-SB can control them later) whichever page is open.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useApp } from "../context";
import { openHelp } from "../help/helpNav";
import { StageDemoWindow } from "./StageDemoWindow";
import { useAnimationFrame } from "../hooks";
import type { LightingConfig, LightingService, QlcImportReport, VcWidget } from "../../lighting/LightingService";
import { VC_WIDGET_TYPES } from "../../lighting/LightingService";
import { LaunchpadLightingStrip, LightingPerformanceTab, LightingStateChips } from "./LightingPerformanceTab";
import { ShowStudioTab } from "./ShowStudioTab";
import { DjIntegrationTab } from "./DjIntegrationTab";
import { VirtualStageTab } from "./VirtualStageTab";
import { PixelStudioTab } from "./PixelStudioTab";
import { LightingAcademyTab } from "./LightingAcademyTab";
import { PerformanceStudioTab } from "./PerformanceStudioTab";
import { LAYER_DESK } from "../../lighting/DmxEngine";
import { CHANNEL_LABELS, addressRange, capabilityAt, channelMap, findDef, type ChannelType, type PatchedFixture } from "../../lighting/fixtures";
import { INPUT_LABELS, OUTPUT_LABELS, type InputKind, type LinkState, type OutputKind, type UniverseIo } from "../../lighting/io";
import { DEFAULT_LOOK, FIXTURE_DRIVES, STROBE_MAX_HZ, type FixtureDrive, type FixtureLook, type StrobeSettings } from "../../lighting/SoundToLight";
import { DEFAULT_MAPPINGS, LINK_MODES, LINK_SOURCES, linkSteps, MOVEMENT_PATTERNS, type ChannelLink, type LinkMode, type LinkSource, type MovementPattern, type MovementSettings, type SoundInput, type SoundMapping, type SoundSettings, type SoundSource } from "../../lighting/SoundToLight";

const LaserStudioTab = lazy(() => import("../laser/LaserStudioTab").then((m) => ({ default: m.LaserStudioTab })));

type Tab = "console" | "performance" | "studio" | "dj" | "stage" | "pixel" | "review" | "academy" | "laser" | "desk" | "fixtures" | "io";
/** The Help guide that explains each tab (Tools → Help → Lighting). */
const TAB_HELP: Record<Tab, string> = {
  console: "lighting-console",
  performance: "lighting-performance",
  studio: "lighting-show-studio",
  dj: "lighting-dj-integration",
  stage: "virtual-stage",
  pixel: "lighting-creative",
  review: "lighting-creative",
  academy: "lighting-creative",
  laser: "laser-getting-started",
  desk: "lighting-fixtures-io",
  fixtures: "lighting-fixtures-io",
  io: "lighting-fixtures-io",
};
const TABS: [Tab, string][] = [
  ["console", "Virtual Console"],
  ["performance", "Performance"],
  ["studio", "Show Studio"],
  ["dj", "DJ Integration"],
  ["stage", "Virtual Stage"],
  ["pixel", "Pixel Studio"],
  ["review", "Performance Studio"],
  ["academy", "Academy"],
  ["laser", "Laser Studio"],
  ["desk", "DMX Desk"],
  ["fixtures", "Fixtures"],
  ["io", "Inputs / Outputs"],
];
/** Sub-menu icons (in the label colour; each tab's own colour is its bottom bar, see .lx-tab-* in styles.css). */
const TAB_ICONS: Record<Tab, ReactNode> = {
  console: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8" cy="9.5" r="2" /><circle cx="16" cy="9.5" r="2" /><path d="M7 16h3M14 16h3" /></>,
  performance: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M8 3v18M13 3v18M3 8h18M3 13h18" /></>,
  studio: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M3 14h18" /><rect x="6" y="5.5" width="6" height="2.5" rx=".5" /><rect x="10" y="10.5" width="8" height="2.5" rx=".5" /><rect x="5" y="15.5" width="5" height="2.5" rx=".5" /></>,
  dj: <><circle cx="8" cy="12" r="5" /><circle cx="8" cy="12" r="1.2" /><path d="M15 7h6M15 12h6M15 17h6" /></>,
  stage: <><path d="M3 19 12 5l9 14z"/><circle cx="12" cy="12" r="2"/></>,
  pixel: <><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/></>,
  review: <><circle cx="8" cy="12" r="5"/><path d="m7 9 4 3-4 3zM15 7h6M15 12h6M15 17h6"/></>,
  academy: <><path d="m3 8 9-5 9 5-9 5z"/><path d="M6 10v6c3 3 9 3 12 0v-6"/></>,
  laser: <><circle cx="5" cy="12" r="2" /><path d="M7 12h14M7 12l12-6M7 12l12 6" /></>,
  desk: <><path d="M6 3v18M12 3v18M18 3v18" /><rect x="4" y="13" width="4" height="3" rx="1" /><rect x="10" y="7" width="4" height="3" rx="1" /><rect x="16" y="15" width="4" height="3" rx="1" /></>,
  fixtures: <><path d="M8 3h8l-1.5 7h-5z" /><path d="M9.5 10 6 20M14.5 10 18 20M12 10v11" /></>,
  io: <><path d="M3 8h10m0 0-3-3m3 3-3 3" /><path d="M21 16H11m0 0 3-3m-3 3 3 3" /><path d="M17 4v8M7 12v8" /></>,
};

function useLightingConfig(l: LightingService): LightingConfig {
  return useSyncExternalStore(
    (cb) => l.on("config", cb),
    () => l.getConfig(),
  );
}

/** Re-render when statuses change (outputs, USB, mic). */
function useLightingStatus(l: LightingService): number {
  const [n, setN] = useState(0);
  useEffect(() => l.on("status", () => setN((x) => x + 1)), [l]);
  return n;
}

/** Re-render at most ~30×/s while DMX values change (desk faders follow other sources live). */
function useDmxVersion(l: LightingService): number {
  const [v, setV] = useState(l.engine.version);
  const last = useRef(0);
  useAnimationFrame((t) => {
    if (t - last.current < 33) return;
    last.current = t;
    if (l.engine.version !== v) setV(l.engine.version);
  });
  return v;
}

const fixtureColour = (id: string) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 60% 45%)`;
};

export function LightingWorkspace() {
  const { lighting, virtualStage } = useApp();
  const demoOpen = useSyncExternalStore((cb) => virtualStage.on("change", cb), () => virtualStage.demoOpen);
  const [tab, setTab] = useState<Tab>(() => {
    try {
      return (localStorage.getItem("dbdj.ui.lightingTab") as Tab) || "console";
    } catch {
      return "console";
    }
  });
  // Other screens (e.g. the Virtual Stage Listen panel) can jump to a Lighting tab.
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail as Tab;
      if (TABS.some(([t]) => t === id)) choose(id);
    };
    window.addEventListener("dbdj:lighting-tab", on);
    return () => window.removeEventListener("dbdj:lighting-tab", on);
  });
  const choose = (t: Tab) => {
    setTab(t);
    try {
      localStorage.setItem("dbdj.ui.lightingTab", t);
    } catch {
      /* ignore */
    }
  };
  return (
    <div className="lx">
      <nav className="lx-tabs" aria-label="Lighting">
        <span className="lx-title">LIGHTING</span>
        <div className="lx-tab-tiles">
          {TABS.map(([id, label]) => (
            <button key={id} className={`lx-tab lx-tab-${id}${tab === id ? " active" : ""}`} aria-current={tab === id ? "page" : undefined} title={label} onClick={() => choose(id)}>
              <svg className="lx-tab-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{TAB_ICONS[id]}</svg>
              <span className="lx-tab-label">{label}</span>
            </button>
          ))}
        </div>
        <button className="lx-tab-help" title="Open the guide for this tab" aria-label="Help for this tab" onClick={() => openHelp(TAB_HELP[tab])}>? Help</button>
      </nav>
      {demoOpen && <StageDemoWindow />}
      <LaunchpadLightingStrip right={<MasterStrip l={lighting} compact />} />
      <SafetyNotice l={lighting} />
      <div className="lx-body">
        {tab === "console" && <VirtualConsole l={lighting} />}
        {tab === "performance" && <LightingPerformanceTab />}
        {tab === "studio" && <ShowStudioTab />}
        {tab === "dj" && <DjIntegrationTab />}
        {tab === "stage" && <VirtualStageTab />}
        {tab === "pixel" && <PixelStudioTab />}
        {tab === "review" && <PerformanceStudioTab />}
        {tab === "academy" && <LightingAcademyTab />}
        {tab === "laser" && <Suspense fallback={<p className="hint">Loading Laser Studio…</p>}><LaserStudioTab /></Suspense>}
        {tab === "desk" && <DmxDesk l={lighting} />}
        {tab === "fixtures" && <Fixtures l={lighting} />}
        {tab === "io" && <InputsOutputs l={lighting} />}
      </div>
    </div>
  );
}

/**
 * Phase L4D: setups saved before rapid flashing was restricted by default (and still allowing it) are told once.
 * The setting stays the performer's — nothing changes until they choose.
 */
function SafetyNotice({ l }: { l: LightingService }) {
  useLightingConfig(l);
  const text = l.safetyNotice();
  if (!text) return null;
  return (
    <div className="lx-safety-notice" role="status">
      <span>{text}</span>
      <button onClick={() => l.dismissSafetyNotice(true)}>Disable rapid flashing</button>
      <button onClick={() => l.dismissSafetyNotice(false)}>Keep flashing allowed</button>
    </div>
  );
}

// ───────────────────────── shared: master + blackout ─────────────────────────

function MasterStrip({ l, compact = false }: { l: LightingService; compact?: boolean }) {
  const cfg = useLightingConfig(l);
  useLightingStatus(l);
  const app = useApp();
  const send = app.bus;
  const bo = l.engine.isBlackout();
  const [resetNote, setResetNote] = useState<string | null>(null);
  useEffect(() => {
    if (!resetNote) return;
    const t = setTimeout(() => setResetNote(null), 9000);
    return () => clearTimeout(t);
  }, [resetNote]);
  return (
    <div className={`lx-master ${compact ? "compact" : ""}`}>
      <label title="Grand master: scales all light output (not pan/tilt/strobe)">
        MASTER
        <input type="range" min={0} max={1} step={0.01} value={cfg.master} onChange={(e) => send.send("lighting.master", Number(e.target.value))} />
        <output>{Math.round(cfg.master * 100)}%</output>
      </label>
      <button className={`lx-blackout ${bo ? "on" : ""}`} onClick={() => send.send("lighting.blackout")} title="Blackout: all DMX output to zero, programmed looks are kept">
        BLACKOUT
      </button>
      <button className="lx-reset-all" onClick={() => setResetNote(app.resetLighting())} title="Reset ALL lighting: stops shows, the Director, reactive mappings, DJ integration, sound-responsive lights, effects and desk values, and clears every layer. Never arms output or clears blackout. Your patch, scenes and shows are kept.">
        RESET ALL
      </button>
      {resetNote && <span className="lx-reset-note" role="status">{resetNote}</span>}
      <LightingStateChips />
    </div>
  );
}

const STATE_LABEL: Record<LinkState, string> = {
  disabled: "Disabled",
  connected: "Connected",
  disconnected: "Disconnected",
  sending: "Sending",
  error: "Error",
  unavailable: "Unavailable",
};

function StatusDot({ state }: { state: LinkState }) {
  return <span className={`lx-dot ${state}`}>{STATE_LABEL[state]}</span>;
}

// ───────────────────────── Virtual Console ─────────────────────────

function VirtualConsole({ l }: { l: LightingService }) {
  const cfg = useLightingConfig(l);
  const [adding, setAdding] = useState(false);
  const widgets = cfg.console.widgets;
  const add = (type: VcWidget["type"]) => {
    const meta = VC_WIDGET_TYPES.find((w) => w.type === type)!;
    l.setWidgets([...widgets, { id: `vc-${Date.now().toString(36)}`, type, title: meta.label }]);
    setAdding(false);
  };
  return (
    <div className="lx-vc">
      <div className="lx-toolbar">
        <span className="hint">Master and BLACKOUT are in the Lighting bar above; each sound widget also has its own BLACKOUT.</span>
        <span className="lx-spacer" />
        <div className="lx-add">
          <button onClick={() => setAdding((a) => !a)}>+ Add widget</button>
          {adding && (
            <div className="lx-menu">
              {VC_WIDGET_TYPES.map((w) => (
                <button key={w.type} onClick={() => add(w.type)} title={w.description}>
                  {w.label}
                </button>
              ))}
              <span className="hint">Buttons, faders, XY pads, scenes, chases and colour controls come next.</span>
            </div>
          )}
        </div>
      </div>
      <div className="lx-widgets">
        {widgets.length === 0 && <p className="hint">No widgets yet — add a Sound Activated Light Control.</p>}
        {widgets.map((w) => (
          <section key={w.id} className="lx-widget">
            <header>
              <b>{w.title}</b>
              <button className="tiny" title="Remove widget" onClick={() => l.setWidgets(widgets.filter((x) => x.id !== w.id))}>
                ×
              </button>
            </header>
            {w.type === "soundToLight" && <SoundWidget l={l} />}
          </section>
        ))}
      </div>
    </div>
  );
}

const SOURCES: [SoundSource, string][] = [
  ["master", "Master"],
  ["deckA", "Deck A"],
  ["deckB", "Deck B"],
  ["mic", "Microphone"],
];

function Slider({ label, value, onChange, left, right }: { label: string; value: number; onChange: (v: number) => void; left?: string; right?: string }) {
  return (
    <label className="lx-slider">
      <span>{label}</span>
      <small>{left ?? ""}</small>
      <input type="range" min={0} max={1} step={0.01} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <small>{right ?? ""}</small>
      <output>{Math.round(value * 100)}%</output>
    </label>
  );
}

function SoundWidget({ l }: { l: LightingService }) {
  const cfg = useLightingConfig(l);
  useLightingStatus(l);
  const { bus } = useApp();
  const s = cfg.sound;
  const set = (patch: Partial<SoundSettings>) => l.setSound(patch);
  const meters = useRef<Record<string, HTMLDivElement | null>>({});
  const info = useRef<HTMLSpanElement>(null);
  const beatDot = useRef<HTMLSpanElement>(null);
  useAnimationFrame(() => {
    const m = l.sound.meters;
    for (const [k, v] of [["low", m.low], ["mid", m.mid], ["high", m.high], ["beat", m.beat]] as const) {
      const el = meters.current[k];
      if (el) el.style.height = `${Math.round(Math.min(1, v) * 100)}%`;
    }
    if (info.current) {
      info.current.textContent = !s.enabled
        ? "Off"
        : !m.signal
          ? s.source === "mic" && l.mic.state !== "on"
            ? l.mic.message || "Starting microphone…"
            : "No signal — play something"
          : `${m.bpm ? `${m.bpm.toFixed(1)} BPM` : "— BPM"} · beats from ${m.beatFrom === "grid" ? "the deck's beat grid" : m.beatFrom === "onsets" ? "kick detection" : "—"}`;
    }
    if (beatDot.current) beatDot.current.style.opacity = String(0.25 + 0.75 * Math.min(1, m.beat));
  });
  const fixtures = cfg.fixtures;
  const selected = new Set(s.fixtures);
  return (
    <div className="lx-sound">
      <div className="lx-sound-top">
        <button className={`lx-enable ${s.enabled ? "on" : ""}`} onClick={() => bus.send("lighting.sound.enable")}>
          {s.enabled ? "SOUND CONTROL ON" : "ENABLE SOUND CONTROL"}
        </button>
        <label>
          Audio source{" "}
          <select value={s.source} onChange={(e) => set({ source: e.target.value as SoundSource })}>
            {SOURCES.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <span className="lx-beat-dot" ref={beatDot} />
        <span className="hint" ref={info} />
        <span className="lx-spacer" />
        <button className={`lx-blackout ${l.engine.isBlackout() ? "on" : ""}`} onClick={() => bus.send("lighting.blackout")}>
          BLACKOUT
        </button>
      </div>
      <div className="lx-sound-grid">
        <div className="lx-meters" aria-label="Detected bass, mid, high and beat">
          {(["low", "mid", "high", "beat"] as const).map((k) => (
            <div key={k} className={`lx-meter ${k}`}>
              <div className="lx-meter-track">
                <div className="lx-meter-fill" ref={(el) => void (meters.current[k] = el)} />
              </div>
              <span>{k === "low" ? "BASS" : k.toUpperCase()}</span>
            </div>
          ))}
        </div>
        <div className="lx-controls">
          <Slider label="Sensitivity" value={s.sensitivity} onChange={(v) => set({ sensitivity: v })} />
          <Slider label="Master brightness" value={s.brightness} onChange={(v) => set({ brightness: v })} />
          <Slider label="Speed / response" value={s.speed} onChange={(v) => set({ speed: v })} left="Slow" right="Fast" />
          <Slider label="Bass response" value={s.bassResponse} onChange={(v) => set({ bassResponse: v })} />
          <Slider label="Mid response" value={s.midResponse} onChange={(v) => set({ midResponse: v })} />
          <Slider label="High response" value={s.highResponse} onChange={(v) => set({ highResponse: v })} />
          <div className="lx-toggles">
            <label>
              <input type="checkbox" checked={s.beatFlash} onChange={(e) => set({ beatFlash: e.target.checked })} /> Beat flash
            </label>
            <label>
              <input type="checkbox" checked={s.downbeatAccent} onChange={(e) => set({ downbeatAccent: e.target.checked })} /> Downbeat accent
            </label>
          </div>
        </div>
        <div className="lx-fixture-pick">
          <div className="lx-row">
            <b>Controlled fixtures</b>
            <span className="lx-spacer" />
            <button className="tiny" onClick={() => set({ fixtures: fixtures.map((f) => f.id) })} disabled={!fixtures.length}>
              Select all
            </button>
            <button className="tiny" onClick={() => set({ fixtures: [] })} disabled={!s.fixtures.length}>
              Clear
            </button>
          </div>
          {fixtures.length === 0 && <p className="hint">Add fixtures on the Fixtures page first.</p>}
          {fixtures.map((f) => {
            const def = findDef(l.defs, f.defId);
            const laser = !!def?.laser;
            const blocked = laser && !s.allowLasers;
            return (
              <label key={f.id} className={`lx-check ${blocked ? "blocked" : ""}`} title={blocked ? "Laser — excluded from sound control unless “Allow lasers” is on" : def?.placeholder ? "No fixture definition imported yet: its channels are unknown, so sound can't drive it" : ""}>
                <input
                  type="checkbox"
                  disabled={blocked}
                  checked={selected.has(f.id) && !blocked}
                  onChange={(e) => set({ fixtures: e.target.checked ? [...s.fixtures, f.id] : s.fixtures.filter((x) => x !== f.id) })}
                />
                <span className="lx-swatch" style={{ background: fixtureColour(f.id) }} />
                {f.name} <small className="hint">U{f.universe} · {addressRange(f).join("–")}</small>
                {laser && <span className="lx-badge laser">LASER</span>}
                {def?.placeholder && <span className="lx-badge todo">NEEDS DEFINITION</span>}
              </label>
            );
          })}
          {fixtures.some((f) => findDef(l.defs, f.defId)?.laser) && (
            <label className="lx-check lx-laser-optin">
              <input
                type="checkbox"
                checked={s.allowLasers}
                onChange={(e) => {
                  if (e.target.checked && !confirm("Allow sound-to-light to control lasers?\n\nWhile lighting output is armed, sound-to-light will drive the real channels of the lasers you select. This software provides no physical safety protection.\n\nOnly do this if your lasers are aimed safely (above head height, never at the audience) and you understand the risks.")) return;
                  set({ allowLasers: e.target.checked, fixtures: e.target.checked ? s.fixtures : s.fixtures.filter((id) => !findDef(l.defs, fixtures.find((x) => x.id === id)?.defId ?? "")?.laser) });
                }}
              />
              Allow lasers <small className="hint">(off by default — safety)</small>
            </label>
          )}
        </div>
      </div>
      <StrobeControls l={l} />
      <MovementControls l={l} />
      <FixtureSetup l={l} />
      <MappingEditor value={s.mappings} onChange={(mappings) => set({ mappings })} />
    </div>
  );
}

/** Manual STROBE (hold or latch) and strobe-on-drop settings. */
function StrobeControls({ l }: { l: LightingService }) {
  const cfg = useLightingConfig(l);
  useLightingStatus(l);
  const { bus } = useApp();
  const st = cfg.sound.strobe;
  const set = (patch: Partial<StrobeSettings>) => l.setStrobe(patch);
  const status = useRef<HTMLSpanElement>(null);
  useAnimationFrame(() => {
    const el = status.current;
    if (!el) return;
    const left = l.sound.dropStrobeLeft();
    const known = l.sound.dropsKnown;
    const last = l.sound.lastDrop;
    el.textContent = [
      l.sound.manualStrobe ? "● STROBE ON (manual)" : left > 0 ? `● DROP STROBE (${left.toFixed(1)} s left)` : "○ Strobe off",
      !cfg.sound.enabled ? "drops need sound control on" : known === null ? "drops: estimated from bass returns (no track analysis)" : known ? `drops in this track: ${known} (from analysis)` : "no drops found in this track's analysis",
      last ? `last drop ${last.from === "analysis" ? "from analysis" : "from a bass return"}` : "",
    ].filter(Boolean).join(" · ");
  });
  const strobing = Object.values(cfg.sound.fixtureLooks).some((x) => x.strobeOnDrop);
  return (
    <div className="lx-strobe">
      <div className="lx-row">
        <button
          className={`lx-strobe-btn ${l.sound.manualStrobe ? "on" : ""}`}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); bus.send("lighting.strobe", 1); }}
          onPointerUp={() => bus.send("lighting.strobe", 0)}
          onPointerCancel={() => bus.send("lighting.strobe", 0)}
          title={st.latch ? "Press to switch the strobe on, press again to stop" : "Hold to strobe — release to stop"}
        >
          ⚡ STROBE {st.latch ? "(on/off)" : "(hold)"}
        </button>
        <label title="The STROBE button stays on until you press it again">
          <input type="checkbox" checked={st.latch} onChange={(e) => set({ latch: e.target.checked })} /> Latch
        </label>
        <label>
          Drop strobe{" "}
          <select value={st.dropBars} onChange={(e) => set({ dropBars: Number(e.target.value) })}>
            {[1, 2, 4].map((n) => <option key={n} value={n}>{n} bar{n > 1 ? "s" : ""}</option>)}
          </select>
        </label>
        <label title="Strobe colour for fixtures with colour channels">
          Colour <input type="color" value={st.colour} onChange={(e) => set({ colour: e.target.value })} />
        </label>
        <span className="hint" ref={status} aria-live="polite" />
      </div>
      <label className="lx-slider">
        <span>Strobe rate</span>
        <small>1/s</small>
        <input type="range" min={1} max={STROBE_MAX_HZ} step={1} value={st.rateHz} onChange={(e) => set({ rateHz: Number(e.target.value) })} />
        <small>{STROBE_MAX_HZ}/s</small>
        <output>{st.rateHz} flashes/s</output>
      </label>
      <p className="hint">
        ⚠ Strobe lighting can trigger seizures in people with photosensitive epilepsy — warn your audience. Choose which fixtures strobe (manually and on drops) in Per-fixture setup below{strobing ? "" : " — no fixture is set to strobe on drops yet"}. The STROBE button works even when sound control is off, and is mappable (“Strobe (hold…)” / “Strobe on/off”).
      </p>
    </div>
  );
}

/** Per-fixture sound setup: what drives each fixture, its colour and level, and which strobe. */
function FixtureSetup({ l }: { l: LightingService }) {
  const cfg = useLightingConfig(l);
  useDmxVersion(l);
  const selected = cfg.fixtures.filter((f) => cfg.sound.fixtures.includes(f.id));
  if (!selected.length) return null;
  return (
    <details className="lx-looks" open={Object.keys(cfg.sound.fixtureLooks).length > 0}>
      <summary>Per-fixture setup (advanced) — {selected.length} fixture{selected.length === 1 ? "" : "s"}</summary>
      <p className="hint">By default every fixture follows the shared mappings. Give a fixture its own drive (e.g. a PAR on the highs, another flashing to the beat) and colour, and choose which fixtures strobe.</p>
      <table className="lx-looks-table">
        <thead>
          <tr><th>Fixture</th><th>Follows</th><th>Colour</th><th>Level</th><th>Strobe on drops</th><th>Manual strobe</th><th>Now</th><th /></tr>
        </thead>
        <tbody>
          {selected.map((f) => <LookRow key={f.id} l={l} f={f} look={{ ...DEFAULT_LOOK, ...cfg.sound.fixtureLooks[f.id] }} custom={!!cfg.sound.fixtureLooks[f.id]} />)}
        </tbody>
      </table>
    </details>
  );
}

function LookRow({ l, f, look, custom }: { l: LightingService; f: PatchedFixture; look: FixtureLook; custom: boolean }) {
  const set = (patch: Partial<FixtureLook>) => l.setFixtureLook(f.id, patch);
  const def = findDef(l.defs, f.defId);
  const mode = def?.modes.find((m) => m.name === f.mode) ?? def?.modes[0];
  const types = mode?.channels.map((c) => c.type) ?? [];
  const hasColour = types.some((t) => t === "red" || t === "green" || t === "blue");
  // Live output preview of this fixture (what's sent right now).
  const out = l.engine.compute(f.universe);
  const at = (t: ChannelType) => { const i = types.indexOf(t); return i >= 0 ? out[f.address - 1 + i] : null; };
  const dim = at("intensity");
  const k = dim === null ? 1 : dim / 255;
  const rgb = hasColour ? [at("red") ?? 0, at("green") ?? 0, at("blue") ?? 0].map((x) => Math.round(x * k)) : [Math.round(255 * k), Math.round(255 * k), Math.round(255 * k)];
  const pct = Math.round((Math.max(...rgb) / 255) * 100);
  return (
    <tr>
      <td><span className="lx-swatch" style={{ background: fixtureColour(f.id) }} /> {f.name}</td>
      <td>
        <select value={look.drive} onChange={(e) => set({ drive: e.target.value as FixtureDrive })}>
          {FIXTURE_DRIVES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
      </td>
      <td>
        {hasColour ? (
          <span className="lx-row">
            <select value={look.colour === "bands" ? "bands" : "fixed"} onChange={(e) => set({ colour: e.target.value === "bands" ? "bands" : "#3366ff" })}>
              <option value="bands">From mappings</option>
              <option value="fixed">Fixed colour</option>
            </select>
            {look.colour !== "bands" && <input type="color" value={look.colour} onChange={(e) => set({ colour: e.target.value })} aria-label={`${f.name} colour`} />}
          </span>
        ) : <span className="hint">no colour channels</span>}
      </td>
      <td>
        <input type="range" min={0} max={1} step={0.05} value={look.level} onChange={(e) => set({ level: Number(e.target.value) })} aria-label={`${f.name} level`} /> {Math.round(look.level * 100)}%
      </td>
      <td><input type="checkbox" checked={look.strobeOnDrop} onChange={(e) => set({ strobeOnDrop: e.target.checked })} aria-label={`${f.name} strobe on drops`} /> {look.strobeOnDrop ? "Yes" : "No"}</td>
      <td><input type="checkbox" checked={look.manualStrobe} onChange={(e) => set({ manualStrobe: e.target.checked })} aria-label={`${f.name} manual strobe`} /> {look.manualStrobe ? "Yes" : "No"}{types.includes("strobe") ? " · own strobe" : " · flashed"}</td>
      <td title="Current output"><span className="lx-preview" style={{ background: `rgb(${rgb.join(",")})` }} /> {pct}%</td>
      <td>{custom && <button className="tiny" onClick={() => l.resetFixtureLook(f.id)} title="Back to the shared mappings">Reset</button>}</td>
    </tr>
  );
}

const CYCLES: [number, string][] = [
  [1, "1 beat"],
  [2, "2 beats"],
  [4, "1 bar"],
  [8, "2 bars"],
  [16, "4 bars"],
];

/** Moving heads following the music: part of sound control, for selected fixtures with pan/tilt. */
function MovementControls({ l }: { l: LightingService }) {
  const cfg = useLightingConfig(l);
  const { bus } = useApp();
  const mv = cfg.sound.movement;
  const set = (patch: Partial<MovementSettings>) => l.setMovement(patch);
  const selected = new Set(cfg.sound.fixtures);
  const heads = cfg.fixtures.filter((f) => selected.has(f.id) && l.defs.find((d) => d.id === f.defId)?.modes.some((m) => m.channels.some((c) => c.type === "pan" || c.type === "tilt")));
  const anyHeads = cfg.fixtures.some((f) => l.defs.find((d) => d.id === f.defId)?.modes.some((m) => m.channels.some((c) => c.type === "pan" || c.type === "tilt")));
  return (
    <div className="lx-movement">
      <div className="lx-row">
        <button className={`lx-enable small ${mv.enabled ? "on" : ""}`} onClick={() => bus.send("lighting.sound.movement")} disabled={!anyHeads} title={anyHeads ? "Moving heads trace a pattern locked to the beat" : "No fixtures with pan/tilt in the rig"}>
          {mv.enabled ? "MOVEMENT ON" : "MOVE HEADS WITH THE MUSIC"}
        </button>
        <label>
          Pattern{" "}
          <select value={mv.pattern} onChange={(e) => set({ pattern: e.target.value as MovementPattern })}>
            {MOVEMENT_PATTERNS.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          One cycle every{" "}
          <select value={mv.beatsPerCycle} onChange={(e) => set({ beatsPerCycle: Number(e.target.value) })}>
            {CYCLES.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label title="Every other head moves as a mirror image">
          <input type="checkbox" checked={mv.mirror} onChange={(e) => set({ mirror: e.target.checked })} /> Mirror pairs
        </label>
        <label title="Bigger moves at the drop, smaller in breakdowns">
          <input type="checkbox" checked={mv.followEnergy} onChange={(e) => set({ followEnergy: e.target.checked })} /> Follow energy
        </label>
        <span className="hint">
          {!anyHeads
            ? "Add a moving head (a fixture with pan/tilt) to use movement."
            : heads.length
              ? `Moves ${heads.length} head${heads.length === 1 ? "" : "s"} · pan/tilt follow the beat while sound control is on`
              : "Tick moving heads under Controlled fixtures to move them."}
        </span>
      </div>
      <div className="lx-movement-sliders">
        <Slider label="Size" value={mv.size} onChange={(v) => set({ size: v })} left="Small" right="Wide" />
        <Slider label="Spread" value={mv.spread} onChange={(v) => set({ spread: v })} left="Unison" right="Wave" />
        <Slider label="Pan centre" value={mv.panCentre} onChange={(v) => set({ panCentre: v })} left="◀" right="▶" />
        <Slider label="Tilt centre" value={mv.tiltCentre} onChange={(v) => set({ tiltCentre: v })} left="▼" right="▲" />
      </div>
    </div>
  );
}

const INPUTS: [SoundInput, string][] = [
  ["low", "Bass"],
  ["mid", "Mid"],
  ["high", "High"],
  ["amplitude", "Overall level"],
  ["beat", "Beat flash"],
];
const MAPPABLE: ChannelType[] = ["red", "green", "blue", "white", "amber", "uv", "intensity", "generic"];

function MappingEditor({ value, onChange }: { value: SoundMapping[]; onChange: (m: SoundMapping[]) => void }) {
  const patch = (i: number, p: Partial<SoundMapping>) => onChange(value.map((m, j) => (j === i ? { ...m, ...p } : m)));
  return (
    <details className="lx-mappings">
      <summary>Sound → light mappings ({value.length})</summary>
      <table>
        <thead>
          <tr>
            <th>Sound</th>
            <th>Drives</th>
            <th>Amount</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {value.map((m, i) => (
            <tr key={i}>
              <td>
                <select value={m.input} onChange={(e) => patch(i, { input: e.target.value as SoundInput })}>
                  {INPUTS.map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <select value={m.output} onChange={(e) => patch(i, { output: e.target.value as ChannelType })}>
                  {MAPPABLE.map((t) => (
                    <option key={t} value={t}>
                      {CHANNEL_LABELS[t]}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <input type="range" min={0} max={1} step={0.05} value={m.amount} onChange={(e) => patch(i, { amount: Number(e.target.value) })} /> {Math.round(m.amount * 100)}%
              </td>
              <td>
                <button className="tiny" onClick={() => onChange(value.filter((_, j) => j !== i))}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="lx-row">
        <button className="tiny" onClick={() => onChange([...value, { input: "low", output: "red", amount: 1 }])}>
          + Mapping
        </button>
        <button className="tiny" onClick={() => onChange(DEFAULT_MAPPINGS)}>
          Reset to defaults
        </button>
        <span className="hint">Strobe and effect channels are never driven by sound; pan/tilt only by Movement.</span>
      </div>
    </details>
  );
}

// ───────────────────────── DMX Desk ─────────────────────────

const PAGE = 32;

function DmxDesk({ l }: { l: LightingService }) {
  const cfg = useLightingConfig(l);
  useDmxVersion(l);
  const universes = cfg.universes.map((u) => u.universe);
  const [u, setU] = useState(universes[0] ?? 1);
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [linking, setLinking] = useState<number | null>(null);
  const universe = universes.includes(u) ? u : universes[0];
  const map = useMemo(() => channelMap(l.defs, cfg.fixtures, universe), [l, cfg.fixtures, universe]);
  const out = l.engine.compute(universe);
  const first = page * PAGE + 1;
  const channels = Array.from({ length: PAGE }, (_, i) => first + i).filter((c) => c <= 512);
  const move = (ch: number, v: number) => {
    const group = sel.has(ch) && sel.size > 1 ? [...sel] : [ch];
    const delta = v - l.engine.getLayerValue(LAYER_DESK, universe, ch);
    l.setDeskMany(universe, group.map((c) => [c, c === ch ? v : l.engine.getLayerValue(LAYER_DESK, universe, c) + delta]));
  };
  const toggleSel = (ch: number, e: React.MouseEvent) =>
    setSel((s) => {
      const n = new Set(e.ctrlKey || e.metaKey || e.shiftKey ? s : []);
      if (s.has(ch) && (e.ctrlKey || e.metaKey || e.shiftKey)) n.delete(ch);
      else n.add(ch);
      return n;
    });
  return (
    <div className="lx-desk">
      <div className="lx-toolbar">
        <label>
          Universe{" "}
          <select value={universe} onChange={(e) => setU(Number(e.target.value))}>
            {universes.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <div className="lx-pages">
          <button className="tiny" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            ‹
          </button>
          <span>
            CH {String(first).padStart(3, "0")}–{String(Math.min(512, first + PAGE - 1)).padStart(3, "0")}
          </span>
          <button className="tiny" disabled={first + PAGE > 512} onClick={() => setPage((p) => p + 1)}>
            ›
          </button>
        </div>
        <span className="hint">{sel.size > 1 ? `${sel.size} channels selected — they move together` : "Click channel numbers to select; Ctrl/Shift-click for groups"}</span>
        <span className="lx-spacer" />
        <button onClick={() => l.deskFullOn(universe)} title="All light-output channels to full (not pan/tilt/strobe)">
          FULL ON
        </button>
        <button onClick={() => l.deskClear(universe)} title="Clears the desk faders only. Something else (a show, the Director, reactive mappings, DJ integration, sound lights) can still be controlling the lights — use RESET ALL (top of the Lighting page) to stop everything.">RESET</button>
      </div>
      {linking !== null && <SoundLinkEditor l={l} universe={universe} channel={linking} info={map[linking]} onClose={() => setLinking(null)} />}
      <div className="lx-faders">
        {channels.map((ch) => {
          const info = map[ch];
          const desk = l.engine.getLayerValue(LAYER_DESK, universe, ch);
          const live = out[ch - 1];
          const link = cfg.sound.channelLinks.find((x) => x.universe === universe && x.channel === ch);
          return (
            <div key={ch} className={`lx-fader ${sel.has(ch) ? "selected" : ""} ${info ? "patched" : ""} ${link ? "linked" : ""}`} style={info ? { ["--fx" as string]: fixtureColour(info.fixture.id) } : undefined}>
              <button
                className="lx-ch"
                onClick={(e) => toggleSel(ch, e)}
                title={info ? `${info.fixture.name} — ${info.channel.name}${capabilityAt(info.channel, live) ? `\nNow: ${capabilityAt(info.channel, live)}` : ""}` : "Unpatched"}
              >
                {String(ch).padStart(3, "0")}
              </button>
              <span className="lx-fix">{info?.fixture.name ?? ""}</span>
              <span className="lx-fn">{info?.channel.name ?? ""}</span>
              <div className="lx-fader-body">
                <div className="lx-live" style={{ height: `${(live / 255) * 100}%` }} title={`Output ${live}`} />
                <input className="vfader" type="range" min={0} max={255} step={1} value={desk} onChange={(e) => move(ch, Number(e.target.value))} aria-label={`Channel ${ch}`} />
              </div>
              <output title="Desk value (bar behind the fader = actual output)">{desk}</output>
              <small className="lx-out">{live}</small>
              <button
                className={`lx-link ${link ? "on" : ""} ${linking === ch ? "editing" : ""}`}
                onClick={() => setLinking(linking === ch ? null : ch)}
                title={link ? `Driven by sound: ${LINK_SOURCES.find(([v]) => v === link.source)?.[1]} · ${LINK_MODES.find(([v]) => v === link.mode)?.[1]}` : "Allocate this channel to part of the music"}
              >
                ♪{link ? ` ${LINK_SHORT[link.source]}` : ""}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const LINK_SHORT: Record<LinkSource, string> = { low: "BASS", mid: "MID", high: "HIGH", amplitude: "LVL", beat: "BEAT", downbeat: "BAR" };

/** Allocate one desk channel to part of the music (Sound Activated Light Control). */
function SoundLinkEditor({ l, universe, channel, info, onClose }: { l: LightingService; universe: number; channel: number; info: ReturnType<typeof channelMap>[number]; onClose: () => void }) {
  const cfg = useLightingConfig(l);
  const existing = cfg.sound.channelLinks.find((x) => x.universe === universe && x.channel === channel);
  const caps = info?.channel.capabilities;
  const laser = !!(info && findDef(l.defs, info.fixture.defId)?.laser);
  const fresh: Omit<ChannelLink, "universe" | "channel"> = {
    source: info?.channel.type === "laser" || caps?.length ? "beat" : "high",
    mode: caps?.length ? "step" : "follow",
    min: 0,
    max: 255,
    steps: 8,
    useRanges: !!caps?.length,
  };
  const link = existing ?? null;
  const v = link ?? fresh;
  const save = (patch: Partial<ChannelLink>) => l.setChannelLink(universe, channel, { ...v, ...patch });
  const steps = v.mode === "follow" ? [] : linkSteps(v, caps);
  return (
    <div className="lx-link-editor">
      <div className="lx-row">
        <b>
          ♪ CH {String(channel).padStart(3, "0")}
          {info ? ` · ${info.fixture.name} — ${info.channel.name}` : " · unpatched"}
        </b>
        <span className="lx-spacer" />
        <button className="tiny" onClick={onClose}>
          Close
        </button>
      </div>
      {!link ? (
        <div className="lx-row">
          <span className="hint">Drive this channel from the music instead of its fader, e.g. a laser's pattern changing on every beat, or a gobo following the highs.</span>
          <button className="primary" onClick={() => l.setChannelLink(universe, channel, fresh)}>
            Link to sound
          </button>
        </div>
      ) : (
        <>
          <div className="lx-row">
            <label>
              Follows{" "}
              <select value={link.source} onChange={(e) => save({ source: e.target.value as LinkSource })}>
                {LINK_SOURCES.map(([x, t]) => (
                  <option key={x} value={x}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Mode{" "}
              <select value={link.mode} onChange={(e) => save({ mode: e.target.value as LinkMode })}>
                {LINK_MODES.map(([x, t]) => (
                  <option key={x} value={x}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Min <input type="number" min={0} max={255} value={link.min} onChange={(e) => save({ min: Math.max(0, Math.min(255, Number(e.target.value) || 0)) })} />
            </label>
            <label>
              Max <input type="number" min={0} max={255} value={link.max} onChange={(e) => save({ max: Math.max(0, Math.min(255, Number(e.target.value) || 0)) })} />
            </label>
            {link.mode !== "follow" && caps?.length ? (
              <label title="Step through the channel's named ranges from its fixture definition">
                <input type="checkbox" checked={link.useRanges} onChange={(e) => save({ useRanges: e.target.checked })} /> Use the channel's ranges ({caps.length})
              </label>
            ) : null}
            {link.mode !== "follow" && !(link.useRanges && caps?.length) && (
              <label>
                Steps <input type="number" min={2} max={64} value={link.steps} onChange={(e) => save({ steps: Math.max(2, Math.min(64, Number(e.target.value) || 2)) })} />
              </label>
            )}
            <span className="lx-spacer" />
            <button onClick={() => l.setChannelLink(universe, channel, null)}>Remove link</button>
          </div>
          <p className="hint">
            {link.mode === "follow"
              ? `Value moves between ${Math.min(link.min, link.max)} and ${Math.max(link.min, link.max)} with the ${LINK_SOURCES.find(([x]) => x === link.source)?.[1].toLowerCase()}.`
              : `On each ${link.source === "low" ? "bass hit" : link.source === "mid" ? "mid hit" : link.source === "high" ? "high hit" : link.source === "downbeat" ? "bar" : "beat"} → ${link.mode === "step" ? "next" : "a random"} value of: ${steps.map((x) => (caps?.length && link.useRanges ? `${x} (${capabilityAt(info?.channel, x) ?? ""})` : x)).join(", ")}`}
            {". "}Active while sound control is on; the fader takes over when it's off.
          </p>
          {!cfg.sound.enabled && <p className="warn">Sound control is off — switch it on (Virtual Console) for linked channels to follow the music.</p>}
          {laser && !cfg.sound.allowLasers && <p className="warn">This is a laser fixture: it only follows the music once “Allow lasers” is switched on in sound control.</p>}
        </>
      )}
    </div>
  );
}

// ───────────────────────── Fixtures ─────────────────────────

function Fixtures({ l }: { l: LightingService }) {
  const cfg = useLightingConfig(l);
  const universes = cfg.universes.map((u) => u.universe);
  const [defId, setDefId] = useState(l.defs[0].id);
  const def = l.defs.find((d) => d.id === defId)!;
  const [mode, setMode] = useState(def.modes[0].name);
  const modeDef = def.modes.find((m) => m.name === mode) ?? def.modes[0];
  const [universe, setUniverse] = useState(universes[0] ?? 1);
  const [name, setName] = useState("");
  const [address, setAddress] = useState<number>(1);
  const [editing, setEditing] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ text: string; overlap?: PatchedFixture } | null>(null);
  const [mapU, setMapU] = useState(universes[0] ?? 1);

  // Suggest the next free address whenever the fixture type/mode/universe changes (not while editing).
  useEffect(() => {
    if (editing) return;
    setAddress(l.suggestAddress(universe, modeDef.channels.length) ?? 1);
  }, [l, universe, modeDef.channels.length, editing, cfg.fixtures.length]);

  const reset = () => {
    setEditing(null);
    setName("");
    setProblem(null);
  };
  const save = (allowOverlap = false) => {
    const f: PatchedFixture = {
      id: editing ?? `fx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || `${def.model} ${cfg.fixtures.filter((x) => x.defId === def.id).length + 1}`,
      defId: def.id,
      mode: modeDef.name,
      universe,
      address,
      channelCount: modeDef.channels.length,
    };
    const r = l.saveFixture(f, allowOverlap);
    if (r.ok) reset();
    else if (r.overlaps) setProblem({ text: `Addresses ${address}–${address + f.channelCount - 1} overlap ${r.overlaps.map((o) => `${o.name} (${addressRange(o).join("–")})`).join(", ")}.`, overlap: f });
    else setProblem({ text: r.error ?? "Can't save this fixture" });
  };
  const edit = (f: PatchedFixture) => {
    setEditing(f.id);
    setDefId(f.defId);
    setMode(f.mode);
    setUniverse(f.universe);
    setAddress(f.address);
    setName(f.name);
    setProblem(null);
  };
  const mapUniverse = universes.includes(mapU) ? mapU : universes[0];
  const occ = useMemo(() => {
    const cells: { f: PatchedFixture; clash: boolean }[][] = Array.from({ length: 513 }, () => []);
    for (const f of cfg.fixtures) if (f.universe === mapUniverse) for (let a = f.address; a < f.address + f.channelCount && a <= 512; a++) cells[a].push({ f, clash: false });
    return cells;
  }, [cfg.fixtures, mapUniverse]);

  return (
    <div className="lx-fixtures">
      <QlcImport l={l} />
      <section className="lx-panel">
        <h4>{editing ? "Edit fixture" : "Add fixture"}</h4>
        <div className="lx-form">
          <label>
            Fixture
            <select
              value={defId}
              onChange={(e) => {
                setDefId(e.target.value);
                setMode(l.defs.find((d) => d.id === e.target.value)!.modes[0].name);
              }}
            >
              {l.defs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.manufacturer} — {d.model}
                </option>
              ))}
            </select>
          </label>
          <label>
            Mode
            <select value={modeDef.name} onChange={(e) => setMode(e.target.value)}>
              {def.modes.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Name
            <input value={name} placeholder={`${def.model} ${cfg.fixtures.filter((x) => x.defId === def.id).length + 1}`} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Universe
            <select value={universe} onChange={(e) => setUniverse(Number(e.target.value))}>
              {universes.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
          <label>
            Start address
            <input type="number" min={1} max={512} value={address} onChange={(e) => setAddress(Math.max(1, Math.min(512, Number(e.target.value) || 1)))} />
          </label>
          <label>
            Channels
            <input value={`${modeDef.channels.length}  (DMX ${address}–${address + modeDef.channels.length - 1})`} readOnly />
          </label>
        </div>
        <p className="hint lx-chlist">{modeDef.channels.map((c, i) => `${i + 1} ${c.name}`).join(" · ")}</p>
        {problem && (
          <div className="lx-warn">
            ⚠ {problem.text}
            {problem.overlap && (
              <button className="tiny" onClick={() => save(true)}>
                Overlap anyway
              </button>
            )}
          </div>
        )}
        <div className="lx-row">
          <button className="primary" onClick={() => save(false)}>
            {editing ? "Save fixture" : "Add fixture"}
          </button>
          {editing && <button onClick={reset}>Cancel</button>}
        </div>
      </section>

      <section className="lx-panel lx-grow">
        <h4>Patched fixtures ({cfg.fixtures.length})</h4>
        <table className="lx-table">
          <thead>
            <tr>
              <th />
              <th>Name</th>
              <th>Manufacturer</th>
              <th>Model</th>
              <th>Mode</th>
              <th>Univ.</th>
              <th>DMX</th>
              <th>Ch</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {cfg.fixtures.map((f) => {
              const d = l.defs.find((x) => x.id === f.defId);
              return (
                <tr key={f.id} className={editing === f.id ? "selected" : ""}>
                  <td>
                    <span className="lx-swatch" style={{ background: fixtureColour(f.id) }} />
                  </td>
                  <td>
                    {f.name}
                    {d?.laser && <span className="lx-badge laser">LASER</span>}
                    {d?.placeholder && <span className="lx-badge todo" title="Import this fixture's QLC+ definition (.qxf) to give its channels their real functions">NEEDS DEFINITION</span>}
                    {f.modifiers?.some((m) => m.curve === "invert") && <span className="lx-badge" title="Inverted channel(s), as in QLC+">INV</span>}
                  </td>
                  <td>{d?.manufacturer ?? "?"}</td>
                  <td>{d?.model ?? f.defId}</td>
                  <td className="hint">{f.mode}</td>
                  <td>{f.universe}</td>
                  <td className="mono">{addressRange(f).join("–")}</td>
                  <td>{f.channelCount}</td>
                  <td className="row-actions">
                    <button className="tiny" onClick={() => edit(f)}>
                      Edit
                    </button>
                    <button className="tiny" onClick={() => l.removeFixture(f.id)}>
                      Remove
                    </button>
                  </td>
                </tr>
              );
            })}
            {cfg.fixtures.length === 0 && (
              <tr>
                <td colSpan={9} className="hint">
                  No fixtures yet. Pick a fixture type on the left and add it.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section className="lx-panel">
        <h4>
          Address map — universe{" "}
          <select value={mapUniverse} onChange={(e) => setMapU(Number(e.target.value))}>
            {universes.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </h4>
        <div className="lx-map" role="grid" aria-label="DMX address map">
          {Array.from({ length: 512 }, (_, i) => i + 1).map((a) => {
            const c = occ[a];
            const clash = c.length > 1;
            return (
              <span
                key={a}
                className={`lx-cell ${c.length ? "used" : ""} ${clash ? "clash" : ""}`}
                style={c.length && !clash ? { background: fixtureColour(c[0].f.id) } : undefined}
                title={c.length ? `${a}: ${c.map((x) => x.f.name).join(" + ")}${clash ? " (overlap!)" : ""}` : `${a}: free`}
              >
                {a % 32 === 1 ? a : ""}
              </span>
            );
          })}
        </div>
      </section>
    </div>
  );
}

/** Import a QLC+ fixture list / workspace and fixture definitions (several files at once). */
function QlcImport({ l }: { l: LightingService }) {
  const cfg = useLightingConfig(l);
  const [replace, setReplace] = useState(true);
  const [report, setReport] = useState<QlcImportReport | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const need = cfg.fixtures.filter((f) => findDef(l.defs, f.defId)?.placeholder);
  const run = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = await Promise.all([...files].map(async (f) => ({ name: f.name, text: await f.text() })));
    setReport(l.importQlc(list, { replaceFixtures: replace && list.some((f) => /<FixtureList|<Workspace/.test(f.text.slice(0, 600))) }));
    if (input.current) input.current.value = "";
  };
  return (
    <section className="lx-panel lx-qlc">
      <h4>Import from QLC+</h4>
      <div className="lx-row">
        <button className="primary" onClick={() => input.current?.click()}>
          Choose QLC+ files…
        </button>
        <input ref={input} type="file" multiple accept=".qxfl,.qxw,.qxf,.xml,.txt" hidden onChange={(e) => void run(e.target.files)} />
        <label className="lx-check">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace my current fixtures with the imported list
        </label>
      </div>
      <p className="hint">
        Select your fixture list (<b>.qxfl</b>) or workspace (<b>.qxw</b>) <i>and</i> the fixture definitions (<b>.qxf</b>) together. On the computer with QLC+ your own
        definitions are in <code>%USERPROFILE%\QLC+\Fixtures</code> (Windows), <code>~/Library/Application Support/QLC+/Fixtures</code> (Mac) or{" "}
        <code>~/.qlcplus/fixtures</code> (Linux). Addresses and universes are converted from QLC+'s 0-based numbers.
      </p>
      {need.length > 0 && (
        <div className="lx-warn">
          ⚠ {need.length} fixture(s) still need their definition, so their channels are “unknown” and nothing automatic drives them:{" "}
          {[...new Set(need.map((f) => { const d = findDef(l.defs, f.defId); return `${d?.manufacturer} ${d?.model}`; }))].join(", ")}
        </div>
      )}
      {report && (
        <div className="lx-report">
          <b>
            Imported {report.fixtures} fixture(s){report.definitions.length ? `, ${report.definitions.length} definition(s)` : ""}.
          </b>
          {report.definitions.length > 0 && <div>Definitions: {report.definitions.join(" · ")}</div>}
          {report.skipped.map((s) => (
            <div key={s} className="hint">
              Skipped — {s}
            </div>
          ))}
          {report.notes.map((n) => (
            <div key={n} className="hint">
              Note — {n}
            </div>
          ))}
          {report.errors.map((e) => (
            <div key={e} className="lx-warn">
              ✖ {e}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ───────────────────────── Inputs / Outputs ─────────────────────────

function InputsOutputs({ l }: { l: LightingService }) {
  const cfg = useLightingConfig(l);
  useLightingStatus(l);
  const desktop = !!window.dbdjDesktop?.lighting;
  const set = (u: number, patch: Partial<UniverseIo>) => l.setIo(u, patch);
  return (
    <div className="lx-io">
      <table className="lx-table">
        <thead>
          <tr>
            <th>Universe</th>
            <th>Input</th>
            <th>Output</th>
            <th>Settings</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {cfg.universes.map((io) => {
            const st = l.statusOf(io.universe);
            return (
              <tr key={io.universe}>
                <td className="lx-univ">{io.universe}</td>
                <td>
                  <select value={io.input} onChange={(e) => set(io.universe, { input: e.target.value as InputKind })}>
                    {(Object.keys(INPUT_LABELS) as InputKind[]).map((k) => (
                      <option key={k} value={k} disabled={k === "artnet" && !desktop}>
                        {INPUT_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  {io.input === "artnet" && (
                    <div className="lx-sub">
                      from port-address{" "}
                      <input type="number" min={0} max={32767} value={io.artnet.inputPortAddress} onChange={(e) => set(io.universe, { artnet: { ...io.artnet, inputPortAddress: Number(e.target.value) } })} />
                    </div>
                  )}
                </td>
                <td>
                  <select value={io.output} onChange={(e) => set(io.universe, { output: e.target.value as OutputKind })}>
                    {(Object.keys(OUTPUT_LABELS) as OutputKind[]).map((k) => (
                      <option key={k} value={k} disabled={(k === "artnet" || k === "sacn") && !desktop}>
                        {OUTPUT_LABELS[k]}
                        {(k === "artnet" || k === "sacn") && !desktop ? " (desktop app)" : ""}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="lx-settings">
                  {io.output === "artnet" && (
                    <>
                      <label>
                        Node IP{" "}
                        <input value={io.artnet.host} placeholder="255.255.255.255" onChange={(e) => set(io.universe, { artnet: { ...io.artnet, host: e.target.value } })} />
                      </label>
                      <label>
                        Art-Net universe (port-address){" "}
                        <input type="number" min={0} max={32767} value={io.artnet.portAddress} onChange={(e) => set(io.universe, { artnet: { ...io.artnet, portAddress: Number(e.target.value) } })} />
                      </label>
                    </>
                  )}
                  {io.output === "sacn" && (
                    <>
                      <label>
                        sACN universe{" "}
                        <input type="number" min={1} max={63999} value={io.sacn.universe} onChange={(e) => set(io.universe, { sacn: { ...io.sacn, universe: Number(e.target.value) } })} />
                      </label>
                      <label>
                        Priority <input type="number" min={0} max={200} value={io.sacn.priority} onChange={(e) => set(io.universe, { sacn: { ...io.sacn, priority: Number(e.target.value) } })} />
                      </label>
                      <label>
                        Unicast IP (optional) <input value={io.sacn.host ?? ""} placeholder="multicast" onChange={(e) => set(io.universe, { sacn: { ...io.sacn, host: e.target.value } })} />
                      </label>
                    </>
                  )}
                  {io.output === "usb-pro" && (
                    <>
                      <button onClick={() => void l.usb.connect()} disabled={l.usb.state === "unavailable"}>
                        {l.usb.state === "connected" || l.usb.state === "sending" ? "Reconnect USB DMX" : "Connect USB DMX interface"}
                      </button>
                      <span className="hint">
                        {l.usb.mode === "pro"
                          ? "Mode: Enttec Pro protocol (the interface confirmed it)."
                          : l.usb.mode === "open"
                            ? "Mode: Open DMX — the app generates the DMX signal (~35 frames/s)."
                            : "Detects the type automatically: Enttec DMX USB Pro-compatible, or Open DMX (bare FTDI cable)."}
                      </span>
                    </>
                  )}
                </td>
                <td>
                  <div>
                    Out: <StatusDot state={st.output} />
                  </div>
                  {io.input !== "none" && (
                    <div>
                      In: <StatusDot state={st.input} />
                    </div>
                  )}
                  {st.detail && <div className="hint lx-detail">{st.detail}</div>}
                </td>
                <td>
                  <button className="tiny" disabled={cfg.universes.length <= 1} onClick={() => l.removeUniverse(io.universe)} title="Remove universe (and its fixtures)">
                    ×
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="lx-row">
        <button onClick={() => l.addUniverse()}>+ Add universe</button>
        <label>
          On exit / disconnect{" "}
          <select value={cfg.exitBehaviour} onChange={(e) => l.setExitBehaviour(e.target.value as "blackout" | "hold")}>
            <option value="blackout">DMX output → 0 (safe)</option>
            <option value="hold">Hold last look</option>
          </select>
        </label>
      </div>
      <p className="hint">
        Art-Net and sACN are sent by the desktop app over your network (Art-Net port 6454, sACN multicast 239.255.x.x:5568). “Connected” for Art-Net means a node answered
        ArtPoll; if it stays silent (many nodes never answer) or for sACN, which has no acknowledgement, it shows “Sending”. USB DMX works with Enttec Pro-compatible interfaces (they confirm, so “Connected”) and bare FTDI “Open DMX” cables (output only, so “Sending”); other USB chipsets need a companion
        service and aren't supported yet (see docs/LIGHTING.md).
      </p>
    </div>
  );
}
