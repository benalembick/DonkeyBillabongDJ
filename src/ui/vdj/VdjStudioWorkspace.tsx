/**
 * VDJ Studio — Live Visuals workspace (VD1D). A thin view over the VdjStudio controller: every control calls a controller method and
 * every displayed value is read from its state. Opening the workspace attaches the renderer to the preview canvas; closing it releases
 * everything. Nothing here touches deck transport, so opening or closing it cannot interrupt music.
 */
import type { ReactNode } from "react";
import { LayerComposer } from "./LayerComposer";
import { PerformancePanel } from "./PerformancePanel";
import { StageEditor } from "./StageEditor";
import { AnimationDock } from "./AnimationDock";
import { ShowDesigner } from "./ShowDesigner";
import { UnifiedPanel } from "./UnifiedPanel";
import { ResizeHandle } from "../library/ResizeHandle";
import { AudienceOutputTab, AudienceQuickBar } from "./AudienceOutputPanel";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useApp } from "../context";
import { FACTORY_PALETTES, type Palette } from "../../vdj/palette/palette";
import { FACTORY_PRESETS, BOOSTABLE_PARAM_IDS, GLOBAL_COVERED_PARAM_IDS, GLOBAL_PARAM_SPECS, variationById } from "../../vdj/presets/registry";
import type { ParamSpec } from "../../vdj/presets/types";
import { RESPONSE_PARAM_SPECS, RESPONSE_STYLE_DESCRIPTIONS, RESPONSE_STYLE_NAMES, RESPONSE_WEIGHT_IDS } from "../../vdj/presets/response";
import { CAMERA_MODES, CAMERA_MODE_HINTS, CAMERA_MODE_LABELS, cameraCapabilities } from "../../vdj/camera/cameraService";
import { FRAMING_STYLE_NAMES } from "../../vdj/camera/framing";
import { EVOLUTION_MODE_NAMES } from "../../vdj/presets/formations";
import { CLASSIC_DEMOS, DEMO_CONFIGS, FORMATION_SETS, paramEnum } from "../../vdj/presets/creative";
/** Controls that act on one formation only (greyed out otherwise): preset:param -> formation index and name. */
const FORMATION_GATE: Record<string, { kind: number; name: string }> = {
  "factory.magnetic-universe:fieldDens": { kind: 1, name: "Magnetic arcs" }, "factory.magnetic-universe:fieldSpace": { kind: 1, name: "Magnetic arcs" }, "factory.magnetic-universe:fieldVar": { kind: 1, name: "Magnetic arcs" },
  "factory.magnetic-universe:ringCount": { kind: 2, name: "Orbital rings" }, "factory.magnetic-universe:ringSpace": { kind: 2, name: "Orbital rings" }, "factory.magnetic-universe:ringIncl": { kind: 2, name: "Orbital rings" }, "factory.magnetic-universe:ringIndep": { kind: 2, name: "Orbital rings" }, "factory.magnetic-universe:ringSpeedVar": { kind: 2, name: "Orbital rings" },
  "factory.magnetic-universe:cenN": { kind: 5, name: "Interacting fields" }, "factory.magnetic-universe:cenSep": { kind: 5, name: "Interacting fields" }, "factory.magnetic-universe:cenInter": { kind: 5, name: "Interacting fields" }, "factory.magnetic-universe:cenMove": { kind: 5, name: "Interacting fields" }, "factory.magnetic-universe:cenBal": { kind: 5, name: "Interacting fields" }, "factory.magnetic-universe:cenMusic": { kind: 5, name: "Interacting fields" },
  "factory.cosmic-drift:formCopies": { kind: 3, name: "Triangle" },
};
/** Parameter -> key in the runtime's requested-versus-effective map. */
const EFFECTIVE_KEY: Record<string, string> = { nodeDensity: "nodeDensity", ringCount: "ringCount" };
import { PROFILE_LABELS, SAFETY_PROFILE_IDS, type SafetyProfileId } from "../../vdj/safety/policy";
import { SOURCE_LABELS, VISUAL_AUDIO_SOURCES, type VisualAudioSource } from "../../vdj/contracts/audioFrame";
import type { QualityChoice, VdjStudio } from "../../vdj/studio/VdjStudio";
import { useConsolePrefs } from "../minidj/MiniConsole";
import { TabIcon } from "./TabIcons";
import "./vdj.css";
import { KaraokeOverlay, KaraokeTab } from "./KaraokeTab";

/** Controls tab navigation (UX-1): an icon for each group and section so a long list of controls can be scanned and jumped through. Glyphs, not emoji, so they take the theme colour. */
const GROUP_ICON: Record<string, string> = {
  "Musical response": "♫", "Camera": "◎", "Formation evolution": "◇", "Musical accents": "✦", "Colour evolution": "◐", "Feedback and trails": "↺",
  "Appearance": "◑", "Look": "◑", "Movement": "➤", "Movement and distortion": "≈", "Evolution": "∞", "Advanced": "⚙", "Particles & fields": "∴",
  "Particles and formations": "∴", "Magnetic fields and orbits": "⊙", "Neural nodes and energy": "⌬", "Organic structure": "❦", "Branching": "⑂",
  "Growth and shape": "❀", "Space travel and star trails": "➶", "Nebula and atmosphere": "☁", "Streams": "≋", "Fluid dynamics": "≈", "Shape": "◠",
  "Ribbon structure": "⥁", "Depth and energy": "◈",
};
const groupSlug = (g: string) => g.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const GROUPS_KEY = "dbdj.vdj.ui.groups.v1";

