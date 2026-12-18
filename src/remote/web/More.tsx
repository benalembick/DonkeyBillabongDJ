import { useState } from "react";
import { useClient, usePrefs, useRemote } from "./ui";
import { TABS, type TabId } from "./prefs";
import { ChecklistPanel, DiagnosticsPanel } from "./Diagnostics";

const LAYOUTS: [string, string, string][] = [["performance", "Performance", "Platters, stacked waveforms and hot-cue pads (default)"], ["auto", "Standard", "Chooses by screen size"], ["single", "Single deck", "One large deck, quick deck switching"], ["dual", "Dual deck", "Two decks with a compact mixer"], ["four", "Four deck", "All decks, compact"]];

export function More() {
  const c = useClient();
  const s = useRemote();
  const [confirmOut, setConfirmOut] = useState(false);
  const [prefs, setPrefs] = usePrefs();
  const h = s.host;
  const q = s.rtt === null ? "measuring…" : s.rtt < 80 ? "good" : s.rtt < 250 ? "fair" : "poor";
  return (
    <div className="more">
      <h4>Connection</h4>
      <dl>
        <dt>Status</dt><dd>{s.conn}{s.locked ? " · remote control locked" : ""}</dd>
        <dt>Latency</dt><dd>{s.rtt === null ? "—" : `${s.rtt} ms (${q})`}</dd>
        <dt>Host</dt><dd>{h ? `${h.name} · ${h.platform === "darwin" ? "macOS" : h.platform === "win32" ? "Windows" : h.platform} · v${h.appVersion}` : "—"}</dd>
        <dt>Decks on host</dt><dd>{h?.deckCount ?? "—"}</dd>
        <dt>This device</dt><dd>{s.device?.name ?? "—"} · {s.device?.profile ?? ""}</dd>
        <dt>Permissions</dt><dd>{s.caps.join(", ") || "none"}</dd>
      </dl>
      <DiagnosticsPanel />
      <h4>Layout (remembered on this device)</h4>
      <div className="layouts">
        {LAYOUTS.map(([id, name, desc]) => <button key={id} className={c.layout === id ? "on" : ""} onClick={() => c.setLayout(id)}><b>{name}</b><small>{desc}</small></button>)}
      </div>
      <h4>Display (remembered on this device)</h4>
      <div className="prefs">
        <label>Density<select value={prefs.density} onChange={(e) => setPrefs({ density: e.target.value as "comfortable" | "compact" })}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label>
        <label>Open on<select value={prefs.start} onChange={(e) => setPrefs({ start: e.target.value as TabId })}>{TABS.map((t) => <option key={t} value={t}>{t === "autodj" ? "Auto DJ" : t[0].toUpperCase() + t.slice(1)}</option>)}</select></label>
        <label className="check"><input type="checkbox" checked={prefs.waveform} onChange={(e) => setPrefs({ waveform: e.target.checked })} /> Show the track position area</label>
        <label className="check"><input type="checkbox" checked={prefs.audioStrip} onChange={(e) => setPrefs({ audioStrip: e.target.checked })} /> Show the audio status line while listening</label>
      </div>
      <p className="muted small">These only change how this device looks. They never store DJ state, PINs or sign-in details.</p>
      <h4>Add to Home Screen</h4>
      <p className="muted small">iPhone / iPad (Safari): tap the Share button, then “Add to Home Screen”. It opens full screen. Because this connection is plain HTTP, it works as a shortcut and does not work offline.</p>
      <ChecklistPanel />
      <h4>Safety</h4>
      <p className="muted small">The music keeps playing if this phone disconnects or locks. Controls turn off while the connection is down, and nothing is replayed when it returns.</p>
      {confirmOut
        ? <div className="row"><button className="danger" onClick={() => void c.logout()}>Sign out this device</button><button className="ghost" onClick={() => setConfirmOut(false)}>Cancel</button></div>
        : <button className="ghost" onClick={() => setConfirmOut(true)}>Disconnect and forget this device…</button>}
    </div>
  );
}
