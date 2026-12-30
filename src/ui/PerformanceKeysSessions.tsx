import { useEffect, useMemo, useReducer, useState } from "react";
import { useApp } from "./context";
import { RES_KINDS, labelOf, refKey, type ImportPreview, type PkBundle, type ResKind, type ResRef } from "../performance-keys/packs/bundle";
import type { Activation } from "../performance-keys/packs/sessions";

const box: React.CSSProperties = { border: "1px solid var(--border, #444)", borderRadius: 6, padding: 10, marginBottom: 10 };
const needText = (r: ResRef) => `${labelOf(r.kind).toLowerCase()} “${r.id}”`;

/** Performance Sessions: the whole performing setup in one recallable item. Recalling never starts sound or touches lighting outputs. */
export function SessionsPanel() {
  const { sessions: lib } = useApp();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => lib.on(() => tick()), [lib]);
  const [q, setQ] = useState(""); const [favOnly, setFavOnly] = useState(false); const [when, setWhen] = useState<Activation>("now"); const [name, setName] = useState(""); const [msg, setMsg] = useState("");
  const list = lib.search(q, { favourites: favOnly });
  const go = (id: string) => { const r = lib.activate(id, when); setMsg(r.scheduled ? `Will switch on the next ${when}.` : r.ok ? (r.warnings.length ? r.warnings.join(" ") : "Session recalled.") : r.warnings.join(" ")); };
  return (
    <div style={box} aria-label="Performance sessions">
      <b>Sessions</b>
      <p className="hint" style={{ margin: "4px 0" }}>A session brings back a whole setup: playing mode, beat engine, instrument, sound set, keyboard profile, macros, mix and visual mappings. Recalling one lets go of held notes and running patterns first, and it never starts a sound or changes lighting outputs.</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sessions" aria-label="Search sessions" />
        <label><input type="checkbox" checked={favOnly} onChange={(e) => setFavOnly(e.target.checked)} /> Favourites</label>
        <label>Switch <select value={when} onChange={(e) => setWhen(e.target.value as Activation)} aria-label="When to switch"><option value="now">immediately</option><option value="beat">on the next beat</option><option value="bar">on the next bar</option></select></label>
      </div>
      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 4 }}>
        {list.map((s) => {
          const v = lib.validate(s.id);
          return (
            <li key={s.id} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <button aria-label={s.favourite ? "Remove favourite" : "Make favourite"} onClick={() => lib.setFavourite(s.id, !s.favourite)}>{s.favourite ? "★" : "☆"}</button>
              <b>{s.name}</b>{lib.activeId() === s.id && <span className="hint">· active</span>}
              <span className="hint" title={s.note}>{s.note.slice(0, 70)}</span>
              {!v.ok && <span className="warn" title={v.missing.map(needText).join(", ")}>missing {v.missing.length}</span>}
              <button onClick={() => go(s.id)}>Recall</button>
              <button onClick={() => lib.duplicate(s.id)}>Duplicate</button>
              {!s.factory && <><button onClick={() => lib.overwrite(s.id)} title="Replace with the current setup">Update</button><button onClick={() => { const n = window.prompt("Rename session", s.name); if (n) lib.rename(s.id, n); }}>Rename</button><button onClick={() => lib.remove(s.id)}>Delete</button></>}
            </li>
          );
        })}
        {list.length === 0 && <li className="hint">No sessions match.</li>}
      </ul>
      <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name for the current setup" aria-label="Session name" />
        <button onClick={() => { if (lib.save(name || "My session")) { setName(""); setMsg("Saved."); } else setMsg("The session limit was reached."); }}>Save current setup</button>
      </div>
      {msg && <p role="status" className="hint">{msg}</p>}
    </div>
  );
}

