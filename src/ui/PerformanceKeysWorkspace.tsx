import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useApp } from "./context";
import { SoundPanel, SoundDiagnostics } from "./PerformanceKeysSound";
import { MusicalContextCard, SmartPlayPanel } from "./PerformanceKeysSmart";
import { ShowPanel } from "./PerformanceKeysShow";
import { StageLinkPanel } from "./PerformanceKeysMapping";
import { RecorderPanel } from "./PerformanceKeysRecord";
import { MacrosPanel, ZonesPanel } from "./PerformanceKeysFx";
import { DrumMachinePanel, SamplerPanel } from "./PerformanceKeysSampler";
import { RemixPanel } from "./PerformanceKeysRemix";
import { SessionsPanel, SharePanel } from "./PerformanceKeysSessions";
import { LayersPanel, PacksPanel } from "./PerformanceKeysPacks";
import { AudioRecordPanel, PublishedPanel } from "./PerformanceKeysAudio";
import { LivePresetsPanel, PatternEditor, RhythmPanel } from "./PerformanceKeysRhythm";
import { describeSelector, isBlackKey, noteName, PK_TARGETS, targetMeta, type ControlDef, type KeyboardProfile } from "../performance-keys";

type Tab = "live" | "mapping" | "diagnostics" | "profiles";
const COMPUTER_KEYS = "awsedftgyhujkolp;'".split("");
const SIZES: Record<number, number> = { 25: 48, 37: 48, 49: 36, 61: 36 };
const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };

function Keyboard({ count, low, held, onDown, onUp }: { count: number; low: number; held: Set<number>; onDown: (n: number) => void; onUp: (n: number) => void }) {
  const notes = Array.from({ length: count }, (_, i) => low + i);
  const whites = notes.filter((n) => !isBlackKey(n));
  const w = 100 / whites.length;
  const pos = (n: number) => whites.filter((x) => x < n).length;
  const btn = (n: number, style: React.CSSProperties, black: boolean) => (
    <button key={n} aria-label={`${noteName(n)}${held.has(n) ? " (sounding)" : ""}`} aria-pressed={held.has(n)}
      onPointerDown={(e) => { try { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* synthetic or already-ended pointer */ } onDown(n); }} onPointerUp={() => onUp(n)} onPointerCancel={() => onUp(n)} onLostPointerCapture={() => onUp(n)}
      style={{ position: "absolute", top: 0, height: black ? "60%" : "100%", padding: 0, border: "1px solid #222", borderRadius: "0 0 4px 4px", background: held.has(n) ? "#f5a623" : black ? "#111" : "#f4f4f4", color: black ? "#eee" : "#222", fontSize: 9, display: "flex", alignItems: "flex-end", justifyContent: "center", touchAction: "none", zIndex: black ? 2 : 1, ...style }}>
      {held.has(n) ? "●" : n % 12 === 0 ? noteName(n) : ""}
    </button>
  );
  return (
    <div style={{ position: "relative", height: 110, userSelect: "none" }} role="group" aria-label="On-screen keyboard">
      {whites.map((n) => btn(n, { left: `${pos(n) * w}%`, width: `${w}%` }, false))}
      {notes.filter(isBlackKey).map((n) => btn(n, { left: `${pos(n) * w - w * 0.3}%`, width: `${w * 0.6}%` }, true))}
    </div>
  );
}

