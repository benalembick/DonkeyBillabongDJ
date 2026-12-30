/**
 * Desktop Remote: show-design documents (Show Studio shows/patterns/chains, lighting libraries and music-sync settings, Laser
 * Studio effects, shows, saved virtual previews). These are design data. Nothing here arms or starts output, and laser
 * profiles, verification records, the patch, universes and safety settings are not offered at all.
 */
import { useEffect, useState } from "react";
import { useApp } from "../context";
import type { RemoteLive } from "../../distributed/live/client";
import type { DocMeta } from "../../distributed/shows/ops";

const useLive = (): RemoteLive => (useApp() as unknown as { remote: { live: RemoteLive } }).remote.live;
const GROUPS: { id: string; label: string; match: (k: string) => boolean }[] = [
  { id: "light", label: "Lighting (Show Studio and libraries)", match: (k) => k.startsWith("lighting:") },
  { id: "le", label: "Laser effects", match: (k) => k.startsWith("laser:lasereffect:") },
  { id: "ls", label: "Laser shows", match: (k) => k.startsWith("laser:lasershow:") },
  { id: "lp", label: "Laser virtual previews", match: (k) => k.startsWith("laser:laserpreview:") },
  { id: "lc", label: "Laser pattern catalogue", match: (k) => k.startsWith("laser:laserpattern:") },
];

export function RemoteShowsPanel({ canEdit }: { canEdit: boolean }) {
  const live = useLive(); const shows = live.shows;
  const [items, setItems] = useState<DocMeta[]>(shows.items());
  const [open, setOpen] = useState<{ key: string; rev: string; text: string; original: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => shows.on("change", () => setItems(shows.items())), [shows]);
  useEffect(() => { void shows.refresh(); const t = setInterval(() => { if (!document.hidden) void shows.refresh(); }, 6000); return () => clearInterval(t); }, [shows]);
  const stale = open ? items.find((i) => i.key === open.key)?.rev !== open.rev : false;
  const load = async (key: string) => { setBusy(true); setMsg(null); try { const d = await shows.fetch(key); let text = d.text; try { text = JSON.stringify(JSON.parse(d.text), null, 2); } catch { /* show as received */ } setOpen({ key, rev: d.rev, text, original: text }); } catch (e) { setMsg(e instanceof Error ? e.message : "Could not fetch that document"); } finally { setBusy(false); } };
  const save = async () => {
    if (!open) return; setBusy(true);
    const r = await shows.save(open.key, open.rev, open.text);
    setBusy(false);
    if (r.ok) { setMsg("Saved on the master."); await load(open.key); }
    else if (r.reason === "stale") setMsg("The master's copy changed while you were editing, so nothing was saved. Your edit is still here; copy it, then reload the master's version.");
    else setMsg(r.message);
  };
  return (
    <div className="ra">
      <p className="ra-note"><b>Design documents only.</b> Saving a show or library here never arms, starts or transmits anything; output stays on the master. The patch, universes, safety settings and laser profiles are not available remotely.</p>
      {msg && <p className="remote-warn">{msg}</p>}
      {!open && GROUPS.map((g) => { const rows = items.filter((i) => g.match(i.key)); return (
        <section key={g.id}><h4>{g.label} ({rows.length})</h4>
          {rows.length === 0 ? <p className="hint">None on the master.</p> : (
            <ul className="ms-list">{rows.map((i) => (<li key={i.key}><button disabled={busy} onClick={() => void load(i.key)}>{i.title || i.key}</button> <span className="hint">{Math.ceil(i.bytes / 1024)} KB{i.updatedAt ? ` · ${new Date(i.updatedAt).toLocaleString()}` : ""}</span></li>))}</ul>
          )}</section>); })}
      {open && (
        <div>
          <p><b>{open.key}</b> <span className="hint">revision {open.rev}{stale ? " · the master has a newer version" : ""}</span></p>
          <textarea aria-label="Document JSON" spellCheck={false} value={open.text} readOnly={!canEdit} onChange={(e) => setOpen({ ...open, text: e.target.value })} style={{ width: "100%", minHeight: 260, fontFamily: "monospace", fontSize: 12 }} />
          <p>
            {canEdit && <button disabled={busy || open.text === open.original} onClick={() => void save()}>Save to master</button>}{" "}
            <button disabled={busy} onClick={() => void load(open.key)}>Reload master's version</button>{" "}
            <button onClick={() => { setOpen(null); setMsg(null); }}>Close</button>
            {!canEdit && <span className="hint"> View only — this role cannot change the master's documents.</span>}
          </p>
        </div>
      )}
    </div>
  );
}
