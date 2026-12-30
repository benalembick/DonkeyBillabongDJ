import { lazy, Suspense, useEffect, useReducer, useState, type ReactNode } from "react";
import { useApp } from "../context";
import { Knob, PkPanel, Seg } from "./widgets";
import { EASY_PANELS, LIVE_PANELS, PRO_PANELS, usePkLayout, type LiveLayout, type PkTab } from "./layout";
import { ChordPads } from "./ChordPads";
import { SynthEditor } from "./SynthEditor";
import { WaveformEditor } from "./WaveformEditor";
import { DrumGrid, StepSequencer } from "./RhythmViews";
import { MusicalContextCard, SmartPlayPanel } from "../PerformanceKeysSmart";
import { SoundDiagnostics, SoundPanel } from "../PerformanceKeysSound";
import { DrumMachinePanel, SamplerPanel } from "../PerformanceKeysSampler";
import { LivePresetsPanel, PatternEditor, RhythmPanel } from "../PerformanceKeysRhythm";
import { RemixPanel } from "../PerformanceKeysRemix";
import { RecorderPanel } from "../PerformanceKeysRecord";
import { AudioRecordPanel, PublishedPanel } from "../PerformanceKeysAudio";
import { ShowPanel } from "../PerformanceKeysShow";
import { StageLinkPanel } from "../PerformanceKeysMapping";
import { SessionsPanel, SharePanel } from "../PerformanceKeysSessions";
import { SessionCards } from "./SessionCards";
import { CompEditor } from "./CompEditor";
import { HardwareAcceptance } from "./HardwareAcceptance";
import { QuickStart, quickStartHidden, setQuickStartHidden } from "./QuickStart";
import { KeyboardDiagram, LaunchpadDiagram } from "./HardwareMap";
import { LayersPanel, PacksPanel } from "../PerformanceKeysPacks";
import { MacrosPanel, ZonesPanel } from "../PerformanceKeysFx";
import { ControlSurface, DevicesPanel, MidiMonitor, ParametersPanel, ProfilesPanel } from "../PerformanceKeysSettings";

const VirtualStageTab = lazy(() => import("../lighting/VirtualStageTab").then((m) => ({ default: m.VirtualStageTab })));

/** Existing panels keep their own controls; this strips their old boxes so they sit inside the new panel chrome. */
const L = ({ children }: { children: ReactNode }) => <div className="pkx-legacy">{children}</div>;

/** Sound shaping knobs bound to the real Performance Keys parameters (they are the same ones the hardware knobs and macros drive). */
const SOUND_KNOBS: { id: string; label: string }[] = [
  { id: "pk.filter.cutoff", label: "Cutoff" }, { id: "pk.filter.resonance", label: "Resonance" }, { id: "pk.attack", label: "Attack" }, { id: "pk.release", label: "Release" },
  { id: "pk.reverb", label: "Reverb" }, { id: "pk.delay", label: "Delay" }, { id: "pk.fx.mix", label: "FX mix" }, { id: "pk.arp.rate", label: "Arp rate" },
];
function SoundKnobs({ ids }: { ids?: string[] }) {
  const { performanceKeys: pk } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => pk.subscribe(() => tick()), [pk]);
  return <div className="pkx-knobs wide" role="group" aria-label="Sound controls">{SOUND_KNOBS.filter((k) => !ids || ids.includes(k.id)).map((k) => <Knob key={k.id} label={k.label} value={pk.getParam(k.id) ?? 0.5} def={0.5} onChange={(v) => pk.setParam(k.id, v)} tone="blue" />)}</div>;
}

/** Quick instrument chooser used on the Live workspace. */
function InstrumentQuick() {
  const { performanceSound: s } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { void s.prepare(); const a = s.library.subscribe(() => tick()), b = s.on("change", () => tick()); return () => { a(); b(); }; }, [s]);
  const lib = s.library; const active = lib.active(); const st = s.getStatus();
  return (
    <div>
      <div className="pkx-row">
        <select value={active.id} onChange={(e) => s.selectPreset(e.target.value)} aria-label="Instrument">{lib.all().map((p) => <option key={p.id} value={p.id}>{p.favourite ? "★ " : ""}{p.name}</option>)}</select>
        <button aria-pressed={active.favourite} aria-label={active.favourite ? "Remove from favourites" : "Add to favourites"} onClick={() => lib.setFavourite(active.id, !active.favourite)}>{active.favourite ? "★" : "☆"}</button>
        <button onClick={() => { const n = lib.next(); s.selectPreset(n.id); }} title="Next instrument">Next ▸</button>
        <span className="hint" role="status">{st.state === "ready" ? "● ready" : st.state === "preparing" ? "… preparing" : st.state === "fault" ? "✖ stopped" : st.state === "unavailable" ? "✖ audio unavailable" : "○ idle"}</span>
        {st.state === "fault" && <button onClick={() => void s.reset()}>Reset sound</button>}
      </div>
      <small className="hint">{active.description} · {active.layers.length} layer{active.layers.length > 1 ? "s" : ""}</small>
      <SoundKnobs ids={["pk.filter.cutoff", "pk.reverb", "pk.delay", "pk.fx.mix"]} />
    </div>
  );
}

