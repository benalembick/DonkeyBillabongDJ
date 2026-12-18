/** Collections (R2.3): browse playlists, crates, smart crates, saved searches, blends, folders and prepared sets.
 *  Read-only by design: nothing here creates, edits, deletes or starts a collection. */
import { useEffect, useMemo, useState } from "react";
import type { CollectionDetail, RemoteCollection, RemoteCollectionKind } from "../protocol";
import { useClient, usePrefs, useRemote } from "./ui";
import { useCollections } from "./collStore";
import { EmptyState, LoadingState } from "./LibraryParts";
import { TrackBrowser } from "./TrackBrowser";

const ICON: Record<RemoteCollectionKind, string> = { playlist: "☰", folder: "📁", crate: "▤", smart: "✦", search: "⌕", blend: "⇄", journey: "↝", set: "▶", event: "◷", stage: "◔" };
const LABEL: Record<RemoteCollectionKind, string> = { playlist: "Playlist", folder: "Folder", crate: "Crate", smart: "Smart crate", search: "Saved search", blend: "Blend", journey: "Journey", set: "Prepared set", event: "Event", stage: "Event stage" };
type Chip = "all" | "favourites" | "playlist" | "crate" | "smart" | "search" | "blend" | "folder" | "prepared";
const CHIPS: [Chip, string][] = [["all", "All"], ["favourites", "Favourites"], ["playlist", "Playlists"], ["crate", "Crates"], ["smart", "Smart crates"], ["search", "Saved searches"], ["blend", "Blends"], ["folder", "Folders"], ["prepared", "Prepared sets"]];
const matchChip = (c: RemoteCollection, k: Chip) => k === "all" || (k === "favourites" ? c.favorite || c.pinned : k === "prepared" ? c.kind === "set" || c.kind === "event" || c.kind === "stage" : k === "blend" ? c.kind === "blend" || c.kind === "journey" : c.kind === k);
const count = (c: RemoteCollection) => (c.count === null ? (c.dynamic ? "rules" : "") : `${c.count.toLocaleString()} track${c.count === 1 ? "" : "s"}`);

function Row({ c, depth = 0, onOpen, open, onToggle }: { c: RemoteCollection; depth?: number; onOpen: () => void; open?: boolean; onToggle?: () => void }) {
  return (
    <div className="crow" style={{ paddingLeft: depth * 16 }}>
      {onToggle ? <button className="ghost chev" aria-expanded={!!open} aria-label={`${open ? "Collapse" : "Expand"} ${c.name}`} onClick={onToggle}>{open ? "▾" : "▸"}</button> : <span className="chev" />}
      <button className="cbtn" onClick={onOpen} aria-label={`${LABEL[c.kind]} ${c.name}`}>
        <span className="cicon" style={c.color ? { color: c.color } : undefined} aria-hidden>{ICON[c.kind]}</span>
        <span className="ti"><b>{c.name}</b><small>{LABEL[c.kind]}{c.dynamic ? " · dynamic" : ""}{c.readOnly && c.kind !== "folder" && c.kind !== "playlist" && c.kind !== "crate" ? " · view only" : ""}{count(c) ? ` · ${count(c)}` : ""}</small></span>
        {(c.pinned || c.favorite) && <span aria-label="Favourite" className="muted">★</span>}
        {c.warn && <span className="badge warnb" title={c.warn}>!</span>}
      </button>
    </div>
  );
}