const FORM_THUMBS = import.meta.glob("../../vdj/presets/thumbnails/formations/*.png", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const formThumb = (prefix: string, k: number) => FORM_THUMBS[`../../vdj/presets/thumbnails/formations/${prefix}-${k}.png`];
const THUMBS = import.meta.glob("../../vdj/presets/thumbnails/*.png", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const thumbFor = (id: string): string | undefined => Object.entries(THUMBS).find(([k]) => k.endsWith(`/${id}.png`))?.[1];

type Tab = "visuals" | "controls" | "library" | "layers" | "show" | "unified" | "perform" | "media" | "karaoke" | "output";
const QUALITY_CHOICES: { id: QualityChoice; label: string }[] = [
  { id: "auto", label: "Auto (adapts to protect audio)" }, { id: "minimal", label: "Minimal" }, { id: "low", label: "Low" }, { id: "standard", label: "Standard" }, { id: "high", label: "High" },
];
const PROFILES = SAFETY_PROFILE_IDS.filter((p) => p !== "custom");
const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

function paletteGradient(p: Palette): string {
  return `linear-gradient(90deg, ${p.stops.map((s) => `${s.color} ${Math.round(s.pos * 100)}%`).join(", ")})`;
}

/** Red warning banner: closes itself after 5 seconds and can be closed with the X. It shows again whenever its condition is switched on anew. */
function TimedBanner({ children, testId }: { children: ReactNode; testId?: string }) {
  const [open, setOpen] = useState(true);
  useEffect(() => { const t = window.setTimeout(() => setOpen(false), 5000); return () => window.clearTimeout(t); }, []);
  if (!open) return null;
  return (
    <div className="vdj-perf-banner vdj-banner-timed" role="alert" data-testid={testId}>
      <span>{children}</span>
      <button className="vdj-banner-x" onClick={() => setOpen(false)} aria-label="Close warning" title="Close">×</button>
    </div>
  );
}

export function VdjStudioWorkspace() {
  const app = useApp();
  const [mdjPrefs, mdjUpdate] = useConsolePrefs();
  const studio: VdjStudio = app.vdjStudio;
  const compRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => { app.layerStudio.bindPreview(compRef.current); return () => app.layerStudio.bindPreview(null); }, [app]);
  const st = useSyncExternalStore(studio.subscribe, studio.getState);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // Other areas can ask for a tab (Lighting → Overview opens "unified"); the request is used once.
  const [tab, setTab] = useState<Tab>(() => {
    const wanted = sessionStorage.getItem("dbdj.vdj.openTab") as Tab | null;
    sessionStorage.removeItem("dbdj.vdj.openTab");
    return wanted ?? "visuals";
  });
  const [panelW, setPanelW] = useState<number>(() => { try { const n = Number(localStorage.getItem("dbdj.vdj.panelW")); return n >= 300 && n <= 1400 ? n : 380; } catch { return 380; } });
  const setPanelWidth = (n: number) => { setPanelW(n); try { localStorage.setItem("dbdj.vdj.panelW", String(n)); } catch { /* ignore */ } };
  const [fullscreen, setFullscreen] = useState(false);
  const [enlarged, setEnlarged] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [saveName, setSaveName] = useState("");

  // Attach on open, release on close. StrictMode double-invocation is handled by the controller's attach token.
  useEffect(() => {
    const c = canvasRef.current; if (!c) return;
    void studio.attach(c);
    const vis = () => { if (!document.hidden) studio.notifyVisible(); };
    document.addEventListener("visibilitychange", vis);
    return () => { document.removeEventListener("visibilitychange", vis); studio.detach(); };
  }, [studio]);

  // Camera input on the preview (CV2B.3B.1): drag = orbit, Shift/middle/right drag = pan, wheel = zoom; with the canvas focused: arrows orbit, Shift+arrows pan, +/- zoom, 0 returns to automatic.
  // Only the canvas reacts, so DJ shortcuts, sliders, preset-grid scrolling, fullscreen, Blackout (B) and transport are untouched.
  const camOn = !!st.camera;
  useEffect(() => {
    const c = canvasRef.current; if (!c || !camOn) return;
    let drag: { x: number; y: number; pan: boolean } | null = null;
    const down = (e: PointerEvent) => { if (e.button > 2) return; drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 1 || e.button === 2 }; try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ } c.focus({ preventScroll: true }); e.preventDefault(); };
    const move = (e: PointerEvent) => {
      if (!drag) return; const r = c.getBoundingClientRect(), dx = (e.clientX - drag.x) / Math.max(1, r.width), dy = (e.clientY - drag.y) / Math.max(1, r.height); drag.x = e.clientX; drag.y = e.clientY;
      if (drag.pan) studio.cameraNudge({ px: -dx * 2, py: dy * 2 }); else studio.cameraNudge({ az: -dx * 2.2, el: dy * 1.4 });
    };
    const up = () => { drag = null; };
    const wheel = (e: WheelEvent) => { e.preventDefault(); studio.cameraNudge({ zoom: Math.max(-0.25, Math.min(0.25, -e.deltaY * 0.0012)) }); };
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; const s = e.shiftKey; let used = true;
      switch (e.key) {
        case "ArrowLeft": s ? studio.cameraNudge({ px: -0.08 }) : studio.cameraNudge({ az: -0.08 }); break;
        case "ArrowRight": s ? studio.cameraNudge({ px: 0.08 }) : studio.cameraNudge({ az: 0.08 }); break;
        case "ArrowUp": s ? studio.cameraNudge({ py: 0.08 }) : studio.cameraNudge({ el: -0.06 }); break;
        case "ArrowDown": s ? studio.cameraNudge({ py: -0.08 }) : studio.cameraNudge({ el: 0.06 }); break;
        case "+": case "=": studio.cameraNudge({ zoom: 0.08 }); break;
        case "-": case "_": studio.cameraNudge({ zoom: -0.08 }); break;
        case "0": studio.cameraResume(); break;
        default: used = false;
      }
      if (used) { e.preventDefault(); e.stopPropagation(); }
    };
    c.addEventListener("pointerdown", down); c.addEventListener("pointermove", move); c.addEventListener("pointerup", up); c.addEventListener("pointercancel", up); c.addEventListener("wheel", wheel, { passive: false }); c.addEventListener("keydown", key); c.addEventListener("contextmenu", (e) => e.preventDefault());
    return () => { c.removeEventListener("pointerdown", down); c.removeEventListener("pointermove", move); c.removeEventListener("pointerup", up); c.removeEventListener("pointercancel", up); c.removeEventListener("wheel", wheel); c.removeEventListener("keydown", key); };
  }, [studio, camOn]);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Blackout hot-key: B while the workspace is focused or fullscreen. Never types into a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "b" || e.key === "B") { if (!e.ctrlKey && !e.metaKey && !e.altKey) { studio.blackout(); e.preventDefault(); } }
      else if (e.key === "Escape" && enlarged) setEnlarged(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [studio, enlarged]);

  const toggleFullscreen = async () => {
    const el = stageRef.current; if (!el) return;
    if (enlarged) { setEnlarged(false); return; }
    if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch { /* already left */ } return; }
    const enlarge = (why: string) => { setEnlarged(true); setMsg(`${why} Showing an enlarged preview inside the window instead (Esc or the on-screen button to close; blackout stays available).`); };
    if (!el.requestFullscreen) { enlarge("Full screen is not available here."); return; }
    // The system may refuse, or never answer (permission handlers): fall back if fullscreen has not begun shortly.
    let entered = false;
    const onChange = () => { entered = document.fullscreenElement === el; };
    document.addEventListener("fullscreenchange", onChange, { once: true });
    const timer = window.setTimeout(() => { if (!entered) enlarge("Full screen did not start."); }, 1200);
    try { await el.requestFullscreen(); entered = document.fullscreenElement === el; if (entered) { window.clearTimeout(timer); setMsg(null); } }
    catch { window.clearTimeout(timer); enlarge("Full screen was refused by the system."); }
  };

  const preset = FACTORY_PRESETS.find((p) => p.id === st.presetId) ?? null;
  const live = st.lifecycle === "running" || st.lifecycle === "paused" || st.lifecycle === "frozen" || st.lifecycle === "recovering";
  const note = msg ?? st.notice;
  const q = query.trim().toLowerCase();

  const sceneParams: ParamSpec[] = useMemo(() => (preset ? preset.params.filter((s) => !GLOBAL_COVERED_PARAM_IDS.has(s.id)) : []), [preset]);

  const [askPerf, setAskPerf] = useState(false);
  // An in-page dialog, not window.confirm(): in Electron a native confirm() can leave form controls unresponsive afterwards.
  const chooseProfile = (p: SafetyProfileId) => { if (p === "performance" && st.profile !== "performance") setAskPerf(true); else studio.setProfile(p); };
  const run = (r: { ok: boolean; reason: string | null }) => setMsg(r.ok ? null : r.reason);

  const fnames = FORMATION_SETS[st.presetId ?? ""]?.names ?? [];
  // Which collapsible groups are open, remembered per visual (this panel's own UI preference, not part of any preset).
  const [groupOpen, setGroupOpen] = useState<Record<string, Record<string, boolean>>>(() => { try { return JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "{}") as Record<string, Record<string, boolean>>; } catch { return {}; } });
  const isGroupOpen = (g: string, def: boolean) => groupOpen[st.presetId ?? ""]?.[g] ?? def;
  const setGroupOpenFor = (g: string, v: boolean) => setGroupOpen((prev) => {
    const pid = st.presetId ?? ""; const next = { ...prev, [pid]: { ...(prev[pid] ?? {}), [g]: v } };
    try { localStorage.setItem(GROUPS_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
    return next;
  });
  const groupProps = (g: string, def: boolean) => ({ id: "vdj-g-" + groupSlug(g), open: isGroupOpen(g, def), onToggle: (e: React.SyntheticEvent<HTMLDetailsElement>) => { const o = e.currentTarget.open; if (o !== isGroupOpen(g, def)) setGroupOpenFor(g, o); } });
  const groupSummary = (g: string, title: React.ReactNode, count: number) => (
    <summary><span className="vdj-ico" aria-hidden>{GROUP_ICON[g] ?? "•"}</span><span className="vdj-sum-t">{title}</span>{count > 0 && <span className="vdj-count" title={`${count} control${count === 1 ? "" : "s"}`}>{count}</span>}</summary>
  );
  const sec = (id: string, icon: string, title: string) => <h3 id={"vdj-sec-" + id} className="vdj-sec"><span className="vdj-ico" aria-hidden>{icon}</span>{title}</h3>;
  const jump = (id: string, group?: string) => { if (group) setGroupOpenFor(group, true); requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }))); };
  const controlsNav = (
    <nav className="vdj-jump" aria-label="Jump to a section of the controls">
      {[{ id: "vdj-sec-output", icon: "☀", label: "Output" }, { id: "vdj-sec-response", icon: "♫", label: "Response" }, { id: "vdj-sec-boost", icon: "⚡", label: "Boost" }, { id: "vdj-sec-timing", icon: "◷", label: "Timing" }].map((x) => (
        <button key={x.id} onClick={() => jump(x.id)} title={`Jump to ${x.label}`}><span aria-hidden>{x.icon}</span> {x.label}</button>
      ))}
      {sceneParams.length > 0 && [...new Set(sceneParams.map((q) => q.group).filter((g): g is string => !!g))].map((g) => (
        <button key={g} onClick={() => jump("vdj-g-" + groupSlug(g), g)} title={`Jump to ${g}`}><span aria-hidden>{GROUP_ICON[g] ?? "•"}</span> {g}</button>
      ))}
    </nav>
  );
  const slider = (spec: ParamSpec, limit: number, label?: string) => {
    const value = st.params[spec.id] ?? spec.def;
    const requested = spec.id in st.params ? value : spec.def;
    if (spec.id === "evoOn") {
      return (
        <label key={spec.id} className="vdj-ext" title="Slowly and deterministically varies rotation, distortion, colour and the source pattern over time. Never changes brightness.">
          <input type="checkbox" checked={value > 0.5} onChange={(e) => studio.setParam("evoOn", e.target.checked ? 1 : 0)} aria-label={spec.label} /> {spec.label}
        </label>
      );
    }
    // controls that only act on one formation are greyed out (with the reason) while another formation is showing
    const gate = FORMATION_GATE[(st.presetId ?? "") + ":" + spec.id];
    const shown = Math.round(st.formation?.effective ?? st.params.formation ?? 0);
    const inactive = gate !== undefined && shown !== gate.kind;
    const gateTitle = inactive ? `Applies to the ${gate!.name} formation (now showing ${(FORMATION_SETS[st.presetId ?? ""]?.names ?? [])[shown] ?? "another formation"})` : undefined;
    const eff = EFFECTIVE_KEY[spec.id] ? st.effective?.[EFFECTIVE_KEY[spec.id]] : undefined;
    const en = paramEnum(st.presetId, spec.id);
    if (en && spec.id !== "formAuto") {
      return (
        <label key={spec.id} className="vdj-slider"><span>{label ?? spec.label}</span>
          <select value={Math.round(value)} onChange={(e) => studio.setParam(spec.id, Number(e.target.value))} aria-label={label ?? spec.label} disabled={inactive} title={gateTitle}>{en.map((n, i) => <option key={n} value={i}>{n}</option>)}</select><output /></label>
      );
    }
    if (spec.min === 0 && spec.max === 1 && spec.step === 1) {   // on/off controls are checkboxes, not 0-1 sliders
      return (
        <label key={spec.id} className="vdj-ext" title={gateTitle ?? (spec.id === "formLock" ? "Keeps the current formation: automatic changes stop and Next formation is ignored until you release it." : undefined)}>
          <input type="checkbox" checked={value > 0.5} disabled={inactive} onChange={(e) => studio.setParam(spec.id, e.target.checked ? 1 : 0)} aria-label={label ?? spec.label} /> {label ?? spec.label}
        </label>
      );
    }
    return (
      <label key={spec.id} className="vdj-slider" title={gateTitle}>
        <span>{label ?? spec.label}</span>
        <input type="range" min={spec.min} max={limit} step={spec.step || 0.01} value={Math.min(requested, limit)} aria-label={label ?? spec.label} disabled={inactive}
          onChange={(e) => studio.setParam(spec.id, Number(e.target.value))} />
        <output>{BOOSTABLE_PARAM_IDS.has(spec.id) && limit <= 1 ? <small className="vdj-tag" title="No boost is available for this visual under the current safety profile">no boost</small> : null} {spec.step === 1 ? value.toFixed(0) : value.toFixed(2)}{eff !== undefined && Math.abs(eff - value) > 0.02 * Math.max(1, Math.abs(value)) ? <small title="Quality or the active formation reduces this while the picture is demanding; your requested value is kept and restored when possible"> · effective {spec.step === 1 ? eff.toFixed(0) : eff.toFixed(2)}</small> : null}{limit < spec.max ? <small title={`Limited to ${limit.toFixed(2)} by the safe operating envelope`}> max {limit.toFixed(2)}</small> : null}</output>
      </label>
    );
  };

  return (
    <div className={`vdj-ws${enlarged ? " vdj-enlarged" : ""}`} data-testid="vdj-workspace">
      {st.extendedRange && <TimedBanner key="ext" testId="vdj-ext-banner">Unassessed range ON: the response sliders go beyond what was safety-assessed. Only the runtime protections (flash-rate limit, brightness caps, smoothing, Blackout) apply. This is not shown to be safe. Press B to black out.</TimedBanner>}
      {st.profile === "performance" && <TimedBanner key="perf">Performance profile active: maximum permitted intensity. Fast flashing and movement can trigger seizures in photosensitive people. Press B to black out.</TimedBanner>}
      {askPerf && (
        <div className="vdj-modal" role="dialog" aria-modal="true" aria-label="Performance profile warning">
          <div className="vdj-modal-box">
            <h3>Use the Performance profile?</h3>
            <p>This allows the fastest, hardest-hitting visuals VDJ Studio permits: every limit is raised to the mandatory ceiling (still under 2.5 flashes per second, at least 360 ms between flashes) and the response, movement and speed boosts reach their maximum.</p>
            <p><b>Strong, fast flashing and movement can trigger seizures in people with photosensitive epilepsy.</b> Only use it when you know your audience and venue are suitable. It is not remembered when the app restarts, and Blackout (B) is always available.</p>
            <div className="vdj-modal-actions">
              <button onClick={() => setAskPerf(false)}>Cancel</button>
              <button className="vdj-blackout" onClick={() => { setAskPerf(false); studio.setProfile("performance"); }}>Use Performance profile</button>
            </div>
          </div>
        </div>
      )}
      <header className="vdj-bar">
        <h2>VDJ Studio <small>Live Visuals</small></h2>
        <span className={`vdj-chip vdj-chip-${st.lifecycle}`} title={st.rendererLabel}>Renderer: {st.lifecycle}{st.engineState !== "none" ? ` / ${st.engineState}` : ""}</span>
        <label>Audio
          <select value={st.audio.source} onChange={(e) => studio.setAudioSource(e.target.value as VisualAudioSource)} aria-label="Audio source">
            {VISUAL_AUDIO_SOURCES.map((s) => <option key={s} value={s}>{SOURCE_LABELS[s]}{s === "demo" ? " (simulated)" : ""}</option>)}
          </select>
        </label>
        <label>Quality
          <select value={st.qualityRequested} onChange={(e) => studio.setQuality(e.target.value as QualityChoice)} aria-label="Quality">
            {QUALITY_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label>Safety profile
          <select value={st.profile} onChange={(e) => chooseProfile(e.target.value as SafetyProfileId)} aria-label="Safety profile">
            {PROFILES.map((p) => <option key={p} value={p}>{PROFILE_LABELS[p]}{p === "family" ? " (default)" : p === "performance" ? " (maximum, opt-in)" : ""}</option>)}
          </select>
        </label>
        <span className="vdj-spacer" />
        <button onClick={() => mdjUpdate({ open: !mdjPrefs.open, collapsed: false })} aria-pressed={mdjPrefs.open} data-testid="mdj-toggle-vdj" title="Show or hide the Mini DJ Console: live deck monitoring (read-only)">Mini DJ</button>
        <button className="vdj-blackout" onClick={() => studio.blackout()} disabled={!live} aria-label="Blackout (B)" title="Blackout — visuals go black immediately. Press B.">BLACKOUT</button>
      </header>

      <div className="vdj-main">
        <section className="vdj-left">
          <div className={`vdj-stage${fullscreen ? " is-fs" : ""}`} ref={stageRef}>
            <canvas ref={canvasRef} width={960} height={540} className="vdj-canvas" aria-label={st.camera ? "Live visual preview. Drag to orbit the camera, Shift-drag to pan, scroll to zoom; arrow keys, plus and minus when focused; 0 returns to the automatic camera." : "Live visual preview"} tabIndex={st.camera ? 0 : undefined} style={st.camera ? { touchAction: "none", cursor: "grab" } : undefined} />
            <canvas ref={compRef} className="vdj-composite" style={{ display: "none" }} aria-label="Layered composition preview" data-testid="vml-preview" />
            <KaraokeOverlay />
            {tab === "layers" && !fullscreen && !enlarged && <StageEditor studio={app.layerStudio} />}
            {st.camera && <div className="vdj-camstatus" role="status">Camera: {st.camera.label}{st.camera.override && <button onClick={() => studio.cameraResume()} title="Return to the automatic camera path (smooth). Keyboard: 0 with the preview focused.">Return to automatic</button>}</div>}
            {(st.blackout || st.lifecycle !== "running") && (
              <div className="vdj-overlay" role="status">
                {st.lifecycle === "failed" ? <b>Renderer stopped</b> : st.lifecycle === "starting" ? <b>Starting…</b> : st.lifecycle === "stopped" ? <b>Stopped</b> : st.lifecycle === "paused" ? <b>Paused</b> : st.blackout ? <b>BLACKOUT</b> : null}
                {st.blackout && live && <button onClick={() => run(studio.restore())}>Restore visuals</button>}
                {st.restricted && <p>{st.restricted}</p>}
              </div>
            )}
            {(fullscreen || enlarged) && (
              <div className="vdj-fs-bar">
                <button className="vdj-blackout" onClick={() => studio.blackout()} aria-label="Blackout (B)">BLACKOUT</button>
                {st.blackout && live && <button onClick={() => run(studio.restore())}>Restore visuals</button>}
                <button onClick={() => void toggleFullscreen()}>{fullscreen ? "Exit full screen" : "Close enlarged view"}</button>
              </div>
            )}
          </div>
          <AudienceQuickBar out={studio.output} />
          {tab === "layers" && <AnimationDock studio={app.layerStudio} />}
          <div className="vdj-status" aria-live="polite">
            <span><b>{st.presetName ?? "—"}</b> · {st.variationName ?? "—"} · {st.paletteName}</span>
            <span>{SOURCE_LABELS[st.audio.source]}{st.audio.status === "simulated" ? " (SIMULATED)" : ""}</span>
            <span>{st.fps ? `${st.fps.toFixed(0)} fps` : "— fps"}{st.frameMs ? ` · p95 ${st.frameMs.toFixed(0)} ms` : ""}</span>
            <span>Quality: {st.qualityRequested === "auto" ? "Auto" : st.qualityRequested}{st.qualityEffective !== st.qualityRequested ? ` → effective ${st.qualityEffective}` : ""}{st.qualityRequested === "auto" && st.qualityState.lastReason ? ` (${st.qualityState.state}; last change: ${st.qualityState.lastReason.replace("frame-rate", "frame rate").replace("audio-health", "audio protection").replace("workload-limit", "remembered limit for this visual").replace("recovered", "recovered")})` : ""}</span>
            <span>Profile: {PROFILE_LABELS[st.profile]}</span>
            {st.feedback && <span title="Measured from the renderer: feedback buffer size and format, render targets in use and passes per frame">Feedback: {st.feedback.width}×{st.feedback.height} {st.feedback.float ? "half-float" : "8-bit"} · {st.feedback.renderTargets} targets · {st.feedback.passesPerFrame} passes</span>}
          </div>
          <div className="vdj-transport">
            <label className="vdj-keep" title="Keep the visual show (and colour sync, Virtual Stage and audience feed) running when you leave this workspace. Blackout still wins."><input type="checkbox" data-testid="vdj-keep-running" checked={st.retainedBy.includes("operator")} onChange={(e) => (e.target.checked ? studio.retain("operator") : studio.release("operator"))} /> Keep running when I leave{st.retainedBy.filter((r) => r !== "operator").length ? ` (also: ${st.retainedBy.filter((r) => r !== "operator").join(", ")})` : ""}</label>
            <button onClick={() => (st.lifecycle === "stopped" ? studio.start() : studio.resume())} disabled={!(st.lifecycle === "stopped" || st.lifecycle === "paused" || st.lifecycle === "frozen")}>{st.lifecycle === "stopped" ? "Start" : "Resume"}</button>
            <button onClick={() => studio.pause()} disabled={st.lifecycle !== "running"}>Pause</button>
            <button onClick={() => studio.freeze()} disabled={st.lifecycle !== "running"} title="Hold the picture still; blackout stays instant">Freeze</button>
            <button onClick={() => void studio.restart()} disabled={st.lifecycle === "closed" || st.lifecycle === "starting"}>Restart</button>
            <button onClick={() => studio.stop()} disabled={!live}>Stop</button>
            <button onClick={() => void toggleFullscreen()} disabled={!live}>{fullscreen || enlarged ? "Exit full screen" : "Full screen"}</button>
            {st.blackout && live && <button className="vdj-restore" onClick={() => run(studio.restore())}>Restore visuals</button>}
          </div>
          {note && <p className="vdj-note" role="status">{note}</p>}
          {st.adjustmentText.length > 0 && <ul className="vdj-adjust">{st.adjustmentText.map((t) => <li key={t}>{t}</li>)}</ul>}

          <div className="vdj-monitor" aria-label="Live audio monitor">
            <div className="vdj-monitor-head">
              <b>Audio monitor</b>
              <span className={`vdj-badge vdj-badge-${st.audio.status}`}>{st.audio.status === "simulated" ? "SIMULATED" : st.audio.status === "live" ? "LIVE" : "NO SIGNAL"}</span>
              <small>{st.audio.statusText}</small>
            </div>
            {st.audio.cal ? (<>
              <div className="vdj-cal-head" data-testid="vdj-cal-status"><span className={`vdj-badge vdj-cal-${st.audio.cal.status.replace(" ", "-").toLowerCase()}`}>{st.audio.cal.status}</span>
                <small>{st.audio.cal.applied ? "Automatic sensitivity: this visual receives the calibrated values." : `Manual sensitivity ×${st.audio.cal.manualGain.toFixed(2)}: this visual receives the uncalibrated values.`}</small></div>
              <div className="vdj-meters" aria-label="Raw levels (fixed reference)" data-testid="vdj-meters-raw">
                {([["Raw bass", st.audio.cal.raw.bass], ["Raw mid", st.audio.cal.raw.mid], ["Raw treble", st.audio.cal.raw.treble], ["RMS", st.audio.level]] as const).map(([n, v]) => (
                  <div key={n} className="vdj-meter"><span>{n}</span><div className="vdj-meter-bar"><i style={{ width: `${Math.round((v ?? 0) * 100)}%`, opacity: 0.55 }} /></div><em>{pct(v)}</em></div>
                ))}
              </div>
              <div className="vdj-meters" aria-label="Calibrated levels" data-testid="vdj-meters-cal">
                {([["Calibrated bass", st.audio.cal.calibrated.bass], ["Calibrated mid", st.audio.cal.calibrated.mid], ["Calibrated treble", st.audio.cal.calibrated.treble], ["Energy", st.audio.cal.energy]] as const).map(([n, v]) => (
                  <div key={n} className="vdj-meter"><span>{n}</span><div className="vdj-meter-bar"><i style={{ width: `${Math.round((v ?? 0) * 100)}%` }} /></div><em>{pct(v)}</em></div>
                ))}
              </div>
              <div className="vdj-beat" data-testid="vdj-cal-facts">
                <span>Effective sensitivity {st.audio.cal.applied ? `${st.audio.cal.gainDb > 0 ? "+" : ""}${st.audio.cal.gainDb.toFixed(1)} dB vs fixed reference` : `manual ×${st.audio.cal.manualGain.toFixed(2)}`}</span>
                <span>Dynamic range {st.audio.cal.rangeDb === null ? "— (still listening)" : `${st.audio.cal.rangeDb.toFixed(1)} dB (estimated, last ~25 s)`}</span>
                <span><span className={`vdj-beat-dot${st.audio.cal.onset ? " on" : ""}`} aria-label="Onset indicator" /> Onset (threshold ×{st.audio.cal.onsetSens.toFixed(2)})</span>
              </div>
            </>) : (
            <div className="vdj-meters">
              {([["Bass", st.audio.bass], ["Mid", st.audio.mid], ["Treble", st.audio.treble], ["RMS", st.audio.level]] as const).map(([n, v]) => (
                <div key={n} className="vdj-meter"><span>{n}</span><div className="vdj-meter-bar"><i style={{ width: `${Math.round((v ?? 0) * 100)}%` }} /></div><em>{pct(v)}</em></div>
              ))}
            </div>)}
            <div className="vdj-beat">
              <span className={`vdj-beat-dot${(st.audio.beat ?? 0) > 0.5 ? " on" : ""}`} aria-label="Beat indicator" />
              <span>BPM {st.audio.bpm === null ? "—" : st.audio.bpm.toFixed(1)}</span>
              <span>Beat confidence {pct(st.audio.beatConfidence)}</span>
              <span>Source: {st.audio.sourceLabel}</span>
              <span>{st.audio.updateHz ? `${st.audio.updateHz.toFixed(0)} Hz analysis` : ""}</span>
            </div>
          </div>
        </section>

        <ResizeHandle label="Resize the Studio panel" value={panelW} min={300} max={1200} grow="left" onChange={setPanelWidth} onDoubleClick={() => setPanelWidth(380)} />
        <aside className="vdj-right" style={{ flexBasis: panelW, maxWidth: "75%" }}>
          <nav className="vdj-tabs" role="tablist">
            {(["visuals", "controls", "library", "layers", "show", "unified", "perform", "media", "karaoke", ...(studio.output ? ["output"] : [])] as Tab[]).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}><TabIcon id={t} />{t === "visuals" ? "Visuals" : t === "controls" ? "Controls" : t === "library" ? "Library" : t === "layers" ? "Creative Studio" : t === "show" ? "Show Designer" : t === "unified" ? "Unified" : t === "perform" ? "Perform" : t === "media" ? "Media" : t === "karaoke" ? "Karaoke" : "Output"}</button>)}
          </nav>

          {tab === "visuals" && (
            <div className="vdj-split">
              <div className="vdj-pane vdj-split-top">
              {(["Classic Visualizers", "Other"] as const).map((grp) => {
                const list = FACTORY_PRESETS.filter((p) => (p.category === "Classic Visualizers") === (grp === "Classic Visualizers"));
                return (
                  <section key={grp} aria-label={grp}>
                    <h3 className="vdj-sec"><span className="vdj-ico" aria-hidden>{grp === "Classic Visualizers" ? "◉" : "❖"}</span>{grp === "Classic Visualizers" ? "Classic Visualizers" : "Other presets"}</h3>
                    <div className="vdj-presets">
                      {list.map((p) => (
                        <button key={p.id} className={`vdj-preset${p.id === st.presetId ? " on" : ""}`} onClick={() => run(studio.selectPreset(p.id))} aria-pressed={p.id === st.presetId} title={`${p.category} — ${p.description}`}>
                          {thumbFor(p.id) ? <img src={thumbFor(p.id)} alt="" /> : <div className="vdj-nothumb" />}
                          <span>{p.name}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
              </div>
              <div className="vdj-pane vdj-dock" aria-label="Variations and colours">
              {preset && <p className="vdj-desc">{preset.description}</p>}
              <h3 className="vdj-sec"><span className="vdj-ico" aria-hidden>❖</span>Variations <small>(⚡ supports boosted response)</small></h3>
              <div className="vdj-vars">
                {(preset?.variations ?? []).map((v) => {
                  const a = studio.availability(v.id);
                  return (
                    <button key={v.id} className={`vdj-var${v.id === st.variationId ? " on" : ""}${a.state === "restricted" ? " restricted" : ""}`} onClick={() => run(studio.selectVariation(v.id))}
                      aria-disabled={a.state === "restricted"} title={a.reason ?? (studio.boostAvailable(v.id).maxB > 1 ? "Supports boosted response under this profile" : "")}>
                      {thumbFor(v.id) ? <img src={thumbFor(v.id)} alt="" className="vdj-var-thumb" /> : null}{v.name}{a.state === "restricted" ? " 🔒" : ""}{a.state !== "restricted" && studio.boostAvailable(v.id).maxB > 1 ? " ⚡" : ""}
                    </button>
                  );
                })}
              </div>
              {(preset?.variations ?? []).filter((v) => studio.availability(v.id).state === "restricted").map((v) => (
                <p key={v.id} className="vdj-restriction"><b>{v.name}:</b> {studio.availability(v.id).reason}</p>
              ))}
              <h3 className="vdj-sec"><span className="vdj-ico" aria-hidden>◐</span>Palettes</h3>
              <div className="vdj-palettes">
                {[...FACTORY_PALETTES, ...st.customPalettes].map((p) => (
                  <button key={p.id} className={`vdj-palette${p.id === st.paletteId ? " on" : ""}`} onClick={() => studio.setPalette(p.id)} aria-pressed={p.id === st.paletteId} title={p.name}>
                    <i style={{ background: paletteGradient(p) }} /><span>{p.name}</span>
                  </button>
                ))}
              </div>
              <div className="vdj-save vdj-save-dock">
                <input type="text" maxLength={48} placeholder="Save these settings as a preset…" value={saveName} onChange={(e) => setSaveName(e.target.value)} aria-label="Preset name" />
                <button onClick={() => { const r = studio.saveCurrentAsVariant(saveName || `${st.variationName ?? "Visual"} (mine)`); run(r); if (r.ok) setSaveName(""); }} title="Saves the current visual, variation, palette and every control setting. Find it again under Library → My saved visuals.">Save preset</button>
              </div>
              </div>
            </div>
          )}

          {tab === "controls" && (
            <div className="vdj-pane">
              <div className="vdj-save vdj-save-dock vdj-save-top">
                <input type="text" maxLength={48} placeholder="Save these settings as a preset…" value={saveName} onChange={(e) => setSaveName(e.target.value)} aria-label="Preset name" />
                <button onClick={() => { const r = studio.saveCurrentAsVariant(saveName || `${st.variationName ?? "Visual"} (mine)`); run(r); if (r.ok) setSaveName(""); }} title="Saves the current visual, variation, palette and every control setting. Find it again under Library → My saved visuals.">Save preset</button>
              </div>
              {controlsNav}
              {sec("output", "☀", "Output")}
              <label className="vdj-slider"><span>Brightness (request)</span>
                <input type="range" min={0} max={1} step={0.01} value={st.requestedBrightness} onChange={(e) => studio.setBrightness(Number(e.target.value))} aria-label="Brightness" />
                <output>{pct(st.requestedBrightness)}<small> applied {pct(st.appliedBrightness)}</small></output></label>
              <label className="vdj-slider"><span>Global intensity (request)</span>
                <input type="range" min={0} max={1} step={0.01} value={st.requestedIntensity} onChange={(e) => studio.setIntensity(Number(e.target.value))} aria-label="Global intensity" />
                <output>{pct(st.requestedIntensity)}<small> applied {pct(st.appliedIntensity)}</small></output></label>
              <p className="vdj-hint">The safety profile decides the applied values; your sliders can only reduce them.</p>
              {sec("response", "♫", "Musical Response")}
              <div data-testid="vdj-musical-response">
                <label className="vdj-ext" title="The visual's sensitivity follows the music: each of bass, mid and treble is normalised against its own recent level, so quiet and loud tracks both move the picture without every passage being pushed to full scale. Silence is never amplified. Visual response only: audio is never changed.">
                  <input type="checkbox" checked={(st.params.sensAuto ?? 1) > 0.5} onChange={(e) => studio.setAutoSensitivity(e.target.checked)} aria-label="Automatic sensitivity" /> Automatic sensitivity
                </label>
                {slider(RESPONSE_PARAM_SPECS.find((q) => q.id === "sensManual") as ParamSpec, 1, "Manual sensitivity (used when automatic is off)")}
                <label className="vdj-slider"><span>Response style</span>
                  <select value={Math.round(st.params.rsStyle ?? 1)} onChange={(e) => studio.setResponseStyle(Number(e.target.value))} aria-label="Response style">{RESPONSE_STYLE_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select><output /></label>
                <p className="vdj-hint">{RESPONSE_STYLE_DESCRIPTIONS[Math.round(st.params.rsStyle ?? 1)]}</p>
                <p className="vdj-hint" data-testid="vdj-response-effective">Requested: {RESPONSE_STYLE_NAMES[Math.round(st.params.rsStyle ?? 1)]}, {(st.params.sensAuto ?? 1) > 0.5 ? "automatic" : `manual ×${Math.pow(2, ((st.params.sensManual ?? 0.5) - 0.5) * 3).toFixed(2)}`} sensitivity. Effective now: {st.audio.cal ? `${st.audio.cal.status}${st.audio.cal.applied ? `, ${st.audio.cal.gainDb > 0 ? "+" : ""}${st.audio.cal.gainDb.toFixed(1)} dB` : ""}` : "no audio yet"}. A style can only shape or reduce the response this visual was assessed with; it never adds gain.</p>
                <div className="vdj-row">
                  <button onClick={() => studio.resetCalibration()} title="Forget what has been learned about the music and listen again. Settings and audio are untouched.">Reset calibration</button>
                  <button onClick={() => studio.resetResponse()} title="Style, weights, speed, smoothing, curve and sensitivity return to their defaults (Balanced, automatic). Nothing else changes.">Reset response settings</button>
                </div>
                <details className="vdj-group" data-testid="vdj-response-advanced">
                  <summary><span className="vdj-ico" aria-hidden>⚙</span><span className="vdj-sum-t">Advanced response controls</span></summary>
                  {RESPONSE_PARAM_SPECS.filter((q) => (RESPONSE_WEIGHT_IDS as readonly string[]).includes(q.id)).map((q) => slider(q, q.max, q.label))}
                  <p className="vdj-hint">Movement and brightness are separate: Movement response scales how far the music drives motion; Brightness response scales only the governed beat and brightness response. Editing any slider makes the style Custom.</p>
                  <div className="vdj-row">
                    <button onClick={() => run(studio.saveCustomResponse())} title="Keeps these twelve response settings as your own style, usable on any visual.">Save as my custom style</button>
                    <button onClick={() => run(studio.applyCustomResponse())} disabled={!st.responseCustom} title="Applies your saved custom style to this visual.">Apply my custom style</button>
                  </div>
                </details>
              </div>
              {sec("boost", "⚡", "Boost and movement")}
              {GLOBAL_PARAM_SPECS.map((s) => slider(s, studio.paramLimit(s), s.label))}
              <p className="vdj-hint">1.00 is the normal response. {st.profile === "reducedMotion" || st.profile === "ambient" ? `${PROFILE_LABELS[st.profile]} does not allow boosting.` : studio.paramLimit(GLOBAL_PARAM_SPECS[1]) > 1 || studio.paramLimit(GLOBAL_PARAM_SPECS[0]) > 1 ? `Boosts are limited to what the safety assessment supports for ${st.variationName} under ${PROFILE_LABELS[st.profile]}: Audio reactivity, Beat response and Movement amount up to ${studio.paramLimit(GLOBAL_PARAM_SPECS[1]).toFixed(2)}×, Speed up to ${studio.paramLimit(GLOBAL_PARAM_SPECS[0]).toFixed(2)}× (using one leaves less for the other). Boosting reduces how far the scene-specific sliders can go.` : `Boosting is not available for ${st.variationName} under ${PROFILE_LABELS[st.profile]}: it was not shown to stay within the implemented safety checks. Try another variation${st.profile === "performance" ? "" : " or the Performance profile"}.`} The bass, mid and treble sliders only reduce.</p>
              {sec("timing", "◷", "Timing")}
              <div className="vdj-timing">
                {(["free", "beat", "bar"] as const).map((m) => <button key={m} onClick={() => studio.setTiming(m)} className={st.timing === m ? "on" : ""} aria-pressed={st.timing === m}>{m === "free" ? "Free" : m === "beat" ? "Beat" : "Bar"}</button>)}
              </div>
              {st.timingFallback && <p className="vdj-hint">Beat timing is unavailable for this source right now; using free time.</p>}
              {sceneParams.length > 0 && (<>
                {sec("visual", "✦", `${preset?.name} controls`)}
                {(
                  <label className="vdj-ext" title="Opt-in. Performance profile only; not remembered. Beyond what was safety-assessed; the runtime protections still apply.">
                    <input type="checkbox" checked={st.extendedRange} disabled={st.profile !== "performance"} onChange={(e) => studio.setExtendedRange(e.target.checked)} aria-label="Unassessed range" />
                    {" "}Unassessed range (more movement){st.profile !== "performance" ? " — needs the Performance profile" : ""}
                  </label>
                )}
                <label className="vdj-ext" title="Performance profile only. Lets looks that failed the automated flash-rate checks (shown with a padlock) be used. The runtime flash governor, brightness cap and Blackout still apply to every look.">
                  <input type="checkbox" checked={st.allowLockedLooks} onChange={(e) => studio.setAllowLockedLooks(e.target.checked)} aria-label="Allow locked looks" data-testid="vdj-allow-locked" />
                  {" "}Allow locked looks (Performance){st.profile !== "performance" ? " — takes effect in the Performance profile" : ""}
                </label>
                {sceneParams.filter((s) => !s.group).map((s) => slider(s, studio.paramLimit(s)))}
                {[...new Set(sceneParams.map((s) => s.group).filter((g): g is string => !!g))].map((g) => g === "Camera" ? (
                  <details key={g} className="vdj-group" {...groupProps(g, true)}>
                    {groupSummary(g, <>Camera — {st.camera?.label ?? "viewpoint"}</>, sceneParams.filter((x) => x.group === "Camera").length)}
                    <label className="vdj-slider"><span>Camera mode</span>
                      <select value={Math.round(st.params.camMode ?? 2)} onChange={(e) => studio.setParam("camMode", Number(e.target.value))} aria-label="Camera mode">
                        {CAMERA_MODES.map((m, i) => <option key={m} value={i}>{CAMERA_MODE_LABELS[m]}</option>)}
                      </select><output /></label>
                    <p className="vdj-hint">{CAMERA_MODE_HINTS[CAMERA_MODES[Math.max(0, Math.min(5, Math.round(st.params.camMode ?? 2)))]]}</p>
                    <p className="vdj-hint" data-testid="vdj-camera-note">{cameraCapabilities(st.presetId ?? undefined).note}</p>
                    {["camSpeed", "camMove", "camDist", "camMusic"].map((id) => { const sp = sceneParams.find((x) => x.id === id); return sp ? slider(sp, studio.paramLimit(sp)) : null; })}
                    <div className="vdj-framing" role="group" aria-label="Framing">
                      <label className="vdj-ext" title="Keeps the formation composed in the frame: it absorbs sustained expansion slowly and never pumps on single beats.">
                        <input type="checkbox" checked={(st.params.frameOn ?? 1) > 0.5} onChange={(e) => studio.setParam("frameOn", e.target.checked ? 1 : 0)} aria-label="Automatic framing" /> Automatic framing
                        <span className="vdj-framing-status" aria-live="off"> — {st.camera?.framing ? ({ off: "Off", stable: "Stable", adjusting: "Adjusting", override: "Manual override", limited: "Limited by camera distance" } as const)[st.camera.framing.status] : "Off"}</span>
                      </label>
                      <div className="vdj-timing" role="group" aria-label="Framing style">
                        {FRAMING_STYLE_NAMES.map((n, i) => <button key={n} className={Math.round(st.params.frameStyle ?? 1) === i ? "on" : ""} aria-pressed={Math.round(st.params.frameStyle ?? 1) === i} disabled={i === 3 && Math.round(st.params.frameStyle ?? 1) !== 3} onClick={() => studio.setFramingStyle(i)} title={i === 0 ? "Closer composition, small margins" : i === 1 ? "Moderate margins, preserves musical expansion" : i === 2 ? "More surrounding space, less clipping" : "You changed an individual framing setting"}>{n}</button>)}
                      </div>
                      {["frameMargin", "frameResp", "framePreserve"].map((id) => { const sp = sceneParams.find((x) => x.id === id); return sp ? slider(sp, studio.paramLimit(sp)) : null; })}
                      <div className="vdj-row"><button onClick={() => studio.resetFraming()} title="Only the framing settings return to this variation's values">Reset framing</button></div>
                    </div>
                    <div className="vdj-row">
                      <button onClick={() => studio.cameraReset()} title="Camera settings back to this variation's own values; any manual override ends smoothly">Reset camera</button>
                      {st.camera?.override && <button onClick={() => studio.cameraResume()} title="Return to the automatic path without changing your settings">Return to automatic</button>}
                    </div>
                    <details className="vdj-group">
                      <summary><span className="vdj-ico" aria-hidden>⚙</span><span className="vdj-sum-t">Advanced camera</span></summary>
                      {["camOrbitR", "camElev", "camAz", "camPanX", "camPanY", "camFov", "camTrack", "camTrackResp", "camSmooth", "camVar"].map((id) => { const sp = sceneParams.find((x) => x.id === id); return sp ? slider(sp, studio.paramLimit(sp)) : null; })}
                      <h4 className="vdj-subhead">Framing (advanced)</h4>
                      {["frameDepth", "frameMinD", "frameMaxD", "frameOffX", "frameOffY"].map((id) => { const sp = sceneParams.find((x) => x.id === id); return sp ? slider(sp, studio.paramLimit(sp)) : null; })}
                      <p className="vdj-hint">{st.presetId === "factory.cosmic-drift" ? "Automatic depth adjustment widens the near-plane fade and caps foreground particle size; Fly Through keeps most foreground crossings. " : ""}Offsets shift what the camera looks at.</p>
                      <p className="vdj-hint">Orbit angle, elevation, pan and zoom are the saved Static-mode viewpoint; in automatic modes dragging the preview adds a temporary override that is never saved. Seeds: the camera seed shapes the camera journey only; the formation seed shapes the particle layout.</p>
                      <label className="vdj-slider"><span>Camera seed</span><input type="number" min={0} max={999} step={1} value={Math.round(st.params.camSeed ?? 7)} onChange={(e) => studio.setParam("camSeed", Number(e.target.value))} aria-label="Camera seed" /><output /></label>
                      <div className="vdj-row">
                        <button onClick={() => studio.setParam("camSeed", Math.floor(Math.random() * 1000))} title="Pick a different camera journey (formation unchanged)">New camera seed</button>
                        <button onClick={() => studio.setParam("camRun", ((st.params.camRun ?? 0) + 1) % 10000)} title="Start the camera journey again from the beginning with the same seed">Restart camera journey</button>
                      </div>
                    </details>
                  </details>
                ) : (
                  <details key={g} className="vdj-group" {...groupProps(g, g === "Musical response")}>
                    {groupSummary(g, <>{g}{g === "Musical response" ? <small className="vdj-sum-h"> — how strongly each part of the music moves the picture</small> : null}</>, sceneParams.filter((x) => x.group === g).length)}
                    {g === "Formation evolution" && (
                      <div className="vdj-formations" data-testid="vdj-formation">
                        <div className="vdj-form-grid" role="radiogroup" aria-label="Formation shape">
                          {(FORMATION_SETS[st.presetId ?? ""]?.names ?? []).map((n, i) => (
                            <button key={n} role="radio" aria-checked={Math.round(st.params.formation ?? 0) === i} className={"vdj-form-tile" + (Math.round(st.params.formation ?? 0) === i ? " on" : "")} onClick={() => studio.setParam("formation", i)} title={i === 0 ? "The free-form field (no structure)" : `Shape the visual into: ${n}`}>
                              {formThumb(FORMATION_SETS[st.presetId ?? ""]?.thumbPrefix ?? "form", i) ? <img src={formThumb(FORMATION_SETS[st.presetId ?? ""]?.thumbPrefix ?? "form", i)} alt="" width={96} height={54} /> : null}<span>{n}</span>
                            </button>
                          ))}
                        </div>
                        <div className="vdj-timing" role="group" aria-label="Formation change mode">
                          {EVOLUTION_MODE_NAMES.map((n, i) => <button key={n} className={Math.round(st.params.formAuto ?? 0) === i ? "on" : ""} aria-pressed={Math.round(st.params.formAuto ?? 0) === i} onClick={() => studio.setParam("formAuto", i)}
                            title={i === 0 ? "Formations change only when you choose one or press Next formation" : i === 1 ? "Changes after a number of detected beats (needs a steady beat)" : "Changes every few seconds on its own; no beat detection needed"}>{n}</button>)}
                        </div>
                        <p className="vdj-hint" data-testid="vdj-formation-now" role="status">
                          Showing: <b>{fnames[Math.max(0, Math.min(fnames.length - 1, st.formation?.effective ?? 0))]}</b>
                          {st.formation?.fallback && Math.round(st.params.formAuto ?? 0) === 1 ? " · no beats detected: changing on the timer" : ""}
                          {st.formation?.morphing ? ` → morphing ${Math.round((st.formation.progress ?? 0) * 100)}%` : ""}
                          {Math.round(st.params.formAuto ?? 0) > 0 && (st.params.formLock ?? 0) < 0.5 ? ` · next: ${fnames[Math.max(0, Math.min(fnames.length - 1, st.formation?.next ?? 0))]}${st.formation?.untilChange != null ? (Math.round(st.params.formAuto ?? 0) === 2 ? ` in ${Math.ceil(st.formation.untilChange)} s` : ` in ${Math.ceil(st.formation.untilChange)} beats`) : ""}` : ""}
                          {(st.params.formLock ?? 0) > 0.5 ? " · held" : ""}
                        </p>
                        {st.formation?.morphing && <progress value={st.formation.progress ?? 0} max={1} aria-label="Formation morph progress" />}
                        <div className="vdj-row">
                          <button onClick={() => studio.setParam("formNext", ((st.params.formNext ?? 0) + 1) % 10000)} disabled={(st.params.formLock ?? 0) > 0.5} title="Morph to the next formation now (disabled while the formation is held)">Next formation</button>
                        </div>
                      </div>
                    )}
                    {false && g === "Colour evolution" && (
                      <div className="vdj-timing" role="group" aria-label="Colour evolution mode">
                        {["Palette order", "Follows the music"].map((n, i) => <button key={n} className={Math.round(st.params.colMode ?? 0) === i ? "on" : ""} aria-pressed={Math.round(st.params.colMode ?? 0) === i} onClick={() => studio.setParam("colMode", i)} title={i === 0 ? "Colours progress at the palette's own pace" : "Colours drift faster when the music is more energetic"}>{n}</button>)}
                      </div>
                    )}
                    {sceneParams.filter((s) => s.group === g && s.id !== "evoRun" && s.id !== "formNext" && s.id !== "formation" && s.id !== "formAuto" && s.id !== "evoRun").map((s) => slider(s, studio.paramLimit(s)))}
                    {g === "Space travel and star trails" && (st.params.trailOn ?? 0) > 0.5 && (st.effective?.trailScale ?? 1) < 0.97 && <p className="vdj-hint" role="status" data-testid="vdj-trail-note">Streaks are shortened to {Math.round((st.effective.trailScale ?? 1) * 100)}% while a formation outline is showing, so the shape stays readable. Choose Seeded field for full-length streaks.</p>}
                    {g === "Space travel and star trails" && (st.params.warpOn ?? 0) > 0.5 && <p className="vdj-hint" role="status">Warp is {(st.effective?.warpFactor ?? 1).toFixed(2)}× normal travel speed right now (travel through the star field only: it never changes DJ playback).</p>}
                    {g === "Formation evolution" && sceneParams.some((x) => x.id === "evoRun") && (
                      <div className="vdj-row">
                        <button onClick={() => studio.setParam("evoRun", ((st.params.evoRun ?? 0) + 1) % 10000)} title="Start the formation evolution again from the beginning with the same seed">Restart evolution</button>
                        <button onClick={() => studio.setParam("evoSeed", Math.floor(Math.random() * 1000))} title="Pick a different formation seed (also restarts it)">New seed</button>
                      </div>
                    )}
                    {(g === "Formation evolution" || g === "Musical accents" || g === "Colour evolution" || g === "Neural nodes and energy" || g === "Organic structure" || g === "Space travel and star trails" || g === "Magnetic fields and orbits" || g === "Fluid dynamics" || g === "Ribbon structure" || g === "Depth and energy" || g === "Feedback and trails") && (
                      <div className="vdj-row"><button onClick={() => { for (const sp of sceneParams) if (sp.group === g && sp.id !== "formNext") studio.setParam(sp.id, sp.def); }} title="Only this group's settings return to this visual's defaults; everything else is untouched">Reset {g.toLowerCase()}</button></div>
                    )}
                    {g === "Evolution" && (
                      <div className="vdj-row">
                        <button onClick={() => studio.setParam("evoRun", ((st.params.evoRun ?? 0) + 1) % 10000)} title="Start the evolution again from the beginning with the same seed">Restart evolution</button>
                        <button onClick={() => studio.setParam("evoSeed", Math.floor(Math.random() * 1000))} title="Pick a different evolution seed (also restarts it)">New seed</button>
                      </div>
                    )}
                  </details>
                ))}
              </>)}
              <button onClick={() => studio.resetToFactory()}>Reset to factory defaults</button>
            </div>
          )}

          {tab === "layers" && <LayerComposer studio={app.layerStudio} />}
          {tab === "media" && <LayerComposer studio={app.layerStudio} initialSub="media" />}
          {tab === "show" && <ShowDesigner studio={app.layerStudio} vdj={studio} />}
          {tab === "unified" && <UnifiedPanel />}
          {tab === "perform" && <PerformancePanel events={app.eventVisuals} studio={app.layerStudio} blackout={st.blackout} live={live} onBlackout={() => studio.blackout()} onRestore={() => run(studio.restore())} out={studio.output} />}
          {tab === "karaoke" && <KaraokeTab />}
          {tab === "output" && <AudienceOutputTab out={studio.output} />}
          {tab === "library" && (
            <div className="vdj-pane">
              <input type="search" placeholder="Search presets, variations, saved…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search visual library" />
              <details className="vdj-group" data-testid="vdj-demos">
                <summary><span className="vdj-ico" aria-hidden>▶</span><span className="vdj-sum-t">Demonstration configurations (6)</span></summary>
                <p className="vdj-hint">Ready-made evolution setups for the three cinematic visuals. Applying one sets the current settings only; your saved presets and storage are untouched.</p>
                <ul className="vdj-lib">
                  {DEMO_CONFIGS.map((d) => (
                    <li key={d.id}><span className="vdj-lib-name"><b>{d.name}</b><small>{d.summary}</small><small><b>You see:</b> {d.sees}</small><small><b>Music:</b> {d.music}</small><small><b>Enabled:</b> {d.features}</small><small><b>Adjust with:</b> {d.controls}</small></span>
                      <button onClick={() => run(studio.applyDemo(d.id))} aria-label={`Apply ${d.name}`}>Apply</button></li>
                  ))}
                </ul>
              </details>
              <details className="vdj-group" data-testid="vdj-classic-demos">
                <summary><span className="vdj-ico" aria-hidden>◉</span><span className="vdj-sum-t">Classic visualiser demonstrations (2)</span></summary>
                <p className="vdj-hint">One recommended setup each for Liquid Light and Harmonic Ribbons. Applying one sets the current settings only; saved presets, blackout and storage are untouched.</p>
                <ul className="vdj-lib">
                  {CLASSIC_DEMOS.map((d) => (
                    <li key={d.id}><span className="vdj-lib-name"><b>{d.name}</b><small>{d.summary}</small><small><b>You see:</b> {d.sees}</small><small><b>Music:</b> {d.music}</small><small><b>Enabled:</b> {d.features}</small><small><b>Adjust with:</b> {d.controls}</small></span>
                      <button onClick={() => run(studio.applyDemo(d.id))} aria-label={`Apply ${d.name}`}>Apply</button></li>
                  ))}
                </ul>
              </details>
              <h3 className="vdj-sec"><span className="vdj-ico" aria-hidden>❖</span>Factory variations</h3>
              <ul className="vdj-lib">
                {FACTORY_PRESETS.flatMap((p) => p.variations.map((v) => ({ p, v })))
                  .filter(({ p, v }) => !q || `${p.name} ${v.name}`.toLowerCase().includes(q))
                  .sort((a, b) => Number(st.favourites.includes(b.v.id)) - Number(st.favourites.includes(a.v.id)))
                  .map(({ p, v }) => {
                    const a = studio.availability(v.id);
                    return (
                      <li key={v.id} className={v.id === st.variationId ? "on" : ""}>
                        <button className="vdj-star" onClick={() => studio.toggleFavourite(v.id)} aria-pressed={st.favourites.includes(v.id)} aria-label={`Favourite ${v.name}`}>{st.favourites.includes(v.id) ? "★" : "☆"}</button>
                        <button className="vdj-lib-name" onClick={() => run(studio.selectVariation(v.id))} title={a.reason ?? ""}>{p.name} — {v.name}{a.state === "restricted" ? " 🔒" : ""}</button>
                      </li>
                    );
                  })}
              </ul>
              <details className="vdj-group">
                <summary><span className="vdj-ico" aria-hidden>⚙</span><span className="vdj-sum-t">Engineering assessment details (not needed to perform)</span></summary>
                <p className="vdj-hint">Runtime protection (flash governor, brightness cap, blackout) applies to every visual. The recorded engineering assessment only covers the configurations listed as assessed; other visuals are selectable but not described as assessed, and get no boost above 1× until combinations are recorded.</p>
                <ul className="vdj-lib">
                  {FACTORY_PRESETS.flatMap((p) => p.variations.map((v) => ({ p, v }))).filter(({ v }) => studio.availability(v.id).reason).map(({ p, v }) => (
                    <li key={v.id}><span className="vdj-lib-name"><b>{p.name} — {v.name}:</b> {studio.availability(v.id).reason}</span></li>
                  ))}
                </ul>
              </details>
              <h3 className="vdj-sec"><span className="vdj-ico" aria-hidden>★</span>My saved visuals</h3>
              <div className="vdj-save">
                <input type="text" maxLength={48} placeholder="Name for current look" value={saveName} onChange={(e) => setSaveName(e.target.value)} aria-label="Name for saved visual" />
                <button onClick={() => { const r = studio.saveCurrentAsVariant(saveName || `${st.variationName ?? "Visual"} (mine)`); run(r); if (r.ok) setSaveName(""); }}>Save current</button>
              </div>
              <p className="vdj-hint vdj-storage" role="status" data-testid="vdj-storage">Saved settings use {(st.storage.usedBytes / 1024).toFixed(1)} of {(st.storage.limitBytes / 1024).toFixed(0)} KiB ({st.userVariants.length} saved visual{st.userVariants.length === 1 ? "" : "s"}).{st.storage.blocked ? <> <b>{st.storage.blocked}</b></> : null}</p>
              {st.storage.blocked && /could not be read/.test(st.storage.blocked) && <button onClick={() => { if (window.confirm("Discard the unreadable saved settings and start fresh? This cannot be undone.")) studio.discardUnreadableSettings(); }}>Start fresh (discard unreadable saved settings)</button>}
              <ul className="vdj-lib">
                {st.userVariants.filter((u) => !q || u.name.toLowerCase().includes(q)).map((u) => (
                  <li key={u.id}>
                    <button className="vdj-star" onClick={() => studio.toggleFavourite(u.id)} aria-pressed={st.favourites.includes(u.id)} aria-label={`Favourite ${u.name}`}>{st.favourites.includes(u.id) ? "★" : "☆"}</button>
                    <button className="vdj-lib-name" onClick={() => run(studio.loadVariant(u.id))}>{u.name} <small>({variationById(u.basedOn ?? "")?.name ?? "custom"})</small></button>
                    <button onClick={() => { const n = window.prompt("Rename saved visual", u.name); if (n) studio.renameVariant(u.id, n); }} aria-label={`Rename ${u.name}`}>Rename</button>
                    <button onClick={() => { if (window.confirm(`Replace "${u.name}" with the current settings?`)) run(studio.replaceVariant(u.id)); }} aria-label={`Replace ${u.name} with current settings`} title="Overwrite this saved visual with what is on screen now">Replace</button>
                    <button onClick={() => studio.deleteVariant(u.id)} aria-label={`Delete ${u.name}`}>Delete</button>
                    {u.feedbackRecorded === false && <small className="vdj-lib-fbnote" data-testid="vdj-fb-ambiguous">Frame feedback was not recorded when this was saved, so it opens with feedback off (its original look). <button onClick={() => { run(studio.loadVariant(u.id)); studio.setParam("fbOn", 1); }} aria-label={`Turn on frame feedback for ${u.name}`}>Turn on feedback</button></small>}
                  </li>
                ))}
                {st.userVariants.length === 0 && <li className="vdj-empty">Nothing saved yet.</li>}
              </ul>
              <button onClick={() => studio.resetToFactory()}>Reset current visual to factory defaults</button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