export function PerformanceKeysWorkspace() {
  const { performanceKeys: pk, controllers } = useApp();
  const snap = useSyncExternalStore((cb) => pk.subscribe(cb), () => pk.getSnapshot());
  const ports = useSyncExternalStore((cb) => controllers.on("controllers", cb), () => controllers.getControllers());
  const [tab, setTab] = useState<Tab>("live");
  const [size, setSize] = useState(37);
  const [computerKeys, setComputerKeys] = useState(false);
  const [importText, setImportText] = useState("");
  const [message, setMessage] = useState("");
  const [profileId, setProfileId] = useState<string>("");
  const down = useRef(new Set<string>());

  // On-screen keyboard also plays from the computer keyboard (opt-in so typing elsewhere is never hijacked).
  useEffect(() => {
    if (!computerKeys) return;
    const low = SIZES[size] ?? 48;
    const map = (k: string) => { const i = COMPUTER_KEYS.indexOf(k.toLowerCase()); return i < 0 ? null : low + 12 + i; };
    const kd = (e: KeyboardEvent) => { if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || /input|textarea|select/i.test((e.target as HTMLElement)?.tagName ?? "")) return; const n = map(e.key); if (n !== null && !down.current.has(e.key)) { down.current.add(e.key); pk.virtualNote(true, n); } };
    const ku = (e: KeyboardEvent) => { const n = map(e.key); if (n !== null && down.current.delete(e.key)) pk.virtualNote(false, n); };
    window.addEventListener("keydown", kd); window.addEventListener("keyup", ku);
    return () => { window.removeEventListener("keydown", kd); window.removeEventListener("keyup", ku); for (const k of down.current) { const n = map(k); if (n !== null) pk.virtualNote(false, n); } down.current.clear(); };
  }, [computerKeys, size, pk]);

  const heldSet = new Set(snap.held.map((v) => v.outNote));
  const hardware = snap.devices.filter((d) => d.origin === "hardware");
  const claimedOrMatched = new Set(ports.filter((p) => p.driverId === "performance-keys").map((p) => p.portName));
  const unclaimed = ports.filter((p) => p.connected && !p.driverId && !p.mappingId);
  const selProfile: KeyboardProfile | undefined = snap.profiles.find((p) => p.id === (profileId || hardware[0]?.profileId || "factory.generic-keyboard"));
  const dev = hardware.find((d) => d.profileId === selProfile?.id) ?? hardware[0];
  const issues = selProfile ? snap.issues[selProfile.id] ?? [] : [];

  return (
    <div style={{ padding: 12, overflow: "auto", height: "100%" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0 }}>Performance Keys</h2>
        <span className="hint">MIDI input, profiles, instruments and the performance mixer. Smart Play, chords and beat sync arrive in later work packages.</span>
        <span style={{ flex: 1 }} />
        <button onClick={() => pk.panic()} title="Release every note and held action started by Performance Keys. Decks and other controllers are not affected." style={{ background: "#b3261e", color: "#fff", fontWeight: 700, padding: "6px 14px", borderRadius: 4, border: 0 }}>PANIC</button>
      </div>
      <div role="tablist" style={{ display: "flex", gap: 6, marginBottom: 10 }}>
        {([["live", "Live"], ["mapping", "MIDI Mapping"], ["diagnostics", "Diagnostics"], ["profiles", "Profiles"]] as const).map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} style={{ fontWeight: tab === id ? 700 : 400, textDecoration: tab === id ? "underline" : "none" }}>{label}</button>)}
      </div>
      {snap.loadIssues.map((m, i) => <div key={i} className="hint" role="alert">⚠ {m}</div>)}
      {message && <div className="hint" role="status">{message}</div>}

      {tab === "live" && <>
        <div style={box}>
          <b>Keyboards</b>
          {!hardware.length && !unclaimed.length && <div className="hint">No MIDI keyboard detected. Plug one in, or use the on-screen keyboard below.</div>}
          {hardware.map((d) => (
            <div key={d.id} style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0", flexWrap: "wrap" }}>
              <span aria-label={d.connected ? "connected" : "disconnected"}>{d.connected ? "● Connected" : "○ Disconnected"}</span> <b>{d.name}</b>
              <select value={d.profileId} onChange={(e) => pk.assignProfile(d.id, e.target.value)} aria-label="Profile">{snap.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              <span>Octave {d.octave >= 0 ? "+" : ""}{d.octave}</span>
              <button onClick={() => pk.setOctave(d.id, d.octave - 1)} aria-label="Octave down">−</button><button onClick={() => pk.setOctave(d.id, d.octave + 1)} aria-label="Octave up">+</button>
              {d.sustain && <span>Sustain held</span>}<span className="hint">{d.messages} messages</span>
              {claimedOrMatched.has(d.name) && snap.claimed.includes(d.name) && <button onClick={() => pk.releasePort(d.name)}>Stop using as keyboard</button>}
            </div>
          ))}
          {unclaimed.map((p) => (
            <div key={p.portName} style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0" }}>
              <span>{p.portName}</span><span className="hint">not a known controller</span>
              <button onClick={() => pk.claimPort(p.portName)}>Use as Performance Keys keyboard</button>
            </div>
          ))}
        </div>
        <MusicalContextCard />
        <SessionsPanel />
        <LivePresetsPanel />
        <SmartPlayPanel />
        <RhythmPanel />
        <DrumMachinePanel />
        <SamplerPanel />
        <RemixPanel />
        <LayersPanel />
        <ZonesPanel />
        <MacrosPanel />
        <RecorderPanel />
        <AudioRecordPanel />
        <PublishedPanel />
        <SharePanel />
        <PacksPanel />
        <ShowPanel />
        <StageLinkPanel />
        <PatternEditor />
        <SoundPanel />
        <div style={box}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
            <b>On-screen keyboard</b>
            <label>Keys <select value={size} onChange={(e) => setSize(Number(e.target.value))}>{Object.keys(SIZES).map((k) => <option key={k}>{k}</option>)}</select></label>
            <label><input type="checkbox" checked={computerKeys} onChange={(e) => setComputerKeys(e.target.checked)} /> Play with computer keys (A W S E D F T G Y H U J K O L P)</label>
            <span className="hint">Sounding notes show ● and orange. Same engine as a physical keyboard.</span>
          </div>
          <Keyboard count={size} low={SIZES[size] ?? 48} held={heldSet}
            onDown={(n) => pk.virtualNote(true, n)} onUp={(n) => pk.virtualNote(false, n)} />
          <div className="hint" style={{ marginTop: 6 }}>Held: {snap.held.length ? snap.held.map((v) => `${noteName(v.outNote)}${v.origin === "virtual" ? " (screen)" : ""}`).join(", ") : "none"}</div>
        </div>
        <div style={box}>
          <b>Parameters</b> <span className="hint">(hardware knobs use pickup: a knob waits until it reaches the on-screen value, so nothing jumps)</span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(230px,1fr))", gap: 6, marginTop: 6 }}>
            {PK_TARGETS.filter((t) => t.kind === "param").map((t) => {
              const pick = snap.pickups.find((p) => p.target === t.id);
              return <label key={t.id} style={{ display: "block" }}>{t.label} {Math.round((snap.params[t.id] ?? 0) * 100)}%
                <input type="range" min={0} max={100} value={Math.round((snap.params[t.id] ?? 0) * 100)} onChange={(e) => pk.setParam(t.id, Number(e.target.value) / 100)} style={{ width: "100%" }} />
                {pick && <span className="hint">⇢ knob at {Math.round(pick.hardware * 100)}% — move it {pick.direction > 0 ? "up" : "down"} to take over</span>}</label>;
            })}
          </div>
        </div>
      </>}

      {tab === "mapping" && selProfile && <div style={box}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <b>Controls for</b>
          <select value={selProfile.id} onChange={(e) => setProfileId(e.target.value)}>{snap.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}{p.factory ? " (factory)" : ""}</option>)}</select>
          {selProfile.factory && <span className="hint">Factory profile: learning or editing makes your own copy.</span>}
        </div>
        {selProfile.notes && <p className="hint">{selProfile.notes}</p>}
        {issues.filter((i) => i.level === "error").map((i, k) => <div key={k} role="alert">✖ {i.message}</div>)}
        {issues.filter((i) => i.level === "warn" && !i.message.includes("not learned")).map((i, k) => <div key={k} className="hint">⚠ {i.message}</div>)}
        <table style={{ width: "100%", marginTop: 6 }}>
          <thead><tr style={{ textAlign: "left" }}><th>Control</th><th>MIDI message</th><th>Does</th><th>Live</th><th /></tr></thead>
          <tbody>{selProfile.controls.map((c: ControlDef) => {
            const learning = snap.learn?.controlId === c.id;
            const val = dev ? snap.values[dev.id]?.[c.id] : undefined;
            const editable = !selProfile.factory;
            return <tr key={c.id}>
              <td>{c.label}{c.observed && <span title="Confirmed by a real message from the device"> ✓</span>}</td>
              <td>{describeSelector(c.selector)}</td>
              <td>{editable ? <select value={c.target ?? ""} onChange={(e) => pk.setControl(selProfile.id, c.id, { target: e.target.value || null })}>
                <option value="">— unassigned —</option>{PK_TARGETS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                {c.target?.startsWith("cmd:") && <option value={c.target}>{c.target}</option>}</select> : (targetMeta(c.target)?.label ?? c.target ?? "—")}</td>
              <td>{val === undefined ? "" : <meter min={0} max={1} value={val} aria-label={`${c.label} value`} />}</td>
              <td><button onClick={() => (learning ? pk.cancelLearn() : pk.startLearn(c.id))}>{learning ? "Move the control… (cancel)" : "Learn"}</button></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}

      {tab === "diagnostics" && <SoundDiagnostics />}
      {tab === "diagnostics" && <div style={box}>
        <div>Processing time (software only, not audio latency): median {snap.stats.p50.toFixed(3)} ms · 95th percentile {snap.stats.p95.toFixed(3)} ms · max {snap.stats.max.toFixed(3)} ms over {snap.stats.count} messages · {snap.stats.errors} errors</div>
        <div className="hint">Held notes: {snap.held.length}. Controller monitor in Settings shows every device; this log shows what Performance Keys did with each message.</div>
        <table style={{ width: "100%", marginTop: 6, fontFamily: "monospace", fontSize: 12 }}>
          <thead><tr style={{ textAlign: "left" }}><th>Device</th><th>Message</th><th>Result</th></tr></thead>
          <tbody>{snap.diag.map((d) => <tr key={d.id}><td>{d.deviceId}</td><td>{d.text}</td><td>{d.routed}</td></tr>)}</tbody>
        </table>
      </div>}

      {tab === "profiles" && <div style={box}>
        {snap.profiles.map((p) => <div key={p.id} style={{ display: "flex", gap: 8, alignItems: "center", margin: "4px 0", flexWrap: "wrap" }}>
          {!p.factory && <button aria-label={p.favourite ? "Remove from favourites" : "Add to favourites"} aria-pressed={p.favourite} onClick={() => pk.updateProfile(p.id, { favourite: !p.favourite })}>{p.favourite ? "★" : "☆"}</button>}
          <b>{p.name}</b> <span className="hint">{p.factory ? "factory" : "yours"} · {p.keyCount} keys</span>
          <button onClick={() => { const c = pk.duplicateProfile(p.id); setMessage(c ? `Duplicated as “${c.name}”` : ""); }}>Duplicate</button>
          <button onClick={() => { const t = pk.exportProfile(p.id); if (t) { void navigator.clipboard?.writeText(t); setImportText(t); setMessage("Exported — copied to the clipboard and shown below"); } }}>Export</button>
          {!p.factory && <>
            <button onClick={() => { const n = window.prompt("Rename profile", p.name); if (n) pk.updateProfile(p.id, { name: n }); }}>Rename</button>
            <button onClick={() => { if (window.confirm(`Delete “${p.name}”?`)) pk.deleteProfile(p.id); }}>Delete</button></>}
        </div>)}
        <textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={6} style={{ width: "100%", marginTop: 8 }} placeholder="Paste an exported profile here to import" aria-label="Profile JSON" />
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          <button onClick={() => { const r = pk.importProfile(importText); setMessage(r.ok ? `Imported “${r.profile.name}”${r.warnings.length ? ` (${r.warnings.length} warnings)` : ""}` : `Import failed: ${r.errors.join("; ")}`); }}>Import</button>
          <button onClick={() => { if (window.confirm("Remove all your profiles and device assignments? Factory profiles stay.")) { pk.factoryReset(); setMessage("Factory profiles restored"); } }}>Factory reset</button>
        </div>
      </div>}
    </div>
  );
}