/** Compact session recall for the Live workspace; the full manager is in the Sessions workspace. */
function SessionQuick() {
  const { sessions } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  const [when, setWhen] = useState<"now" | "beat" | "bar">("now"); const [msg, setMsg] = useState("");
  useEffect(() => sessions.on(() => tick()), [sessions]);
  const list = sessions.list(); const activeId = sessions.activeId(); const active = activeId ? sessions.get(activeId) : null;
  const go = (id: string) => { const r = sessions.activate(id, when); setMsg(r.scheduled ? `Will switch on the next ${when}.` : r.ok ? (r.warnings.length ? r.warnings.join(" ") : "Session recalled.") : r.warnings.join(" ")); };
  const i = list.findIndex((x) => x.id === activeId);
  return (
    <div>
      <div className="pkx-row"><b>{active ? active.name : "No session recalled yet"}</b>{active && <small className="hint">{active.note}</small>}</div>
      <div className="pkx-row">
        <select value={activeId ?? ""} onChange={(e) => e.target.value && go(e.target.value)} aria-label="Recall a session"><option value="">Choose a session…</option>{list.map((x) => <option key={x.id} value={x.id}>{x.favourite ? "★ " : ""}{x.name}</option>)}</select>
        <button onClick={() => go(list[(i + list.length - 1) % list.length]!.id)} aria-label="Previous session">◂</button><button onClick={() => go(list[(i + 1) % list.length]!.id)} aria-label="Next session">▸</button>
        <label>Switch <select value={when} onChange={(e) => setWhen(e.target.value as "now" | "beat" | "bar")} aria-label="When to switch"><option value="now">immediately</option><option value="beat">next beat</option><option value="bar">next bar</option></select></label>
      </div>
      {msg && <small className="hint" role="status">{msg}</small>}
    </div>
  );
}

function PanelGrid({ children, cols = 2 }: { children: ReactNode; cols?: 1 | 2 | 3 }) { return <div className={`pkx-grid cols-${cols}`}>{children}</div>; }

// ────────────────────────── Live ──────────────────────────
function LiveWorkspace() {
  const [lay, store] = usePkLayout();
  const shown = new Set(lay.liveLayout === "easy" ? EASY_PANELS : lay.liveLayout === "pro" ? PRO_PANELS : lay.livePanels);
  const panels: Record<string, ReactNode> = {
    session: <PkPanel key="session" id="live.session" title="Active session" tone="blue"><SessionQuick /></PkPanel>,
    instrument: <PkPanel key="instrument" id="live.instrument" title="Instrument" tone="blue"><InstrumentQuick /></PkPanel>,
    chords: <PkPanel key="chords" id="live.chords" title="Chord pads" tone="green"><ChordPads compact /></PkPanel>,
    drums: <PkPanel key="drums" id="live.drums" title="Drum machine" tone="amber"><L><DrumMachinePanel /></L></PkPanel>,
    samples: <PkPanel key="samples" id="live.samples" title="Sample quick-triggers" tone="amber"><L><SamplerPanel /></L></PkPanel>,
    rhythm: <PkPanel key="rhythm" id="live.rhythm" title="Arpeggiator and patterns" tone="purple"><L><RhythmPanel /></L></PkPanel>,
    macros: <PkPanel key="macros" id="live.macros" title="Macros" tone="pink"><L><MacrosPanel /></L></PkPanel>,
    record: <PkPanel key="record" id="live.record" title="Recording" tone="red"><L><RecorderPanel /></L></PkPanel>,
  };
  return (
    <>
      <QuickStart />
      <div className="pkx-toolbar">
        <Seg<LiveLayout> value={lay.liveLayout} label="Live layout" options={[{ id: "easy", label: "Easy", title: "Instrument, chord pads, drums and macros only" }, { id: "pro", label: "Professional", title: "Every Live panel" }, { id: "custom", label: "Custom", title: "Choose which panels to show" }]} onChange={(v) => store.patch({ liveLayout: v })} tone="pink" />
        {lay.liveLayout === "custom" && <span className="pkx-checks" role="group" aria-label="Panels to show">{LIVE_PANELS.map((p) => <label key={p.id}><input type="checkbox" checked={lay.livePanels.includes(p.id)} onChange={(e) => store.patch({ livePanels: e.target.checked ? [...lay.livePanels, p.id] : lay.livePanels.filter((x) => x !== p.id) })} /> {p.label}</label>)}</span>}
      </div>
      <PanelGrid cols={lay.liveLayout === "easy" ? 2 : 3}>{LIVE_PANELS.filter((p) => shown.has(p.id)).map((p) => panels[p.id])}</PanelGrid>
      {shown.size === 0 && <p className="hint">No panels selected. Tick some above.</p>}
    </>
  );
}