export function CollectionsHome({ onOpen }: { onOpen: (id: string) => void }) {
  const { items, byId, loading, error, notes, reload } = useCollections(true);
  const [prefs] = usePrefs();
  const [q, setQ] = useState("");
  const [chip, setChip] = useState<Chip>("all");
  const [openF, setOpenF] = useState<Set<string>>(new Set());
  const kids = useMemo(() => { const m = new Map<string | null, RemoteCollection[]>(); for (const c of items) { const k = c.parent && byId.has(c.parent) ? c.parent : null; (m.get(k) ?? m.set(k, []).get(k)!).push(c); } return m; }, [items, byId]);
  const text = q.trim().toLowerCase();
  const flat = text !== "" || chip !== "all";
  const shown = flat ? items.filter((c) => matchChip(c, chip) && (!text || c.name.toLowerCase().includes(text) || c.description.toLowerCase().includes(text))) : [];
  const pinned = items.filter((c) => c.pinned);
  const recent = prefs.recent.map((id) => byId.get(id)).filter((c): c is RemoteCollection => !!c).slice(0, 6);
  const tree = (parent: string | null, depth: number): React.ReactNode => (kids.get(parent) ?? []).map((c) => {
    const sub = kids.get(c.id) ?? [];
    const isOpen = openF.has(c.id);
    return (
      <div key={c.id}>
        <Row c={c} depth={depth} onOpen={() => onOpen(c.id)} open={isOpen} onToggle={sub.length ? () => setOpenF((s) => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; }) : undefined} />
        {isOpen && tree(c.id, depth + 1)}
      </div>
    );
  });
  if (error && items.length === 0) return <EmptyState title="Collections unavailable" hint={error} />;
  if (loading && items.length === 0) return <LoadingState text="Loading collections…" />;
  return (
    <div className="collections">
      <div className="searchbar"><input type="search" enterKeyHint="search" placeholder="Search collection names" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search collections" /><button className="ghost" onClick={() => void reload()} aria-label="Refresh collections">↻</button></div>
      <div className="chips" role="group" aria-label="Collection type">{CHIPS.map(([k, l]) => <button key={k} className={`chip ${chip === k ? "on" : ""}`} aria-pressed={chip === k} onClick={() => setChip(k)}>{l}</button>)}</div>
      {!flat && (pinned.length > 0 || recent.length > 0) && (
        <div className="cards" role="group" aria-label="Pinned and recent">{[...pinned, ...recent.filter((r) => !r.pinned)].slice(0, 12).map((c) => <button key={c.id} className="ccard" onClick={() => onOpen(c.id)}><b>{ICON[c.kind]} {c.name}</b><small>{c.pinned ? "Pinned" : "Recent"}{count(c) ? ` · ${count(c)}` : ""}</small></button>)}</div>
      )}
      {items.length === 0 && <EmptyState title="No collections yet" hint="Playlists, crates and smart crates made on the DJ computer appear here." />}
      {flat ? (shown.length === 0 ? <EmptyState title="Nothing matches" hint="Try another type or a shorter name." /> : <div className="clist">{shown.map((c) => <Row key={c.id} c={c} onOpen={() => onOpen(c.id)} />)}</div>) : <div className="clist">{tree(null, 0)}</div>}
      {notes.map((n) => <p key={n} className="muted small">{n}</p>)}
    </div>
  );
}

