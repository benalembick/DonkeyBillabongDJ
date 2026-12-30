import { useEffect, useReducer, useState } from "react";
import { useApp } from "./context";
import { labelOf, type PkBundle } from "../performance-keys/packs/bundle";
import type { PackPreview } from "../performance-keys/packs/manager";
import { MAX_LAYERS, type SampleLayer } from "../performance-keys/sampler/types";
import { noteName } from "../performance-keys";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };
const mb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const ACTION_TEXT = { install: "New pack", update: "Update", same: "Already installed", downgrade: "Older than yours", incompatible: "Needs a newer app", invalid: "Not a pack" } as const;

/** Performance Packs: sounds, sessions, patterns and macros that come as one installable, removable unit with a licence and a source. */
export function PacksPanel() {
  const { packs: mgr, packages } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0); useEffect(() => mgr.on(() => tick()), [mgr]);
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const [incoming, setIncoming] = useState<{ bundle: PkBundle; preview: PackPreview } | null>(null); const [accept, setAccept] = useState(false);
  const open = async () => { setMsg(""); try { const p = await packages.open(); if (!p) return; if (!p.pk) { setMsg("That package has no Performance Keys resources."); return; } setIncoming({ bundle: p.pk.bundle, preview: mgr.preview(p.pk.bundle) }); setAccept(false); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } };
  const install = async () => { if (!incoming) return; setBusy(true); const r = await mgr.install(incoming.bundle, { acceptLicence: accept }); setBusy(false); setMsg(r.ok ? `Installed “${r.pack.name}” ${r.pack.version}: ${r.result.installed.length} items.${r.result.warnings.length ? " " + r.result.warnings.join(" ") : ""}` : r.error); if (r.ok) setIncoming(null); };
  const pv = incoming?.preview;
  return (
    <div style={box} aria-label="Performance packs">
      <b>Performance Packs</b> <span className="hint">· {mgr.list().length} installed · {mb(mgr.totalBytes())} · stored outside the app, so they never grow the install</span>
      <p className="hint" style={{ margin: "4px 0" }}>A pack is a set of instruments, sound sets, patterns, macros and sessions from one source. Installing puts them in the normal lists; switching a pack off takes them out without losing the pack; removing keeps anything you edited.</p>
      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 6 }}>
        {mgr.list().map((p) => (
          <li key={p.id} style={{ borderTop: "1px solid rgba(128,128,128,.25)", paddingTop: 4 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <b>{p.name}</b> <span className="hint">v{p.version}{p.author ? ` · ${p.author}` : ""} · {p.resources.length} items · {mb(p.bytes)}</span>
              <label><input type="checkbox" checked={p.enabled} onChange={(e) => void mgr.setEnabled(p.id, e.target.checked).then((r) => setMsg(r.message))} /> On</label>
              <button onClick={() => { if (window.confirm(`Remove “${p.name}”? Anything you changed is kept.`)) void mgr.remove(p.id).then((r) => setMsg(r.ok ? `Removed ${r.removed} items${r.kept.length ? `; kept ${r.kept.length} you changed` : ""}.` : `Still needed by ${r.blockedBy.map((b) => `“${b.name}”`).join(", ")}. Change those first.`)); }}>Remove</button>
            </div>
            <div className="hint">{p.description}{p.licence?.name ? ` Licence: ${p.licence.name}${p.licence.url ? ` (${p.licence.url})` : ""}.` : ""}{p.provenance ? ` Source: ${p.provenance}.` : ""}</div>
          </li>
        ))}
        {mgr.list().length === 0 && <li className="hint">No packs installed.</li>}
      </ul>
      <button style={{ marginTop: 6 }} onClick={() => void open()}>Install a pack from a file…</button>
      {incoming && pv && (
        <div style={{ marginTop: 8 }}>
          <b>{pv.pack?.name ?? incoming.bundle.name}</b> <span className="hint">{ACTION_TEXT[pv.action]}{pv.installed ? ` (you have ${pv.installed.version})` : ""} · {mb(pv.bytes)} · {pv.items?.summary}</span>
          {pv.pack?.description && <p className="hint" style={{ margin: "2px 0" }}>{pv.pack.description}</p>}
          {pv.notes.map((n, i) => <div key={i} className="warn">⚠ {n}</div>)}
          <div className="hint">{[...new Set(incoming.bundle.resources.map((r) => labelOf(r.kind)))].join(", ")}</div>
          {pv.licenceRequired && <div><div className="hint">Licence: {pv.pack?.licence?.name}{pv.pack?.licence?.url ? ` · ${pv.pack.licence.url}` : ""}</div>{pv.pack?.licence?.text && <pre style={{ maxHeight: 100, overflow: "auto", whiteSpace: "pre-wrap" }}>{pv.pack.licence.text}</pre>}<label><input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} /> I have read and accept this licence</label></div>}
          <div style={{ marginTop: 4 }}><button disabled={busy || pv.action === "same" || pv.action === "incompatible" || pv.action === "invalid" || (pv.licenceRequired && !accept)} onClick={() => void install()}>{pv.action === "update" ? "Update" : "Install"}</button> <button onClick={() => setIncoming(null)}>Cancel</button></div>
        </div>
      )}
      {msg && <p role="status" className="hint">{msg}</p>}
    </div>
  );
}

