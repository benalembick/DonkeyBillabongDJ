/**
 * Lighting → Live Performance (LUX-04), after approved mockup 02. Fixtures and groups on the left and master/safety on
 * the right stay put while the middle changes view. Every control calls the existing services; the panels for looks,
 * effects, heads, parameters, music, mappings and the Director are the same components as before.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useApp } from "../context";
import { useAnimationFrame } from "../hooks";
import { Capabilities, Colours, FixtureGroups, OutputControls, RigPreview, Scenes, useLightingPerformance } from "./LightingPerformanceTab";
import { EffectsPanel, MovingHeadsPanel, ParametersPanel } from "./LightingAdvancedPanels";
import { DirectorPanel, MusicReactivePanel, ReactiveMappingsPanel } from "./LightingReactivePanels";
import { SoundStatus } from "./SoundStatus";
import { DIRECTOR_MODES, type DirectorMode } from "../../lighting/intelligence/types";

const DIRECTOR_TEXT: Record<DirectorMode, string> = {
  manual: "Manual: the Director is off and changes nothing.",
  suggest: "Suggest: it proposes a look, and nothing changes until you accept it on the Director page.",
  assisted: "Assisted: it changes only what you have allowed, such as colours or brightness.",
  automatic: "Automatic: it runs the looks itself, within the limits you have set.",
};

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="lx-panel lux-box" open>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

/** For state that has no change event here (sound settings, director, colour sync): twice a second while mounted. */
function useTick(): void {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
}

function SelectionPanel() {
  const lx = useLightingPerformance();
  const sel = lx.selection();
  const fixtures = lx.fixtures();
  const picked = new Set(lx.targets().map((f) => f.id));
  const overridden = fixtures.filter((f) => lx.overridesOf(f.id).length > 0);
  return (
    <div className="lux-side">
      <Box title="Fixtures &amp; groups">
        <h5>Groups</h5>
        <div className="lux-checks">
          <label><input type="checkbox" checked={sel.groups.includes("all")} onChange={() => lx.control("select.all")} /> All fixtures ({fixtures.length})</label>
          {lx.groups().filter((g) => g.id !== "all").map((g) => (
            <label key={g.id}><input type="checkbox" checked={sel.groups.includes(g.id)} onChange={() => lx.selectGroup(g.id, "toggle")} /> <span className="lux-swatch" style={{ background: g.colour }} /> {g.name} ({g.fixtureIds.length})</label>
          ))}
        </div>
        <h5>Patched fixtures ({fixtures.length})</h5>
        <div className="lux-fixlist">
          {fixtures.map((f) => {
            const owner = lx.overridesOf(f.id).length ? "Manual override" : lx.ownedBy(f.id);
            return (
              <button key={f.id} className={picked.has(f.id) ? "active" : ""} aria-pressed={picked.has(f.id)} title="Click to select; Ctrl-click adds" onClick={(e) => lx.selectFixture(f.id, e.ctrlKey || e.metaKey || e.shiftKey ? "toggle" : "only")}>
                <span><b>{f.name}</b><small>Ch {f.address}–{f.address + f.channelCount - 1}</small></span>
                {f.excluded ? <em>{f.excluded.startsWith("Laser") ? "Laser" : "No definition"}</em> : owner ? <em>Owned: {owner}</em> : null}
              </button>
            );
          })}
        </div>
      </Box>
      <Box title="Manual overrides &amp; release">
        <p className={overridden.length ? "lux-warn" : "hint"}>{overridden.length ? `${overridden.length} fixture(s) overridden` : "No manual overrides"}</p>
        <button className="lux-wide" disabled={!overridden.length} onClick={() => lx.releaseOverrides(null)}>Release all overrides</button>
        <button className="lux-wide" onClick={() => lx.release("all")}>Release all (back to desk / sound)</button>
        <button className="lux-wide" onClick={() => window.dispatchEvent(new CustomEvent("dbdj:open-tool", { detail: "Launchpad" }))}>Virtual Launchpad</button>
      </Box>
    </div>
  );
}

