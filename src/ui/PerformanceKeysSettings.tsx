import { useState, useSyncExternalStore } from "react";
import { useApp } from "./context";
import { describeSelector, PK_TARGETS, targetMeta, type ControlDef, type KeyboardProfile } from "../performance-keys";
import { Knob } from "./pk/widgets";

/** Settings workspace pieces: devices, the control surface (mapping), parameters, profiles and the MIDI monitor. They moved here from the old single-page Live tab; behaviour is unchanged. */

function usePk() {
  const { performanceKeys: pk, controllers } = useApp();
  const snap = useSyncExternalStore((cb) => pk.subscribe(cb), () => pk.getSnapshot());
  const ports = useSyncExternalStore((cb) => controllers.on("controllers", cb), () => controllers.getControllers());
  return { pk, snap, ports };
}

export function DevicesPanel() {
  const { pk, snap, ports } = usePk();
  const hardware = snap.devices.filter((d) => d.origin === "hardware");
  const claimedOrMatched = new Set(ports.filter((p) => p.driverId === "performance-keys").map((p) => p.portName));
  const unclaimed = ports.filter((p) => p.connected && !p.driverId && !p.mappingId);
  const others = ports.filter((p) => p.connected && p.driverId !== "performance-keys" && (p.driverId || p.mappingId));
  return (
    <div className="pkx-devices">
      {!hardware.length && !unclaimed.length && <p className="hint">No MIDI keyboard detected. Plug one in, or use the on-screen keyboard.</p>}
      <table className="pkx-table"><thead><tr><th>Status</th><th>Device</th><th>Profile</th><th>Octave</th><th>Activity</th><th /></tr></thead><tbody>
        {hardware.map((d) => (
          <tr key={d.id}>
            <td className={d.connected ? "ok" : "off"}>{d.connected ? "● Connected" : "○ Disconnected"}</td><td><b>{d.name}</b></td>
            <td><select value={d.profileId} onChange={(e) => pk.assignProfile(d.id, e.target.value)} aria-label="Profile">{snap.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td>
            <td><button onClick={() => pk.setOctave(d.id, d.octave - 1)} aria-label="Octave down">−</button> {d.octave >= 0 ? "+" : ""}{d.octave} <button onClick={() => pk.setOctave(d.id, d.octave + 1)} aria-label="Octave up">+</button></td>
            <td>{d.messages} messages{d.sustain ? " · sustain held" : ""}</td>
            <td>{claimedOrMatched.has(d.name) && snap.claimed.includes(d.name) && <button onClick={() => pk.releasePort(d.name)}>Stop using as keyboard</button>}</td>
          </tr>))}
        {others.map((p) => <tr key={p.portName}><td className="ok">● Connected</td><td><b>{p.portName}</b></td><td colSpan={4}>{p.driverName ?? p.mappingName} <small className="hint">(managed in Settings → Controllers)</small></td></tr>)}
        {unclaimed.map((p) => <tr key={p.portName}><td className="ok">● Connected</td><td>{p.portName}</td><td colSpan={3} className="hint">not a known controller</td><td><button onClick={() => pk.claimPort(p.portName)}>Use as Performance Keys keyboard</button></td></tr>)}
      </tbody></table>
    </div>
  );
}

/** The selected profile's controls as tiles: live value, what it does, MIDI Learn. */
export function ControlSurface() {
  const { pk, snap } = usePk();
  const [profileId, setProfileId] = useState("");
  const hardware = snap.devices.filter((d) => d.origin === "hardware");
  const sel: KeyboardProfile | undefined = snap.profiles.find((p) => p.id === (profileId || hardware[0]?.profileId || "factory.generic-keyboard"));
  const dev = hardware.find((d) => d.profileId === sel?.id) ?? hardware[0];
  if (!sel) return null;
  const issues = snap.issues[sel.id] ?? [];
  const editable = !sel.factory;
  return (
    <div className="pkx-surface">
      <div className="pkx-row">
        <b>Controls for</b>
        <select value={sel.id} onChange={(e) => setProfileId(e.target.value)}>{snap.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}{p.factory ? " (factory)" : ""}</option>)}</select>
        {sel.factory && <small className="hint">Factory profile: learning or editing makes your own copy.</small>}
        <small className="hint">Controls the keyboard has been heard sending show a ✓.</small>
      </div>
      {sel.notes && <p className="hint">{sel.notes}</p>}
      {issues.filter((i) => i.level === "error").map((i, k) => <div key={k} role="alert" className="pkx-err">✖ {i.message}</div>)}
      {issues.filter((i) => i.level === "warn" && !i.message.includes("not learned")).map((i, k) => <div key={k} className="hint">⚠ {i.message}</div>)}
      <div className="pkx-tiles">
        {sel.controls.map((c: ControlDef) => {
          const learning = snap.learn?.controlId === c.id;
          const val = dev ? snap.values[dev.id]?.[c.id] : undefined;
          const t = targetMeta(c.target)?.label ?? c.target ?? "unassigned";
          return (
            <div key={c.id} className={`pkx-tile ${learning ? "learning" : ""} kind-${c.kind}`}>
              <div className="top"><b>{c.label}</b>{c.observed && <span title="Confirmed by a real message from the device"> ✓</span>}</div>
              <div className="bar" role="meter" aria-label={`${c.label} value`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((val ?? 0) * 100)}><i style={{ width: `${(val ?? 0) * 100}%` }} /></div>
              <small className="hint">{describeSelector(c.selector)}</small>
              {editable ? <select value={c.target ?? ""} onChange={(e) => pk.setControl(sel.id, c.id, { target: e.target.value || null })} aria-label={`${c.label} does`}>
                <option value="">— unassigned —</option>{PK_TARGETS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}{c.target?.startsWith("cmd:") && <option value={c.target}>{c.target}</option>}</select> : <span className="tgt">{t}</span>}
              <button onClick={() => (learning ? pk.cancelLearn() : pk.startLearn(c.id))}>{learning ? "Move the control… (cancel)" : "MIDI Learn"}</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ParametersPanel() {
  const { pk, snap } = usePk();
  return (
    <div>
      <small className="hint">Hardware knobs use pickup: a knob waits until it reaches the on-screen value, so nothing jumps.</small>
      <div className="pkx-knobs wide">
        {PK_TARGETS.filter((t) => t.kind === "param").map((t) => {
          const pick = snap.pickups.find((p) => p.target === t.id);
          return <div key={t.id}><Knob label={t.label} value={snap.params[t.id] ?? 0} def={t.defaultValue ?? 0.5} onChange={(v) => pk.setParam(t.id, v)} size={40} />
            {pick && <small className="hint">⇢ knob at {Math.round(pick.hardware * 100)}%: move it {pick.direction > 0 ? "up" : "down"}</small>}</div>;
        })}
      </div>
    </div>
  );
}

export function ProfilesPanel() {
  const { pk, snap } = usePk();
  const [importText, setImportText] = useState(""); const [message, setMessage] = useState("");
  return (
    <div>
      {snap.profiles.map((p) => <div key={p.id} className="pkx-row">
        {!p.factory && <button aria-label={p.favourite ? "Remove from favourites" : "Add to favourites"} aria-pressed={p.favourite} onClick={() => pk.updateProfile(p.id, { favourite: !p.favourite })}>{p.favourite ? "★" : "☆"}</button>}
        <b>{p.name}</b> <small className="hint">{p.factory ? "factory" : "yours"} · {p.keyCount} keys</small>
        <button onClick={() => { const c = pk.duplicateProfile(p.id); setMessage(c ? `Duplicated as “${c.name}”` : ""); }}>Duplicate</button>
        <button onClick={() => { const t = pk.exportProfile(p.id); if (t) { void navigator.clipboard?.writeText(t); setImportText(t); setMessage("Exported: copied to the clipboard and shown below"); } }}>Export</button>
        {!p.factory && <><button onClick={() => { const n = window.prompt("Rename profile", p.name); if (n) pk.updateProfile(p.id, { name: n }); }}>Rename</button>
          <button onClick={() => { if (window.confirm(`Delete “${p.name}”?`)) pk.deleteProfile(p.id); }}>Delete</button></>}
      </div>)}
      <textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={4} className="pkx-text" placeholder="Paste an exported profile here to import" aria-label="Profile JSON" />
      <div className="pkx-row">
        <button onClick={() => { const r = pk.importProfile(importText); setMessage(r.ok ? `Imported “${r.profile.name}”${r.warnings.length ? ` (${r.warnings.length} warnings)` : ""}` : `Import failed: ${r.errors.join("; ")}`); }}>Import</button>
        <button onClick={() => { if (window.confirm("Remove all your profiles and device assignments? Factory profiles stay.")) { pk.factoryReset(); setMessage("Factory profiles restored"); } }}>Factory reset</button>
        {message && <span role="status" className="hint">{message}</span>}
      </div>
    </div>
  );
}

export function MidiMonitor() {
  const { snap } = usePk();
  return (
    <div>
      <div>Processing time (software only, not audio latency): median {snap.stats.p50.toFixed(3)} ms · 95th percentile {snap.stats.p95.toFixed(3)} ms · max {snap.stats.max.toFixed(3)} ms over {snap.stats.count} messages · {snap.stats.errors} errors</div>
      <small className="hint">Held notes: {snap.held.length}. This log shows what Performance Keys did with each message.</small>
      <div className="pkx-log" role="log" aria-label="MIDI activity">{snap.diag.length === 0 ? <span className="hint">No messages yet. Play a key.</span> : snap.diag.map((d) => <div key={d.id}><span>{d.deviceId}</span><span>{d.text}</span><span>{d.routed}</span></div>)}</div>
    </div>
  );
}