/** Multisample editor for Pitch Play: several samples, each covering its own keys and velocities, each with its own root note. */
export function LayersPanel() {
  const { samplerLibrary: lib, performanceSound: snd } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0); useEffect(() => lib.on("change", () => tick()), [lib]);
  const s = lib.active(); const id = lib.activeId(); if (!s || !id || s.kind !== "pitch" || s.factory) return null;
  const layers = s.layers ?? []; const samples = lib.listSamples().filter((x) => x.source !== "factory");
  const edit = (fn: (l: SampleLayer[]) => void) => { lib.edit(id, (x) => { const c = [...(x.layers ?? [])]; fn(c); if (c.length) x.layers = c; else delete x.layers; }); snd.refreshSampler(); };
  const num = (v: string, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  return (
    <div style={box} aria-label="Multisample layers">
      <b>Multisample layers</b> <span className="hint">Each layer plays for its own keys and loudness. With layers, they replace the single sample above.</span>
      {layers.map((l, i) => (
        <div key={i} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", padding: "3px 0" }}>
          <select value={l.sampleId} onChange={(e) => edit((c) => { c[i] = { ...l, sampleId: e.target.value }; })} aria-label="Layer sample">{samples.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}{!samples.some((x) => x.id === l.sampleId) && <option value={l.sampleId}>(missing)</option>}</select>
          <label>root <input type="number" min={0} max={127} value={l.root} style={{ width: 54 }} onChange={(e) => edit((c) => { c[i] = { ...l, root: num(e.target.value, l.root) }; })} /> {noteName(l.root)}</label>
          <label>keys <input type="number" min={0} max={127} value={l.lo} style={{ width: 54 }} onChange={(e) => edit((c) => { c[i] = { ...l, lo: num(e.target.value, l.lo) }; })} />–<input type="number" min={0} max={127} value={l.hi} style={{ width: 54 }} onChange={(e) => edit((c) => { c[i] = { ...l, hi: num(e.target.value, l.hi) }; })} /></label>
          <label>velocity <input type="number" min={1} max={127} value={l.velLo} style={{ width: 54 }} onChange={(e) => edit((c) => { c[i] = { ...l, velLo: num(e.target.value, l.velLo) }; })} />–<input type="number" min={1} max={127} value={l.velHi} style={{ width: 54 }} onChange={(e) => edit((c) => { c[i] = { ...l, velHi: num(e.target.value, l.velHi) }; })} /></label>
          <button onClick={() => edit((c) => { c.splice(i, 1); })}>Remove</button>
        </div>
      ))}
      <button disabled={!samples.length || layers.length >= MAX_LAYERS} onClick={() => edit((c) => { c.push({ sampleId: samples[0]!.id, root: s.rootNote, lo: 0, hi: 127, velLo: 1, velHi: 127, gain: 1 }); })}>Add a layer</button>
      {!samples.length && <span className="hint"> Import or capture a sample first.</span>}
    </div>
  );
}