function MasterPanel() {
  const { lighting, bus } = useApp();
  const lx = useLightingPerformance();
  const holding = useRef(false);
  const strobe = (on: boolean) => {
    if (on === holding.current) return;
    holding.current = on;
    lighting.strobe(on);
  };
  useEffect(() => () => { if (holding.current) lighting.strobe(false); }, [lighting]);
  const master = lighting.getConfig().master;
  return (
    <div className="lux-side lux-right">
      <Box title="Master overrides">
        <label className="lux-field">Grand master {Math.round(master * 100)}%
          <input type="range" min={0} max={1} step={0.01} value={master} onChange={(e) => bus.send("lighting.master", Number(e.target.value))} />
        </label>
        <h5>Quick controls</h5>
        <div className="lux-quick">
          <button onPointerDown={() => strobe(true)} onPointerUp={() => strobe(false)} onPointerLeave={() => strobe(false)} onPointerCancel={() => strobe(false)} onKeyDown={(e) => (e.key === " " || e.key === "Enter") && strobe(true)} onKeyUp={() => strobe(false)} onBlur={() => strobe(false)}>Strobe (hold)</button>
          <button title="Set the selected fixtures to white" onClick={() => lx.setColour("#ffffff")}>White wash</button>
          <button className={lx.isFrozen() ? "lit" : ""} onClick={() => lx.control("freeze")}>Freeze</button>
          <button className={lx.manualOverride() ? "lit" : ""} title="Take fixtures from sound-to-light (press again to give them back)" onClick={() => lx.setManualOverride(!lx.manualOverride())}>Manual</button>
          <button className={`lx-blackout ${lighting.engine.isBlackout() ? "on" : ""}`} onClick={() => bus.send("lighting.blackout")}>BLACKOUT</button>
        </div>
      </Box>
      <Box title="Output &amp; safety"><div className="lux-output"><OutputControls lx={lx} /></div></Box>
    </div>
  );
}

function Meters() {
  const { lighting } = useApp();
  const bars = useRef<Record<string, HTMLElement | null>>({});
  const text = useRef<HTMLSpanElement>(null);
  useAnimationFrame(() => {
    const m = lighting.sound.meters;
    for (const k of ["low", "mid", "high", "beat"] as const) {
      const el = bars.current[k];
      if (el) el.style.width = `${Math.round(Math.min(1, m[k]) * 100)}%`;
    }
    if (text.current) text.current.textContent = !lighting.sound.settings.enabled ? "Sound control is off" : !m.signal ? "No signal" : m.bpm ? `${m.bpm.toFixed(1)} BPM` : "— BPM";
  });
  return (
    <div className="lux-meters">
      {([["low", "Bass"], ["mid", "Mid"], ["high", "High"], ["beat", "Beat"]] as const).map(([k, label]) => (
        <div key={k}><span>{label}</span><span className="lux-bar"><i ref={(el) => void (bars.current[k] = el)} /></span></div>
      ))}
      <span className="hint" ref={text} />
    </div>
  );
}