// ────────────────────────── Smart Play ──────────────────────────
function SmartWorkspace() {
  return (
    <PanelGrid cols={2}>
      <PkPanel id="smart.context" title="Key and context" tone="green"><L><MusicalContextCard /></L></PkPanel>
      <PkPanel id="smart.chords" title="Chord pads, inversions and fingering" tone="green"><ChordPads /></PkPanel>
      <PkPanel id="smart.play" title="Play modes, progressions and voicing" tone="green"><L><SmartPlayPanel /></L></PkPanel>
      <PkPanel id="smart.arp" title="Arpeggiator and accompaniment" tone="purple"><L><RhythmPanel /></L></PkPanel>
    </PanelGrid>
  );
}

// ────────────────────────── Instruments ──────────────────────────
function InstrumentsWorkspace() {
  return (
    <PanelGrid cols={1}>
      <PkPanel id="inst.select" title="Instrument selector and layering" tone="blue"><L><SoundPanel /></L></PkPanel>
      <PkPanel id="inst.synth" title="Oscillators, envelope and filter" tone="blue"><SynthEditor /></PkPanel>
      <PkPanel id="inst.fx" title="Performance controls and effects" tone="blue"><SoundKnobs /><small className="hint">These are the same parameters the keyboard knobs and macros move. Reverb, delay and chorus amounts per instrument are set by the preset; these scale them.</small></PkPanel>
      <PkPanel id="inst.sample" title="Sample instruments" tone="amber"><L><LayersPanel /></L></PkPanel>
    </PanelGrid>
  );
}

// ────────────────────────── Rhythm ──────────────────────────
function RhythmWorkspace() {
  return (
    <PanelGrid cols={2}>
      <PkPanel id="rhy.seq" title="Step sequencer" tone="amber"><StepSequencer /></PkPanel>
      <PkPanel id="rhy.drums" title="Drum tracks" tone="amber"><DrumGrid /></PkPanel>
      <PkPanel id="rhy.engine" title="Beat engine, arpeggiator and accompaniment" tone="purple"><L><RhythmPanel /></L></PkPanel>
      <PkPanel id="rhy.machine" title="Drum machine, layers and fills" tone="amber"><L><DrumMachinePanel /></L></PkPanel>
      <PkPanel id="rhy.editor" title="Pattern editor" tone="amber"><L><PatternEditor /></L></PkPanel>
      <PkPanel id="rhy.live" title="Live setups" tone="blue"><L><LivePresetsPanel /></L></PkPanel>
    </PanelGrid>
  );
}

// ────────────────────────── Remix ──────────────────────────
function RemixWorkspace() {
  return (
    <PanelGrid cols={1}>
      <PkPanel id="rmx.remix" title="Deck capture, time-stretch and pitch" tone="amber"><L><RemixPanel /></L></PkPanel>
      <PkPanel id="rmx.wave" title="Waveform and slice editor" tone="amber"><WaveformEditor /></PkPanel>
      <PkPanel id="rmx.sampler" title="Samples, slices, pads and Pitch Play" tone="amber"><L><SamplerPanel /></L></PkPanel>
    </PanelGrid>
  );
}

// ────────────────────────── Recording ──────────────────────────
function RecordingWorkspace() {
  return (
    <PanelGrid cols={1}>
      <PkPanel id="rec.midi" title="MIDI takes, piano roll and export" tone="red"><L><RecorderPanel /></L></PkPanel>
      <PkPanel id="rec.audio" title="Audio recording and Production Studio" tone="red"><L><AudioRecordPanel /></L></PkPanel>
      <PkPanel id="rec.comp" title="Multitrack audio and take comping" tone="red"><L><CompEditor /></L></PkPanel>
      <PkPanel id="rec.pub" title="Published to Keys" tone="red"><L><PublishedPanel /></L></PkPanel>
    </PanelGrid>
  );
}

