/** Settings → MIDI & Controllers → Launchpad. Everything persists immediately (localStorage, like the other controller settings). */
import { useState } from "react";
import { useApp } from "../context";
import { useLaunchpad } from "./hooks";
import { LaunchpadMonitor, LaunchpadStatus } from "./LaunchpadWorkspace";
import { downloadText, importProfileFile } from "./LaunchpadProfiles";
import { modifierName } from "./VirtualLaunchpad";
import { ALL_BUTTONS, type ButtonId } from "../../controllers/launchpad/surface";
import { METER_FPS_OPTIONS, type BeatLighting, type MeterFps } from "../../controllers/launchpad/LaunchpadPerformance";
import { CATEGORY_LABELS, LIGHTING_SUBCATEGORY_LABELS, lightingSubcategory, profileCategory } from "../../controllers/launchpad/profiles";
import { openHelp } from "../help/HelpCenter";
import "./launchpad.css";

const MODIFIER_CHOICES: ButtonId[] = ALL_BUTTONS.filter((id) => !id.startsWith("pad:"));

export function LaunchpadSettings() {
  const app = useApp();
  const { launchpad } = app;
  const snap = useLaunchpad();
  const p = snap.prefs;
  const [message, setMessage] = useState<string | null>(null);
  // Phase L4D: narrow the profile list by category, or by lighting sub-category ("lighting:sequencing"…).
  const [filter, setFilter] = useState("");
  const matches = (x: (typeof snap.profiles)[number]) => {
    if (!filter) return true;
    const [cat, sub] = filter.split(":");
    if (profileCategory(x) !== cat) return false;
    return !sub || lightingSubcategory(x) === sub;
  };
  const performanceProfiles = snap.profiles.filter((x) => x.kind === "performance");
  const connectedPorts = snap.devices.filter((d) => d.connected);
  const openWorkspace = () => window.dispatchEvent(new CustomEvent("dbdj:open-tool", { detail: "Launchpad" }));

  return (
    <fieldset className="launchpad-settings">
      <legend>MIDI &amp; CONTROLLERS — LAUNCHPAD</legend>
      <LaunchpadStatus />
      <div className="row">
        <button className="primary" onClick={openWorkspace}>Open Virtual Launchpad &amp; mapping editor</button>
      </div>
      {connectedPorts.length > 1 && (
        <label>
          Device
          <select value={p.preferredPort ?? ""} onChange={(e) => launchpad.updatePrefs({ preferredPort: e.target.value || null })}>
            <option value="">First connected</option>
            {connectedPorts.map((d) => <option key={d.portName} value={d.portName}>{d.portName}</option>)}
          </select>
        </label>
      )}
      <label title="Narrow the profile list (the Lighting profiles also by sub-category)">
        Show profiles
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All</option>
          {Object.entries(CATEGORY_LABELS)
            .filter(([c]) => c !== "diagnostics")
            .map(([c, label]) => (
              <option key={c} value={c}>
                {label}
              </option>
            ))}
          {Object.entries(LIGHTING_SUBCATEGORY_LABELS).map(([s, label]) => (
            <option key={s} value={`lighting:${s}`}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Active profile
        <select value={snap.profile.id} disabled={p.locked || snap.diagnostics.active} onChange={(e) => launchpad.selectProfile(e.target.value, "ui")}>
          {snap.profiles.filter((x) => (x.kind === "performance" && matches(x)) || x.id === snap.profile.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      <label>
        Default profile (at start-up)
        <select value={p.defaultProfileId} onChange={(e) => launchpad.updatePrefs({ defaultProfileId: e.target.value })}>
          {performanceProfiles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      <label title="Profile changes from the Launchpad, the Virtual Launchpad and studio following are blocked. Banks still change.">
        <input type="checkbox" checked={p.locked} onChange={(e) => launchpad.updatePrefs({ locked: e.target.checked })} />
        Lock the current profile
      </label>
      <label>
        <input type="checkbox" checked={p.followStudio} onChange={(e) => launchpad.updatePrefs({ followStudio: e.target.checked })} />
        Follow the active studio (off by default)
      </label>
      {p.followStudio && (
        <div className="lpad-indent">
          {(["dj", "production", "lighting"] as const).map((s) => (
            <label key={s}>
              {s === "dj" ? "DJ decks" : s === "production" ? "Production Studio" : "DJ Lighting"} →
              <select value={p.studioProfiles[s]} onChange={(e) => launchpad.updatePrefs({ studioProfiles: { ...p.studioProfiles, [s]: e.target.value } })}>
                {performanceProfiles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          ))}
        </div>
      )}
      <label>
        <input type="checkbox" checked={p.feedback} onChange={(e) => launchpad.updatePrefs({ feedback: e.target.checked })} />
        RGB LED feedback on the hardware
      </label>
      <label title="The MK2 has no brightness command, so the app scales the RGB values it sends. Flashing/pulsing LEDs use the nearest palette colour.">
        Brightness
        <input type="range" min={0.1} max={1} step={0.05} value={p.brightness} disabled={!p.feedback} onChange={(e) => launchpad.updatePrefs({ brightness: Number(e.target.value) })} />
        <span>{Math.round(p.brightness * 100)}%</span>
      </label>
      <label>
        Beat-synchronised lighting
        <select value={p.beatLighting} onChange={(e) => launchpad.updatePrefs({ beatLighting: e.target.value as BeatLighting })}>
          <option value="off">Off — hardware flashing/pulsing at its own 120 BPM</option>
          <option value="clock">Hardware: send MIDI clock at the master tempo</option>
          <option value="software">Software: the app blinks LEDs on the master beat</option>
        </select>
      </label>
      <label>
        Modifier button (hold)
        <select value={p.modifierButton ?? ""} onChange={(e) => launchpad.updatePrefs({ modifierButton: e.target.value || null })}>
          <option value="">None</option>
          {MODIFIER_CHOICES.map((id) => <option key={id} value={id}>{modifierName(id)}</option>)}
        </select>
      </label>
      <label title="How often the Audio Meter Bridge's pads refresh (only while meters are on the grid). Only changed LEDs are sent, so traffic stays low at any rate.">
        Meter refresh
        <select value={p.meterFps} onChange={(e) => launchpad.updatePrefs({ meterFps: Number(e.target.value) as MeterFps })}>
          {METER_FPS_OPTIONS.map((f) => <option key={f} value={f}>{f} fps</option>)}
        </select>
      </label>
      <label title="Bottom of the pad meters' dBFS scale. The top three segments never change: −6 and −3 dBFS (amber) and 0 dBFS (red, only at full scale).">
        Meter scale
        <select value={p.meterFloorDb} onChange={(e) => launchpad.updatePrefs({ meterFloorDb: Number(e.target.value) as -60 | -48 | -36 })}>
          <option value={-60}>Sensitive (−60 dBFS)</option>
          <option value={-48}>Standard (−48 dBFS)</option>
          <option value={-36}>Coarse (−36 dBFS)</option>
        </select>
      </label>
      <label title="How fast the pad meters fall back after a peak.">
        Meter release
        <input type="range" min={6} max={60} step={2} value={p.meterDecay} onChange={(e) => launchpad.updatePrefs({ meterDecay: Number(e.target.value) })} />
        <span>{p.meterDecay} dB/s</span>
      </label>
      <label>
        Long-press time
        <input type="range" min={250} max={1500} step={50} value={p.longPressMs} onChange={(e) => launchpad.updatePrefs({ longPressMs: Number(e.target.value) })} />
        <span>{p.longPressMs} ms</span>
      </label>
      <label title="Use a port named “Launchpad MK2” even when it doesn't answer the identity request (for example when MIDI SysEx is blocked or doesn't reach the unit, as seen on some Macs). The LEDs then use the MK2's 128 built-in colours instead of full RGB. Leave off unless the status above says the identity can't be confirmed.">
        <input type="checkbox" checked={p.assumeMk2} onChange={(e) => launchpad.updatePrefs({ assumeMk2: e.target.checked })} />
        Trust the port name if the identity can't be confirmed
      </label>
      <div className="row">
        <button onClick={() => openHelp("launchpad")} title="Illustrated guide: profiles, the Mixer button, examples">? How to use the Launchpad</button>
        <button onClick={() => { launchpad.enterDiagnostics(); launchpad.runDiagnosticTest("grid"); openWorkspace(); }}>LED diagnostic test</button>
        <button onClick={() => window.confirm("Restore the factory mappings of DJ Performance, Sampler Performance and the top row? Your custom profiles are kept.") && launchpad.restoreDefaultMappings()}>Restore default mappings</button>
      </div>
      <div className="row">
        <button onClick={() => { const json = launchpad.exportProfile(snap.profile.id); if (json) downloadText(`${snap.profile.id}.launchpad.json`, json); }} disabled={snap.profile.kind !== "performance"}>Export current profile</button>
        <button onClick={() => void importProfileFile(app).then((m) => m && setMessage(m))}>Import profile…</button>
      </div>
      {message && <p className="hint">{message}</p>}
      <details>
        <summary>MIDI input monitor</summary>
        <LaunchpadMonitor limit={12} compact />
      </details>
    </fieldset>
  );
}
