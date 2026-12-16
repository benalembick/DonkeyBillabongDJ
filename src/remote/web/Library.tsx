import { useCallback, useEffect, useRef, useState } from "react";
import type { CollectionSummary, LibraryPage, LibraryQuery, RemoteTrack } from "../protocol";
import { Art, fmtTime, useCan, useClient, useRemote, useToast, Toast } from "./ui";

const deckCol = (i: number) => `var(--deck-${"abcd"[i] ?? "a"})`;

export function Library({ onGoDecks }: { onGoDecks: () => void }) {
  const c = useClient();
  const s = useRemote();
  const canBrowse = useCan("library.browse");
  const canLoad = useCan("library.load");
  const canQueue = useCan("queue");
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<{ bpmMin?: string; bpmMax?: string; key?: string; genre?: string; yearMin?: string; yearMax?: string; energyMin?: string; collection?: string; sort?: string }>({});
  const [showFilters, setShowFilters] = useState(false);
  const [items, setItems] = useState<RemoteTrack[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<RemoteTrack | null>(null);
  const [cols, setCols] = useState<CollectionSummary[]>([]);
  const [toast, say] = useToast();
  const seq = useRef(0);

  const build = useCallback((offset: number): LibraryQuery => {
    const n = (x?: string) => (x === undefined || x === "" ? undefined : Number(x));
    return { q: q.trim() || undefined, bpmMin: n(filters.bpmMin), bpmMax: n(filters.bpmMax), key: filters.key || undefined, genre: filters.genre || undefined, yearMin: n(filters.yearMin), yearMax: n(filters.yearMax), energyMin: n(filters.energyMin), collection: filters.collection || undefined, sort: (filters.sort as LibraryQuery["sort"]) || undefined, offset, limit: 30 };
  }, [q, filters]);

  const run = useCallback(async (offset: number, append: boolean) => {
    if (!canBrowse) return;
    const my = ++seq.current;
    setBusy(true); setErr(null);
    try {
      const page: LibraryPage = await c.search(build(offset));
      if (my !== seq.current) return;
      setItems((cur) => (append ? [...cur, ...page.items] : page.items));
      setTotal(page.total); setNext(page.nextOffset);
    } catch (e) {
      if ((e as Error).name === "AbortError") return; // superseded by a newer search
      if (my === seq.current) setErr((e as Error).message);
    } finally { if (my === seq.current) setBusy(false); }
  }, [c, build, canBrowse]);

  // Debounced live search as you type.
  useEffect(() => { const t = setTimeout(() => void run(0, false), 220); return () => clearTimeout(t); }, [run]);
  useEffect(() => { if (canBrowse) void c.collections().then(setCols).catch(() => undefined); }, [c, canBrowse]);

  const decks = s.remote?.decks ?? [];
  const load = async (deck: number, t: RemoteTrack) => {
    const r = await c.load(deck, t.id);
    say(r.ok ? `Loading “${t.title}” onto deck ${"ABCD"[deck]}` : r.reason ?? "Could not load");
    if (r.ok) { setOpen(null); onGoDecks(); }
  };
  const queue = async (t: RemoteTrack) => { const r = await c.autodj("queue.add", { track: t.id }); say(r.ok ? `Added “${t.title}” to the Auto DJ queue` : r.reason ?? "Could not add"); if (r.ok) setOpen(null); };

  if (!canBrowse) return <div className="empty-state">This device is not allowed to browse the library.</div>;
  return (
    <div className="library">
      <div className="searchbar">
        <input type="search" inputMode="search" enterKeyHint="search" placeholder="Search title, artist, album, genre" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the library" />
        <button className={`ghost ${showFilters ? "on" : ""}`} onClick={() => setShowFilters((x) => !x)} aria-expanded={showFilters}>Filters</button>
      </div>
      {showFilters && (
        <div className="filters">
          <label>BPM<span className="pair"><input inputMode="numeric" placeholder="min" value={filters.bpmMin ?? ""} onChange={(e) => setFilters({ ...filters, bpmMin: e.target.value })} /><input inputMode="numeric" placeholder="max" value={filters.bpmMax ?? ""} onChange={(e) => setFilters({ ...filters, bpmMax: e.target.value })} /></span></label>
          <label>Key<input placeholder="e.g. 8A" maxLength={4} value={filters.key ?? ""} onChange={(e) => setFilters({ ...filters, key: e.target.value })} /></label>
          <label>Genre<input value={filters.genre ?? ""} onChange={(e) => setFilters({ ...filters, genre: e.target.value })} /></label>
          <label>Year<span className="pair"><input inputMode="numeric" placeholder="from" value={filters.yearMin ?? ""} onChange={(e) => setFilters({ ...filters, yearMin: e.target.value })} /><input inputMode="numeric" placeholder="to" value={filters.yearMax ?? ""} onChange={(e) => setFilters({ ...filters, yearMax: e.target.value })} /></span></label>
          <label>Energy ≥<input inputMode="numeric" placeholder="1–10" value={filters.energyMin ?? ""} onChange={(e) => setFilters({ ...filters, energyMin: e.target.value })} /></label>
          <label>Playlist<select value={filters.collection ?? ""} onChange={(e) => setFilters({ ...filters, collection: e.target.value })}><option value="">All tracks</option>{cols.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.count})</option>)}</select></label>
          <label>Sort<select value={filters.sort ?? ""} onChange={(e) => setFilters({ ...filters, sort: e.target.value })}><option value="">Library order</option><option value="title">Title</option><option value="artist">Artist</option><option value="bpm">BPM</option><option value="added">Recently added</option><option value="year">Year</option></select></label>
          <button className="ghost" onClick={() => setFilters({})}>Reset</button>
        </div>
      )}
      <div className="count muted small" aria-live="polite">{err ?? (total === null ? "Searching…" : `${total.toLocaleString()} track${total === 1 ? "" : "s"}`)}{busy && " …"}</div>
      <ul className="tracks">
        {items.map((t) => (
          <li key={t.id}>
            <button className={`track ${t.available ? "" : "gone"}`} onClick={() => setOpen(t)} aria-label={`${t.title} by ${t.artist}`}>
              <Art id={t.art} size={44} />
              <span className="ti"><b>{t.title}</b><small>{t.artist || "Unknown artist"}{t.album ? ` · ${t.album}` : ""}</small></span>
              <span className="nums"><b>{t.bpm ? Math.round(t.bpm) : "—"}</b><small>{t.camelot ?? t.key ?? ""}</small></span>
              <span className="dur muted small">{t.duration ? fmtTime(t.duration) : ""}</span>
            </button>
          </li>
        ))}
      </ul>
      {next !== null && <button className="ghost more" disabled={busy} onClick={() => void run(next, true)}>Load more</button>}
      {open && (
        <div className="sheet-back" onClick={() => setOpen(null)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label={open.title} onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head"><Art id={open.art} size={64} /><div><h3>{open.title}</h3><div>{open.artist}</div><small className="muted">{[open.album, open.year, open.genre].filter(Boolean).join(" · ")}</small></div></div>
            <div className="stats"><div><small>BPM</small><b>{open.bpm ? open.bpm.toFixed(1) : "—"}</b></div><div><small>KEY</small><b>{open.camelot ?? open.key ?? "—"}</b></div><div><small>TIME</small><b>{open.duration ? fmtTime(open.duration) : "—"}</b></div><div><small>ENERGY</small><b>{open.energy ?? "—"}</b></div></div>
            {!open.available && <p className="error">{open.unavailableReason ?? "This track is not available."}</p>}
            <div className="loadrow">
              {decks.map((d) => {
                const blocked = d.playing;
                return (
                  <button key={d.index} className="loadbtn" style={{ "--deck": deckCol(d.index) } as React.CSSProperties} disabled={!canLoad || !open.available || blocked} onClick={() => void load(d.index, open)} title={blocked ? "That deck is playing" : undefined}>
                    Load to {d.letter}{blocked ? <small>playing</small> : d.track ? <small>replaces {d.track.title.slice(0, 14)}</small> : <small>empty</small>}
                  </button>
                );
              })}
            </div>
            <button className="primary" disabled={!canQueue || !open.available} onClick={() => void queue(open)}>Add to Auto DJ queue</button>
            <button className="ghost" onClick={() => setOpen(null)}>Close</button>
          </div>
        </div>
      )}
      <Toast text={toast} />
    </div>
  );
}
