/**
 * Tools → Launchpad: the Virtual Launchpad with mapping editor, profiles, input monitor and
 * Hardware Diagnostics. Lives in the Tools overlay, not in the DJ workspace.
 */
import { useState } from "react";
import { useApp } from "../context";
import { identityText, useLaunchpad, useLaunchpadEvents } from "./hooks";
import { VirtualLaunchpad } from "./VirtualLaunchpad";
import { LaunchpadMappingEditor } from "./LaunchpadMappingEditor";
import { LaunchpadProfiles } from "./LaunchpadProfiles";
import { LaunchpadMixerPanel } from "./LaunchpadMixerPanel";
import { LaunchpadLightingPanel } from "./LaunchpadLightingPanel";
import { LaunchpadLiveFxPanel } from "./LaunchpadLiveFxPanel";
import { DIAGNOSTIC_TESTS } from "../../controllers/launchpad/diagnostics";
import type { ButtonId } from "../../controllers/launchpad/surface";
import type { InputEvent } from "../../controllers/launchpad/LaunchpadPerformance";
import { openHelp } from "../help/HelpCenter";
import { openProfileHelp } from "../help/helpNav";
import "./launchpad.css";

const COMPACT_KEY = "dbdj.ui.launchpadCompact";

export function LaunchpadMonitor({ limit = 60, compact = false }: { limit?: number; compact?: boolean }) {
  const events = useLaunchpadEvents(limit);
  const [paused, setPaused] = useState(false);
  const [frozen, setFrozen] = useState<readonly InputEvent[]>([]);
  const shown = paused ? frozen : events;
  return (
    <div className={`lpad-monitor${compact ? " compact" : ""}`}>
      {!compact && (
        <div className="row">
          <button onClick={() => { setFrozen(events); setPaused((p) => !p); }}>{paused ? "▶ Resume" : "❚❚ Pause"}</button>
          <span className="hint">Launchpad input: physical (HW) and virtual (VL) presses, raw MIDI and what each did.</span>
        </div>
      )}
      <table className="monitor">
        <thead>
          <tr>
            <th>Src</th>
            <th>Button</th>
            <th>Event</th>
            {!compact && <th>MIDI</th>}
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 && (
            <tr>
              <td colSpan={compact ? 4 : 5} className="hint">No Launchpad input yet — press a pad.</td>
            </tr>
          )}
          {shown.map((e) => (
            <tr key={e.id} className={`lpad-ev-${e.result}`}>
              <td>{e.button ? (e.source === "hardware" ? "HW" : "VL") : "—"}</td>
              <td>{e.label}</td>
              <td>{e.button ? (e.pressed ? "press" : "release") : ""}</td>
              {!compact && <td className="mono">{e.raw ?? ""}</td>}
              <td>{e.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DiagnosticsPanel() {
  const { launchpad } = useApp();
  const snap = useLaunchpad();
  const [latency, setLatency] = useState<string | null>(null);
  const d = snap.diagnostics;
  const device = snap.devices.find((x) => x.active) ?? null;
  return (
    <div className="lpad-diagnostics">
      {!d.active ? (
        <>
          <p>Hardware Diagnostics tests every button and LED on the Launchpad. While it runs, <b>no performance actions run</b> — decks, samples and recording are never triggered. Leaving it returns to <b>{snap.profile.name}</b>.</p>
          <button className="primary" onClick={() => launchpad.enterDiagnostics()}>Start diagnostics</button>
        </>
      ) : (
        <>
          <div className="row">
            <b>Diagnostics running</b>
            <span className="hint">Button coverage: {d.tested}/{d.total} pressed and released</span>
            <button className="primary" onClick={() => launchpad.exitDiagnostics()}>Exit diagnostics</button>
          </div>
          <p className="hint">On the hardware: each pad press steps its LED red → green → blue → white · side buttons 1–4 run the tests below · side 8 clears · hold any top button for 1 s to exit.</p>
          <div className="row">
            {DIAGNOSTIC_TESTS.map((t) => (
              <button key={t.id} className={d.test === t.id ? "lit" : ""} onClick={() => launchpad.runDiagnosticTest(t.id)}>{t.label}</button>
            ))}
            <button onClick={() => launchpad.runDiagnosticTest("clear")}>Clear all LEDs</button>
          </div>
        </>
      )}
      <div className="row">
        <button disabled={!device} onClick={() => void launchpad.measureLatency().then((ms) => setLatency(ms === null ? "No reply (needs SysEx and a connected MK2)" : `${ms.toFixed(1)} ms MIDI round trip`))}>Measure MIDI round trip</button>
        {latency && <span className="hint">{latency}</span>}
      </div>
      <p className="hint">Round trip = identity request out and reply back over USB MIDI, as timed in the app. Connection and reconnection events appear in the monitor below — unplug and replug the Launchpad to test them.</p>
      <LaunchpadMonitor limit={40} />
    </div>
  );
}

export function LaunchpadStatus() {
  const snap = useLaunchpad();
  const { controllers } = useApp();
  const others = controllers.getControllers().filter((c) => c.connected && !c.driverId && /launchpad|\blpx\b|lpmini|lppro/i.test(c.portName));
  return (
    <div className="lpad-status">
      {snap.devices.length === 0 && <p className="hint">No Launchpad MK2 detected. Connect it with USB — it's picked up automatically, no restart needed. The Virtual Launchpad works without it.</p>}
      {snap.devices.map((d) => (
        <div key={d.portName} className="lpad-device">
          <b>{d.model}</b> <span className="hint">({d.portName})</span>{" "}
          <span className={`lpad-chip ${d.connected ? (d.active ? "ok" : "warn") : "danger"}`}>{d.connected ? (d.active ? "CONNECTED · ACTIVE" : "CONNECTED · IDLE") : "DISCONNECTED"}</span>
          <div className="hint">
            {identityText(d.identity)}
            {d.firmware !== null && ` · firmware ${d.firmware}`} · MIDI in ✓ · MIDI out {d.hasOutput ? "✓" : "✗"} · SysEx {d.sysex ? "✓" : "✗"} · LED feedback {d.feedback ? "on" : "off"}
            {d.latencyMs !== null && ` · round trip ${d.latencyMs.toFixed(1)} ms`}
          </div>
        </div>
      ))}
      {others.map((c) => (
        <p key={c.portName} className="hint warn">“{c.portName}” looks like a different Launchpad model. Only the Launchpad MK2 is supported; other models use different MIDI messages.</p>
      ))}
    </div>
  );
}

export function LaunchpadWorkspace() {
  const snap = useLaunchpad();
  const [mode, setMode] = useState<"play" | "edit">("play");
  const [selected, setSelected] = useState<ButtonId | null>(null);
  const [panel, setPanel] = useState<"mapping" | "profiles" | "mixer" | "livefx" | "lighting" | "diagnostics" | "monitor">("mapping");
  const [compact, setCompact] = useState(() => {
    try {
      return localStorage.getItem(COMPACT_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleCompact = () => {
    setCompact((c) => {
      try {
        localStorage.setItem(COMPACT_KEY, c ? "0" : "1");
      } catch {
        /* storage unavailable */
      }
      return !c;
    });
  };
  return (
    <div className="launchpad-workspace">
      <section className="lpad-left">
        <LaunchpadStatus />
        <div className="row lpad-modes">
          <div className="history-tabs" role="group" aria-label="Virtual Launchpad mode">
            <button className={mode === "play" ? "active" : ""} onClick={() => setMode("play")} title="Press pads to perform">Play</button>
            <button className={mode === "edit" ? "active" : ""} disabled={snap.diagnostics.active} onClick={() => { setMode("edit"); setPanel("mapping"); }} title="Click a pad to edit its mapping">Edit</button>
          </div>
          <button onClick={toggleCompact} aria-pressed={compact}>{compact ? "Expand" : "Compact"}</button>
          <button onClick={() => window.dispatchEvent(new Event("dbdj:toggle-launchpad-popup"))} title="Keep a movable, resizable Launchpad reference over the DJ decks">▦ Show over decks</button>
          <button onClick={() => openHelp("launchpad")} title="Illustrated guide: profiles, the Mixer button, examples">? How to use</button>
          <button onClick={() => openProfileHelp(snap.profile.id)} title="Guide and pad map for the profile on the Launchpad now">? Profile help</button>
        </div>
        <VirtualLaunchpad mode={snap.diagnostics.active ? "play" : mode} selected={mode === "edit" ? selected : null} onSelect={setSelected} compact={compact} />
      </section>
      <section className="lpad-right">
        <nav className="tabs">
          {(["mapping", "profiles", "mixer", "livefx", "lighting", "diagnostics", "monitor"] as const).map((p) => (
            <button key={p} className={panel === p ? "active" : ""} onClick={() => setPanel(p)}>
              {p === "mapping" ? "Mapping" : p === "profiles" ? "Profiles" : p === "mixer" ? "Mixer" : p === "livefx" ? "Live FX" : p === "lighting" ? "Lighting" : p === "diagnostics" ? "Diagnostics" : "Input monitor"}
            </button>
          ))}
        </nav>
        {panel === "mapping" && <LaunchpadMappingEditor selected={mode === "edit" ? selected : null} />}
        {panel === "profiles" && <LaunchpadProfiles />}
        {panel === "mixer" && <LaunchpadMixerPanel />}
        {panel === "livefx" && <LaunchpadLiveFxPanel />}
        {panel === "lighting" && <LaunchpadLightingPanel />}
        {panel === "diagnostics" && <DiagnosticsPanel />}
        {panel === "monitor" && <LaunchpadMonitor />}
      </section>
    </div>
  );
}