/** Share Performance Keys resources as a portable package, and bring a package's resources in. */
export function SharePanel() {
  const app = useApp(); const { pkBundles: pk, packages } = app;
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => app.sessions.on(() => tick()), [app.sessions]);
  const [pick, setPick] = useState<Set<string>>(new Set()); const [msg, setMsg] = useState(""); const [name, setName] = useState("My Performance Keys");
  const [incoming, setIncoming] = useState<{ bundle: PkBundle; preview: ImportPreview; path: string } | null>(null);
  const [asPack, setAsPack] = useState(false); const [ver, setVer] = useState("1.0.0"); const [author, setAuthor] = useState(""); const [licence, setLicence] = useState("");
  const [resolution, setResolution] = useState<"keep-both" | "replace" | "skip">("keep-both");
  const items = useMemo(() => pk.registry.list().filter((x) => !x.builtin && x.kind !== "sample"), [pk, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const roots = (): ResRef[] => items.filter((i) => pick.has(refKey(i))).map((i) => ({ kind: i.kind, id: i.id }));
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "pack";
  const bundle = (): PkBundle | null => (pick.size ? pk.build(roots(), name, asPack ? { id: `user.${slug(name)}`, name, version: ver || "1.0.0", author, description: "", licence: licence.trim() ? { name: licence.trim() } : null, provenance: author ? `Made by ${author}` : "Made on this computer" } : undefined) : null);
  const preview = bundle();
  const doExport = async () => {
    const b = bundle(); if (!b) return; setMsg("Saving…");
    try { const plan = await packages.plan([]); const r = await packages.export(plan, { pk: b }); setMsg(r ? `Saved ${b.resources.length} resources to the package.${b.warnings.length ? " " + b.warnings.join(" ") : ""}` : "Cancelled."); } catch (e) { setMsg(`Could not save: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const doOpen = async () => {
    setMsg(""); try { const p = await packages.open(); if (!p) return; if (!p.pk) { setMsg("That package has no Performance Keys resources."); return; } setIncoming({ bundle: p.pk.bundle, preview: p.pk.preview, path: p.path }); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };
  const doImport = () => { if (!incoming) return; const r = pk.apply(incoming.bundle, { resolution }); setMsg(`Installed ${r.installed.length}, skipped ${r.skipped.length}.${r.warnings.length ? " " + r.warnings.join(" ") : ""}`); setIncoming(null); tick(); };
  const kinds = RES_KINDS.filter((k) => k.id !== "sample");
  return (
    <div style={box} aria-label="Share Performance Keys">
      <b>Share and import</b>
      <p className="hint" style={{ margin: "4px 0" }}>Choose things you made. Everything each one needs (a sound set’s samples, a session’s instrument and macros) comes along once, with no duplicates. Built-in items are never included.</p>
      {kinds.map((k) => { const rows = items.filter((i) => i.kind === (k.id as ResKind)); return rows.length ? (
        <fieldset key={k.id} style={{ border: 0, padding: 0, margin: "4px 0" }}><legend className="hint">{k.plural}</legend>
          {rows.map((r) => <label key={refKey(r)} style={{ marginRight: 10 }}><input type="checkbox" checked={pick.has(refKey(r))} onChange={() => setPick((c) => { const n = new Set(c); if (n.has(refKey(r))) n.delete(refKey(r)); else n.add(refKey(r)); return n; })} /> {r.name}</label>)}
        </fieldset>) : null; })}
      {items.length === 0 && <p className="hint">You haven’t made anything yet to share.</p>}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Package name" />
        <label><input type="checkbox" checked={asPack} onChange={(e) => setAsPack(e.target.checked)} /> As a pack</label>
        {asPack && <><input value={ver} onChange={(e) => setVer(e.target.value)} aria-label="Pack version" style={{ width: 70 }} /><input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Author" aria-label="Author" /><input value={licence} onChange={(e) => setLicence(e.target.value)} placeholder="Licence (e.g. CC-BY 4.0)" aria-label="Licence" /></>}
        <button disabled={!preview} onClick={() => void doExport()}>Save as package…</button>
        {preview && <span className="hint">{preview.resources.length} resources{preview.warnings.length ? `, ${preview.warnings.length} warning(s)` : ""}</span>}
        <button onClick={() => void doOpen()}>Open a package…</button>
      </div>
      {incoming && (
        <div style={{ marginTop: 8 }}>
          <b>{incoming.bundle.name}</b> <span className="hint">{incoming.preview.summary}</span>
          <ul style={{ margin: "4px 0", paddingLeft: 18 }}>{incoming.preview.items.map((i) => <li key={`${i.kind}:${i.id}`}>{labelOf(i.kind)}: {i.name} — <i>{i.status}</i>{i.note ? ` (${i.note})` : ""}</li>)}</ul>
          <label>If you already have one <select value={resolution} onChange={(e) => setResolution(e.target.value as typeof resolution)}><option value="keep-both">keep both</option><option value="replace">replace mine</option><option value="skip">keep mine</option></select></label>{" "}
          <button disabled={incoming.preview.tooNew} onClick={doImport}>Import</button> <button onClick={() => setIncoming(null)}>Cancel</button>
        </div>
      )}
      {msg && <p role="status" className="hint">{msg}</p>}
    </div>
  );
}
