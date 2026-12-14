import { useEffect, useRef, useState } from "react";
import { useApp } from "../context";
import type { EntityRef } from "../../package/format";
import type { ExportPlan, ImportPreview, ImportResult } from "../../package/PackageService";
import type { PackageProgress } from "../../platform";
import { packageUi, type PackageRequest } from "./packageUi";

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(0.1, n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const clean = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

/** Mounted once; opens when any panel calls packageUi.exportItems / importPackage. */
export function PackageHost() {
  const [req, setReq] = useState<PackageRequest>(null);
  useEffect(() => packageUi.subscribe(setReq), []);
  if (!req) return null;
  return req.mode === "export" ? <ExportDialog items={req.items} onClose={() => setReq(null)} /> : <ImportDialog path={req.path} onClose={() => setReq(null)} />;
}

function useProgress() {
  const app = useApp(), [p, setP] = useState<PackageProgress | null>(null);
  useEffect(() => app.packages.onProgress(setP), [app]);
  return [p, setP] as const;
}
function Progress({ p }: { p: PackageProgress | null }) {
  if (!p) return <p className="hint">Working…</p>;
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  return <div className="pkg-progress" role="status"><div className="pkg-bar"><i style={{ width: `${pct}%` }} /></div><span>{p.phase}{p.total ? ` · ${p.done}/${p.total}` : ""}{p.name ? ` · ${p.name}` : ""}</span></div>;
}
const Shell = ({ title, onClose, busy, children }: { title: string; onClose: () => void; busy: boolean; children: React.ReactNode }) => (
  <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title} onMouseDown={() => { if (!busy) onClose(); }}>
    <div className="modal pkg-dialog" onMouseDown={(e) => e.stopPropagation()}>
      <button className="modal-close" onClick={onClose} disabled={busy} aria-label="Close">×</button>
      <h3>{title}</h3>{children}
    </div>
  </div>
);

function ExportDialog({ items, onClose }: { items: EntityRef[]; onClose: () => void }) {
  const app = useApp(), [plan, setPlan] = useState<ExportPlan | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ path: string; bytes: number; tracks: number } | null>(null), [progress, setProgress] = useProgress();
  const key = useRef(items);
  useEffect(() => { let live = true; app.packages.plan(key.current).then((p) => live && setPlan(p), (e) => live && setError(clean(e))); return () => { live = false; }; }, [app]);
  const run = async () => {
    if (!plan) return; setBusy(true); setError(""); setProgress(null);
    try { const r = await app.packages.export(plan); if (r) setDone(r); } catch (e) { setError(clean(e)); } finally { setBusy(false); }
  };
  const s = plan?.summary;
  const parts = s ? [s.folders && plural(s.folders, "folder"), s.crates && plural(s.crates, "crate"), s.smartCrates && plural(s.smartCrates, "Smart Crate"), s.playlists && plural(s.playlists, "playlist"), s.blendGroups && plural(s.blendGroups, "Blend Group"), s.sets && plural(s.sets, "AI set"), s.events && plural(s.events, "Event Set")].filter(Boolean) as string[] : [];
  return (
    <Shell title="Export package" onClose={onClose} busy={busy}>
      {!plan && !error && <p className="hint">Working out what to include…</p>}
      {plan && !done && <>
        <p>Packs <b>{parts.join(", ") || "your selection"}</b> with <b>{plural(plan.refs.length - plan.missing.length, "music file")}</b> ({mb(plan.bytes)}) into one file you can import on another Windows or Mac computer.</p>
        {!!plan.selected.pulledIn.length && <p className="hint">Also included because they're used by what you picked: {plural(plan.selected.pulledIn.length, "item")}.</p>}
        <p className="hint">Included for each track: ratings, energy, tags, notes, cue points, beat grid and analysis. The other computer doesn't need to re-analyse anything.</p>
        {plan.warnings.map((w) => <p key={w} className="warn">⚠ {w}</p>)}
        {busy && <Progress p={progress} />}
        <div className="pkg-actions"><button onClick={onClose} disabled={busy}>Cancel</button><button className="primary" onClick={run} disabled={busy}>{busy ? "Exporting…" : "Choose where to save…"}</button></div>
      </>}
      {done && <><p>✓ Saved <b>{plural(done.tracks, "track")}</b> ({mb(done.bytes)}).</p><p className="hint pkg-path">{done.path}</p><div className="pkg-actions"><button className="primary" onClick={onClose}>Done</button></div></>}
      {error && <p className="warn" role="alert">{error}</p>}
      {error && !plan && <div className="pkg-actions"><button onClick={onClose}>Close</button></div>}
    </Shell>
  );
}