// ────────────────────────── Visuals ──────────────────────────
/** The full Virtual Stage (the same component as Lighting → Virtual Stage), loaded only when asked for so the 3D view costs nothing otherwise. */
function EmbeddedStage() {
  const [on, setOn] = useState(false);
  return (
    <div>
      <label><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Show the full Virtual Stage here</label>
      <span className="hint"> The same stage as Lighting → Virtual Stage: it mirrors the lights while you play and never sends DMX itself. Left off it uses no graphics time.</span>
      {on && <div className="pkx-stage"><Suspense fallback={<span className="hint">Loading the stage…</span>}><VirtualStageTab /></Suspense></div>}
    </div>
  );
}

function VisualsWorkspace() {
  return (
    <PanelGrid cols={1}>
      <PkPanel id="vis.show" title="Show presets, musical mappings and macro targets" tone="pink"><L><ShowPanel /></L></PkPanel>
      <PkPanel id="vis.stage" title="Virtual Stage" tone="pink"><L><EmbeddedStage /></L></PkPanel>
      <PkPanel id="vis.map" title="Virtual Stage floating preview" tone="pink"><L><StageLinkPanel /></L></PkPanel>
    </PanelGrid>
  );
}

// ────────────────────────── Sessions ──────────────────────────
function SessionsWorkspace() {
  return (
    <PanelGrid cols={2}>
      <PkPanel id="ses.cards" title="Session cards" tone="blue"><SessionCards /></PkPanel>
      <PkPanel id="ses.list" title="Sessions" tone="blue"><L><SessionsPanel /></L></PkPanel>
      <PkPanel id="ses.share" title="Portable packages and sharing" tone="blue"><L><SharePanel /></L></PkPanel>
    </PanelGrid>
  );
}

// ────────────────────────── Packs ──────────────────────────
function PacksWorkspace() {
  return (
    <PanelGrid cols={1}>
      <PkPanel id="pck.mgr" title="Performance packs" tone="blue"><L><PacksPanel /></L></PkPanel>
    </PanelGrid>
  );
}

// ────────────────────────── Settings ──────────────────────────
function SettingsWorkspace() {
  const [lay, store] = usePkLayout();
  return (
    <PanelGrid cols={2}>
      <PkPanel id="set.accept" title="Hardware acceptance" tone="grey" className="pkx-span2"><L><HardwareAcceptance /></L></PkPanel>
      <PkPanel id="set.dev" title="Connected devices" tone="grey"><DevicesPanel /></PkPanel>
      <PkPanel id="set.ui" title="Workspace" tone="grey">
        <div className="pkx-row"><label>Interface scale <input type="range" min={80} max={140} step={5} value={Math.round(lay.scale * 100)} onChange={(e) => store.patch({ scale: Number(e.target.value) / 100 })} aria-label="Interface scale" /> {Math.round(lay.scale * 100)}%</label>
          <button onClick={() => store.reset()}>Reset layout</button> <button onClick={() => setQuickStartHidden(!quickStartHidden())} title="Shows or hides the four-step Quick start at the top of the Live workspace">Quick start on Live: show / hide</button></div>
        <small className="hint">Panel sizes, which side panels are open and collapsed sections are remembered on this computer.</small>
      </PkPanel>
      <PkPanel id="set.zones" title="Keyboard split zones" tone="grey"><L><ZonesPanel /></L></PkPanel>
      <PkPanel id="set.params" title="Parameters" tone="grey"><ParametersPanel /></PkPanel>
      <PkPanel id="set.hwkeys" title="Keyboard map" tone="grey"><KeyboardDiagram /></PkPanel>
      <PkPanel id="set.hwlp" title="Launchpad MK2 map" tone="grey"><LaunchpadDiagram /></PkPanel>
      <PkPanel id="set.surface" title="Control mapping and MIDI Learn" tone="grey"><ControlSurface /></PkPanel>
      <PkPanel id="set.profiles" title="Keyboard profiles" tone="grey"><ProfilesPanel /></PkPanel>
      <PkPanel id="set.diag" title="Audio diagnostics and latency" tone="grey"><L><SoundDiagnostics /></L></PkPanel>
      <PkPanel id="set.midi" title="MIDI monitor" tone="grey"><MidiMonitor /></PkPanel>
    </PanelGrid>
  );
}

export function Workspace({ tab }: { tab: PkTab }) {
  switch (tab) {
    case "live": return <LiveWorkspace />;
    case "smart": return <SmartWorkspace />;
    case "instruments": return <InstrumentsWorkspace />;
    case "rhythm": return <RhythmWorkspace />;
    case "remix": return <RemixWorkspace />;
    case "recording": return <RecordingWorkspace />;
    case "visuals": return <VisualsWorkspace />;
    case "sessions": return <SessionsWorkspace />;
    case "packs": return <PacksWorkspace />;
    case "settings": return <SettingsWorkspace />;
  }
}