function ConsoleView() {
  const app = useApp();
  const { lighting, intelligentLighting: intel, unified, bus } = app;
  const lx = useLightingPerformance();
  useTick();
  const [msg, setMsg] = useState<string | null>(null);
  const s = lighting.sound.settings;
  const director = intel.config.director;
  const scenes = lx.scenes();
  const active = lx.activeSceneId();
  const effects = lx.runningEffects();
  const slider = (label: string, value: number, apply: (v: number) => void) => (
    <label className="lux-slider">{label}<input type="range" min={0} max={1} step={0.01} value={value} onChange={(e) => apply(Number(e.target.value))} /><output>{Math.round(value * 100)}%</output></label>
  );
  return (
    <>
      <div className="lux-pair">
        <section className="lx-panel">
          <h4>SOUND-TO-LIGHT &amp; LIGHTING DIRECTOR</h4>
          <p className="lux-modes-label"><b>Director</b> picks looks to suit the music. It works separately from sound control.</p>
          <div className="lux-modes" role="radiogroup" aria-label="Lighting Director mode">
            {DIRECTOR_MODES.map((m) => (
              <button key={m} className={director.mode === m ? "active" : ""} aria-pressed={director.mode === m} onClick={() => intel.setMode(m)}>{m[0].toUpperCase() + m.slice(1)}</button>
            ))}
          </div>
          <p className="hint lux-mode-text" role="status">
            {DIRECTOR_TEXT[director.mode]}{" "}
            <button className="lux-link" onClick={() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: "live/director" }))}>Director settings →</button>
          </p>
          <button className={`lx-enable ${s.enabled ? "on" : ""}`} onClick={() => bus.send("lighting.sound.enable")}>{s.enabled ? <>● SOUND CONTROL ON<small>Stop</small></> : "▶ ENABLE SOUND CONTROL"}</button>
          <SoundStatus />
          <Meters />
          {slider("Sensitivity", s.sensitivity, (v) => lighting.setSound({ sensitivity: v }))}
          {slider("Sound brightness", s.brightness, (v) => lighting.setSound({ brightness: v }))}
          <p className="hint">How bright sound-to-light drives the lights. The MASTER slider at the top then scales everything.</p>
          <button className="lux-link" onClick={() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: "live/sound" }))}>All sound-to-light settings →</button>
        </section>
        <section className="lx-panel">
          <h4>PERFORMANCE PRESET PADS</h4>
          {scenes.length === 0 && <p className="hint">No scenes yet. Make a look, then save it under Looks.</p>}
          <div className="lux-pads">
            {scenes.map((sc) => (
              <button key={sc.id} className={active === sc.id ? "active" : ""} style={{ ["--c" as string]: sc.colour }} onClick={() => setMsg(lx.launchScene(sc.slot))}>
                <b>{sc.name}</b><small>{sc.category}</small>
              </button>
            ))}
          </div>
          {msg && <p className="hint" role="status">{msg}</p>}
          <p className="hint">{effects.length ? `${effects.length} effect(s) running` : "No effects running"} · <button className="lux-link" onClick={() => window.dispatchEvent(new CustomEvent("dbdj:lighting-tab", { detail: "live/effects" }))}>Effects →</button></p>
        </section>
      </div>
      <RigPreview lx={lx} />
      <section className="lx-panel lux-sync">
        <h4>VDJ COLOUR SYNCHRONISATION</h4>
        <label><input type="checkbox" checked={unified.sync.config.enabled} onChange={(e) => unified.setSync({ enabled: e.target.checked })} /> Follow VDJ screen colours</label>
        <span className="hint">Screen regions and mapping are set up in VDJ Studio → Unified.</span>
      </section>
    </>
  );
}

export function LivePerformance({ view, sound }: { view: string; sound: ReactNode }) {
  const lx = useLightingPerformance();
  return (
    <div className="lux-live">
      <SelectionPanel />
      <div className="lux-center">
        {lx.recentMessages().length > 0 && <p className="hint">{lx.recentMessages()[0]}</p>}
        {view === "console" && <ConsoleView />}
        {view === "sound" && sound}
        {view === "looks" && (<><RigPreview lx={lx} /><FixtureGroups lx={lx} /><Colours lx={lx} /><Scenes lx={lx} /><Capabilities lx={lx} /></>)}
        {view !== "console" && view !== "sound" && view !== "looks" && (
          <div className="lx-perf">
            {view === "effects" && <EffectsPanel lx={lx} />}
            {view === "heads" && <MovingHeadsPanel lx={lx} />}
            {view === "params" && <ParametersPanel lx={lx} />}
            {view === "music" && <MusicReactivePanel lx={lx} />}
            {view === "mappings" && <ReactiveMappingsPanel lx={lx} />}
            {view === "director" && <DirectorPanel lx={lx} />}
          </div>
        )}
      </div>
      <MasterPanel />
    </div>
  );
}