function ImportDialog({ path, onClose }: { path?: string; onClose: () => void }) {
  const app = useApp(), [preview, setPreview] = useState<ImportPreview | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(true);
  const [folder, setFolder] = useState<string | null>(null), [result, setResult] = useState<ImportResult | null>(null), [progress, setProgress] = useProgress();
  useEffect(() => {
    let live = true;
    app.packages.open(path).then((p) => { if (!live) return; if (!p) onClose(); else setPreview(p); }, (e) => live && setError(clean(e))).finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [app, path]); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = async () => { const f = await app.packages.pickFolder().catch(() => null); if (f) setFolder(f); };
  const run = async () => {
    if (!preview) return; setBusy(true); setError(""); setProgress(null);
    try { setResult(await app.packages.import(preview, folder ?? "")); } catch (e) { setError(clean(e)); } finally { setBusy(false); }
  };
  const m = preview?.manifest, c = m?.counts;
  const needFolder = !!preview && preview.newTracks > 0;
  return (
    <Shell title="Import package" onClose={onClose} busy={busy}>
      {busy && !preview && !error && <p className="hint">Reading the package…</p>}
      {preview && m && c && !result && <>
        <p><b>{m.name}</b> <span className="hint">· made {new Date(m.createdAt).toLocaleDateString()} · app {m.appVersion || "?"} · {mb(preview.sizeBytes)}</span></p>
        <ul className="pkg-items">{m.items.slice(0, 12).map((it, i) => <li key={i}><span className="hint">{({ folder: "Folder", smart: "Smart Crate", collection: "Crate", playlist: "Playlist", blendGroup: "Blend Group", set: "AI set", event: "Event Set", } as Record<string, string>)[it.kind]}</span> {it.name}</li>)}{m.items.length > 12 && <li className="hint">…and {m.items.length - 12} more</li>}</ul>
        <p>{plural(c.tracks, "track")}: <b>{preview.newTracks} new</b> ({mb(preview.newBytes)} to copy){preview.duplicates.size ? <>, <b>{preview.duplicates.size}</b> you already have (reused, not copied again)</> : null}.</p>
        {needFolder && <div className="pkg-folder"><button onClick={choose} disabled={busy}>{folder ? "Change music folder…" : "Choose where to put the music…"}</button><span className="hint pkg-path">{folder ?? "Required — the new music files are copied here."}</span></div>}
        <p className="hint">Nothing existing is changed or overwritten: crates, playlists and sets are added alongside yours (a name already in use gets a number).</p>
        {m.warnings.map((w) => <p key={w} className="warn">⚠ {w}</p>)}
        {busy && <Progress p={progress} />}
        <div className="pkg-actions"><button onClick={onClose} disabled={busy}>Cancel</button><button className="primary" onClick={run} disabled={busy || (needFolder && !folder)}>{busy ? "Importing…" : "Import"}</button></div>
      </>}
      {result && <>
        <p>✓ Imported <b>{plural(result.tracksAdded, "new track")}</b>{result.tracksReused ? <> (reused {result.tracksReused} you already had)</> : null}.</p>
        <p className="hint">Added: {[result.folders && plural(result.folders, "folder"), result.crates && plural(result.crates, "crate"), result.smartCrates && plural(result.smartCrates, "Smart Crate"), result.playlists && plural(result.playlists, "playlist"), result.blendGroups && plural(result.blendGroups, "Blend Group"), result.sets && plural(result.sets, "AI set"), result.events && plural(result.events, "Event Set")].filter(Boolean).join(", ") || "nothing else"}.</p>
        {result.warnings.map((w) => <p key={w} className="warn">⚠ {w}</p>)}
        <div className="pkg-actions"><button className="primary" onClick={onClose}>Done</button></div>
      </>}
      {error && <p className="warn" role="alert">{error}</p>}
      {error && !preview && <div className="pkg-actions"><button onClick={onClose}>Close</button></div>}
    </Shell>
  );
}