export function CollectionView({ id, onOpen, onBack, onGoDecks }: { id: string; onOpen: (id: string) => void; onBack: () => void; onGoDecks: () => void }) {
  const c = useClient();
  const rev = useRemote().remote?.meta.collRev ?? 0;
  const [d, setD] = useState<CollectionDetail | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [prefs, setPrefs] = usePrefs();
  useEffect(() => { setD(undefined); setErr(null); }, [id]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { c.collection(id).then((x) => { if (live) { setD(x); setErr(null); } }).catch((e: Error) => { if (live) setErr(e.message); }); }, d === undefined ? 0 : 500);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c, id, rev]);
  useEffect(() => { if (d && prefs.recent[0] !== id) setPrefs({ recent: [id, ...prefs.recent.filter((x) => x !== id)].slice(0, 8) }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [d?.collection.id]);
  if (err && d === undefined) return <EmptyState title="Could not open this collection" hint={err} />;
  if (d === undefined) return <LoadingState text="Opening…" />;
  if (d === null) return <div><EmptyState title="This collection no longer exists" hint="It was deleted or moved on the DJ computer." /><button className="ghost" onClick={onBack}>Back to collections</button></div>;
  const col = d.collection, x = d.extra;
  const listed = col.kind !== "folder" && col.kind !== "journey" && col.kind !== "event";
  const startable = col.kind === "playlist" || col.kind === "crate" || col.kind === "smart" || col.kind === "search";
  return (
    <div className="collview">
      <nav className="crumbs" aria-label="Where you are">
        <button className="ghost small crumb" onClick={onBack}>Collections</button>
        {d.path.map((p) => <span key={p.id}><span aria-hidden className="muted"> › </span><button className="ghost small crumb" onClick={() => onOpen(p.id)}>{p.name}</button></span>)}
      </nav>
      <header className="chead">
        <span className="cicon big" style={col.color ? { color: col.color } : undefined} aria-hidden>{ICON[col.kind]}</span>
        <div><h3>{col.name}</h3><div className="muted small">{LABEL[col.kind]}{col.dynamic ? " · rules decide the tracks each time you open it" : ""}{d.total !== null ? ` · ${d.total.toLocaleString()} track${d.total === 1 ? "" : "s"}` : ""}</div></div>
      </header>
      {col.description && <p className="small">{col.description}</p>}
      {col.warn && <p className="error">{col.warn}</p>}
      {x && <p className="muted small">{x.limitation}</p>}
      {d.notes.map((n) => <p key={n} className="muted small">{n}</p>)}
      {x?.kind === "blend" && (
        <div className="small"><b>Energy {x.energy[0]}–{x.energy[1]}</b>{x.bpm[0] != null ? ` · BPM ${Math.round(x.bpm[0])}–${Math.round(x.bpm[1] ?? x.bpm[0])}` : ""} · {x.ordering}{x.locked ? " · locked" : ""}{x.warnings.map((w) => <div key={w} className="error">{w}</div>)}
          {x.members.some((m) => m.anchor || m.note || m.misses.length) && <ul className="plain">{x.members.filter((m) => m.anchor || m.note || m.misses.length).map((m) => <li key={m.id}>{m.anchor && <i className="badge">anchor</i>} {m.note} {m.misses.map((z) => <i key={z} className="badge warnb">{z}</i>)}</li>)}</ul>}
        </div>
      )}
      {x?.kind === "set" && <div className="small">{x.slots} slots · {Math.round(x.minutes)} min · {x.mode}{x.prepared ? ` · ${x.prepared} prepared transitions` : ""}{x.warnings.map((w) => <div key={w} className="error">{w}</div>)}</div>}
      {x?.kind === "stage" && <div className="small">{Math.round(x.minutes)} min · energy {x.energy.join("→")} · selected {x.selected} · locked {x.locked} · excluded {x.excluded}{x.warnings.map((w) => <div key={w} className="error">{w}</div>)}</div>}
      {x?.kind === "event" && (
        <div className="small">{x.status}{x.readiness ? ` · ${x.readiness}` : ""}{x.warnings.map((w) => <div key={w} className="error">{w}</div>)}
          <div className="clist">{x.stages.map((s) => <button key={s.id} className="cbtn" onClick={() => onOpen(s.id)}><span className="cicon" aria-hidden>{ICON.stage}</span><span className="ti"><b>{s.name}</b><small>{s.stageKind} · {Math.round(s.minutes)} min{s.candidates != null ? ` · ${s.candidates} candidates` : ""}</small></span></button>)}</div></div>
      )}
      {x?.kind === "journey" && <div className="clist">{x.groups.map((g) => <button key={g.id} className="cbtn" onClick={() => onOpen(`bg:${g.id}`)}><span className="cicon" aria-hidden>{ICON.blend}</span><span className="ti"><b>{g.name}</b><small>Blend{g.count != null ? ` · ${g.count} tracks` : ""}</small></span></button>)}</div>}
      {d.children && d.children.length > 0 && <div className="clist">{d.children.map((k) => <Row key={k.id} c={k} onOpen={() => onOpen(k.id)} />)}</div>}
      {col.kind === "folder" && (d.children?.length ?? 0) === 0 && <EmptyState title="This folder is empty" />}
      {listed && <TrackBrowser key={col.id} collection={col.id} queueAll={startable} onGoDecks={onGoDecks} onGone={onBack} />}
    </div>
  );
}
