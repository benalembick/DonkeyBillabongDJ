/** Track browser (R2.3): search, filters, temporary sort, selection, bulk queue with preview, and the track action sheet.
 *  Used for "All tracks" and for the tracks of one collection; the collection context is the `collection` prop. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AckDetail, LibraryPage, LibraryQuery, RemoteTrack, TrackDetail } from "../protocol";
import { MAX_QUEUE_BATCH, MAX_QUEUE_LENGTH, QUEUE_CONFIRM_OVER } from "../protocol";
import { useCan, useClient, usePrefs, useRemote, useToast, Toast, fmtTime } from "./ui";
import { EmptyState, LoadMore, LoadingState, SearchBox, TrackRow, TrackSheet } from "./LibraryParts";
import { useCollections } from "./collStore";

const deckCol = (i: number) => `var(--deck-${"abcd"[i] ?? "a"})`;

interface Filters {
  bpmMin?: string; bpmMax?: string; key?: string; genre?: string; yearMin?: string; yearMax?: string;
  energyMin?: string; energyMax?: string; ratingMin?: string; tag?: string; family?: string; content?: string; analysis?: string; sort?: string; dir?: string;
}
const NUM_KEYS = ["bpmMin", "bpmMax", "yearMin", "yearMax", "energyMin", "energyMax", "ratingMin"] as const;

export function TrackBrowser({ collection, queueAll, onGoDecks, onGone, toolbar }: {
  /** Namespaced collection id; undefined = the whole library. */
  collection?: string;
  /** Show "Queue all" (playlists, crates, smart crates, saved searches only). */
  queueAll?: boolean;
  onGoDecks: () => void;
  onGone?: () => void;
  toolbar?: React.ReactNode;
}) {
  const c = useClient();
  const s = useRemote();
  const canLoad = useCan("library.load");
  const canQueue = useCan("queue");
  const [q, setQ] = useState("");
  const [f, setF] = useState<Filters>({});
  const [showFilters, setShowFilters] = useState(false);
  const [items, setItems] = useState<RemoteTrack[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState<RemoteTrack | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<{ ids: string[]; tracks: RemoteTrack[]; next: boolean; truncated: boolean } | null>(null);
  const [toast, say] = useToast();
  const [prefs, setPrefs] = usePrefs();
  const { tags } = useCollections(showFilters);
  const seq = useRef(0);
  const known = useRef(new Map<string, RemoteTrack>());
  const rev = s.remote?.meta.collRev ?? 0;
  const loaded = useRef(0);
  loaded.current = items.length;

  const build = useCallback((offset: number, limit = 30): LibraryQuery => {
    const n = (x?: string) => (x === undefined || x === "" ? undefined : Number(x));
    const o: LibraryQuery = { q: q.trim() || undefined, key: f.key || undefined, genre: f.genre || undefined, tag: f.tag || undefined, collection, offset, limit };
    for (const k of NUM_KEYS) (o as Record<string, unknown>)[k] = n(f[k]);
    o.sort = (f.sort as LibraryQuery["sort"]) || undefined; o.dir = (f.dir as LibraryQuery["dir"]) || undefined;
    o.family = (f.family as LibraryQuery["family"]) || undefined; o.content = (f.content as LibraryQuery["content"]) || undefined; o.analysis = (f.analysis as LibraryQuery["analysis"]) || undefined;
    return o;
  }, [q, f, collection]);

  const remember = (list: RemoteTrack[]) => { for (const t of list) known.current.set(t.id, t); if (known.current.size > 2000) known.current = new Map([...known.current].slice(-1000)); };

  /** `keep`: refetch as many rows as are already shown so a background refresh does not collapse the list or move the scroll. */
  const run = useCallback(async (offset: number, append: boolean, keep = false) => {
    const my = ++seq.current;
    setBusy(true); setErr(null);
    try {
      const page: LibraryPage = await c.search(build(offset, keep ? Math.min(50, Math.max(30, loaded.current)) : 30), `tb:${collection ?? "all"}`);
      if (my !== seq.current) return;
      if (page.gone) { setGone(true); setItems([]); setTotal(0); setNext(null); return; }
      setGone(false); remember(page.items);
      setItems((cur) => (append ? [...cur, ...page.items.filter((x) => !cur.some((y) => y.id === x.id))] : page.items));
      setTotal(page.total); setNext(page.nextOffset);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      if (my === seq.current) setErr((e as Error).message);
    } finally { if (my === seq.current) setBusy(false); }
  }, [c, build, collection]);

  // Live search as you type; also refetch (keeping the rows on screen) when the host's collection revision moves.
  const firstRev = useRef(rev);
  useEffect(() => { const t = setTimeout(() => void run(0, false), 220); return () => clearTimeout(t); }, [run]);
  useEffect(() => { if (rev === firstRev.current) return; firstRev.current = rev; const t = setTimeout(() => void run(0, false, true), 900); return () => clearTimeout(t); }, [rev, run]);
  useEffect(() => { if (gone) onGone?.(); }, [gone, onGone]);

  const decks = s.remote?.decks ?? [];
  const a = s.remote?.autodj;
  const queuedIds = useMemo(() => new Set((a?.upcoming ?? []).map((t) => t.id)), [a?.upcoming]);
  const loadedOn = (id: string) => decks.filter((d) => d.track?.id === id).map((d) => d.letter);
  const queueBlock = !canQueue ? "This device cannot manage the queue." : a?.prepared ? "A prepared set owns the queue." : a?.queueLocked ? "The queue is locked." : null;

  const load = async (deck: number, t: RemoteTrack) => {
    const r = await c.load(deck, t.id);
    say(r.ok ? `Loading “${t.title}” onto deck ${"ABCD"[deck]}` : r.reason ?? "Could not load");
    if (r.ok) { setOpen(null); onGoDecks(); }
  };
  const queueOne = async (t: RemoteTrack, nextUp: boolean) => {
    const r = await c.autodj("queue.add", { track: t.id, next: nextUp });
    say(r.ok ? `${nextUp ? "Playing next" : "Added to the queue"}: “${t.title}”` : r.reason ?? "Could not add");
    if (r.ok) setOpen(null);
  };

  const toggle = (t: RemoteTrack) => setPicked((p) => { const n = new Set(p); if (n.has(t.id)) n.delete(t.id); else n.add(t.id); return n; });
  const startPlan = (tracks: RemoteTrack[], nextUp: boolean, truncated = false) => setPlan({ ids: tracks.map((t) => t.id), tracks, next: nextUp, truncated });
  const pickedTracks = () => [...picked].map((id) => known.current.get(id)).filter((t): t is RemoteTrack => !!t);

  /** Every page of the collection, bounded so one tap cannot flood the queue. */
  const collectAll = async () => {
    setBusy(true);
    try {
      const all: RemoteTrack[] = []; let off: number | null = 0; let more = false;
      while (off !== null && all.length < MAX_QUEUE_LENGTH) {
        const pg: LibraryPage = await c.search({ ...build(off, 50), sort: undefined }, "tb:all-queue");
        if (pg.gone) { setGone(true); return; }
        all.push(...pg.items); off = pg.nextOffset;
        if (off !== null && all.length >= MAX_QUEUE_LENGTH) more = true;
      }
      remember(all);
      startPlan(all.slice(0, MAX_QUEUE_LENGTH), false, more);
    } catch (e) { say((e as Error).message); } finally { setBusy(false); }
  };

  const sendPlan = async (p: NonNullable<typeof plan>) => {
    const ids = p.ids.filter((id) => known.current.get(id)?.available !== false);
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += MAX_QUEUE_BATCH) chunks.push(ids.slice(i, i + MAX_QUEUE_BATCH));
    if (p.next) chunks.reverse(); // each "next" batch lands in front, so send the last one first to keep the order
    const sum: AckDetail = { added: 0, rejected: [] }; let failed: string | null = null;
    for (const ch of chunks) {
      const r = await c.autodj("queue.addMany", { tracks: ch, next: p.next, confirm: ids.length > QUEUE_CONFIRM_OVER });
      if (!r.ok && !r.detail) { failed = r.reason ?? "Could not add"; break; }
      sum.added += r.detail?.added ?? 0; sum.rejected.push(...(r.detail?.rejected ?? []));
    }
    setPlan(null); setPicked(new Set()); setSelecting(false);
    if (failed && sum.added === 0) say(failed);
    else say(`Added ${sum.added} track${sum.added === 1 ? "" : "s"}${sum.rejected.length ? `, ${sum.rejected.length} skipped (${sum.rejected[0]?.reason})` : ""}${failed ? `. Stopped: ${failed}` : ""}`);
  };

  const filterCount = Object.entries(f).filter(([k, v]) => v && k !== "sort" && k !== "dir").length;
  const set = (patch: Partial<Filters>) => setF((x) => ({ ...x, ...patch }));

  if (gone) return <EmptyState title="This collection no longer exists" hint="It was deleted or renamed on the DJ computer." />;
  return (
    <div className="library">
      <SearchBox value={q} onChange={setQ} onFilters={() => setShowFilters((x) => !x)} filtersOpen={showFilters} />
      {filterCount > 0 && !showFilters && <div className="muted small">{filterCount} filter{filterCount === 1 ? "" : "s"} on · <button className="ghost small" onClick={() => setF({ sort: f.sort, dir: f.dir })}>Clear</button></div>}
      {showFilters && (
        <div className="filters">
          <label>BPM<span className="pair"><input inputMode="numeric" placeholder="min" value={f.bpmMin ?? ""} onChange={(e) => set({ bpmMin: e.target.value })} /><input inputMode="numeric" placeholder="max" value={f.bpmMax ?? ""} onChange={(e) => set({ bpmMax: e.target.value })} /></span></label>
          <label>Key<input placeholder="e.g. 8A" maxLength={4} value={f.key ?? ""} onChange={(e) => set({ key: e.target.value })} /></label>
          <label>Genre<input value={f.genre ?? ""} onChange={(e) => set({ genre: e.target.value })} /></label>
          <label>Year<span className="pair"><input inputMode="numeric" placeholder="from" value={f.yearMin ?? ""} onChange={(e) => set({ yearMin: e.target.value })} /><input inputMode="numeric" placeholder="to" value={f.yearMax ?? ""} onChange={(e) => set({ yearMax: e.target.value })} /></span></label>
          <label>Energy<span className="pair"><input inputMode="numeric" placeholder="min 1–10" value={f.energyMin ?? ""} onChange={(e) => set({ energyMin: e.target.value })} /><input inputMode="numeric" placeholder="max" value={f.energyMax ?? ""} onChange={(e) => set({ energyMax: e.target.value })} /></span></label>
          <label>Rating ≥<input inputMode="numeric" placeholder="1–5" value={f.ratingMin ?? ""} onChange={(e) => set({ ratingMin: e.target.value })} /></label>
          {tags.length > 0 && <label>Tag<select value={f.tag ?? ""} onChange={(e) => set({ tag: e.target.value })}><option value="">Any</option>{tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
          <label>Family<select value={f.family ?? ""} onChange={(e) => set({ family: e.target.value })}><option value="">Any</option><option value="approved">Approved</option><option value="unsuitable">Unsuitable</option><option value="unreviewed">Unreviewed</option></select></label>
          <label>Content<select value={f.content ?? ""} onChange={(e) => set({ content: e.target.value })}><option value="">Any</option><option value="clean">Clean</option><option value="explicit">Explicit</option><option value="unverified">Unverified</option></select></label>
          <label>Analysis<select value={f.analysis ?? ""} onChange={(e) => set({ analysis: e.target.value })}><option value="">Any</option><option value="analysed">Analysed</option><option value="unanalysed">Not analysed</option></select></label>
          <label>Recently played<select disabled value="" aria-describedby="rp-note"><option value="">Not recorded yet</option></select></label>
          <label>Sort (this view only)<select value={f.sort ?? ""} onChange={(e) => set({ sort: e.target.value })}><option value="">{collection ? "Stored order" : "Library order"}</option><option value="title">Title</option><option value="artist">Artist</option><option value="bpm">BPM</option><option value="added">Recently added</option><option value="year">Year</option></select></label>
          <button className="ghost" onClick={() => setF({})}>Reset</button>
          <small id="rp-note" className="muted" style={{ gridColumn: "1 / -1" }}>Play history is not recorded on the DJ computer yet, so “recently played” cannot be filtered.</small>
        </div>
      )}
      <div className="count muted small" aria-live="polite">{err ?? (total === null ? "Searching…" : `${total.toLocaleString()} track${total === 1 ? "" : "s"}${f.sort && collection ? " · sorted here only" : ""}`)}{busy && " …"}</div>
      <div className="listtools">
        {toolbar}
        <button className="ghost small" onClick={() => setPrefs({ library: prefs.library === "list" ? "compact" : "list" })} aria-pressed={prefs.library === "compact"}>{prefs.library === "compact" ? "Show artwork" : "Compact list"}</button>
        <button className="ghost small" onClick={() => setPrefs({ trackInfo: prefs.trackInfo === "basic" ? "detail" : "basic" })} aria-pressed={prefs.trackInfo === "detail"}>{prefs.trackInfo === "detail" ? "Basic info" : "More info"}</button>
        {queueBlock === null && <button className={`ghost small ${selecting ? "on" : ""}`} onClick={() => { setSelecting((x) => !x); setPicked(new Set()); }} aria-pressed={selecting}>{selecting ? "Done selecting" : "Select"}</button>}
        {queueAll && queueBlock === null && total !== null && total > 0 && <button className="ghost small" disabled={busy} onClick={() => void collectAll()}>Queue all{total > MAX_QUEUE_LENGTH ? ` (first ${MAX_QUEUE_LENGTH})` : ` (${total})`}</button>}
      </div>
      {total === 0 && !busy && !err && <EmptyState title={collection ? "Nothing here" : "No tracks match"} hint={filterCount || q ? "Try fewer filters or a shorter search." : collection ? "This collection has no tracks." : undefined} />}
      {total === null && busy && <LoadingState text="Searching…" />}
      <ul className="tracks">
        {items.map((t) => (
          <li key={t.id}>
            <TrackRow t={t} compact={prefs.library === "compact"} onOpen={() => (selecting ? toggle(t) : setOpen(t))}
              opts={{ selecting, selected: picked.has(t.id), detail: prefs.trackInfo === "detail", loadedOn: loadedOn(t.id), queued: queuedIds.has(t.id) }} />
          </li>
        ))}
      </ul>
      <LoadMore more={next !== null} busy={busy} onMore={() => { if (next !== null) void run(next, true); }} />
      {selecting && picked.size > 0 && (
        <div className="bulkbar" role="toolbar" aria-label="Selected tracks">
          <b>{picked.size} selected</b>
          <button className="primary" onClick={() => startPlan(pickedTracks(), false)}>Add to queue</button>
          <button onClick={() => startPlan(pickedTracks(), true)}>Play next</button>
          <button className="ghost" onClick={() => setPicked(new Set())}>Clear</button>
        </div>
      )}
      {open && <TrackActions t={open} onClose={() => setOpen(null)} decks={decks} canLoad={canLoad} queueBlock={queueBlock} loadedOn={loadedOn(open.id)} queued={queuedIds.has(open.id)} onLoad={(d) => void load(d, open)} onQueue={(n) => void queueOne(open, n)} />}
      {plan && <QueuePreview plan={plan} queued={queuedIds} queueLen={(a?.upcomingTotal ?? 0)} onCancel={() => setPlan(null)} onGo={() => void sendPlan(plan)} />}
      <Toast text={toast} />
    </div>
  );
}

/** Every supported action for a track, each with the reason when it is not available. */
function TrackActions({ t, onClose, decks, canLoad, queueBlock, loadedOn, queued, onLoad, onQueue }: {
  t: RemoteTrack; onClose: () => void; decks: { index: number; letter: string; playing: boolean; track: RemoteTrack | null }[];
  canLoad: boolean; queueBlock: string | null; loadedOn: string[]; queued: boolean; onLoad: (d: number) => void; onQueue: (next: boolean) => void;
}) {
  const c = useClient();
  const canBrowse = useCan("collections.browse");
  const [d, setD] = useState<TrackDetail | null | undefined>(undefined);
  useEffect(() => { let live = true; if (!canBrowse) { setD(null); return; } c.trackDetail(t.id).then((x) => { if (live) setD(x); }).catch(() => { if (live) setD(null); }); return () => { live = false; }; }, [c, t.id, canBrowse]);
  const why = (blocked: boolean) => (!t.available ? t.unavailableReason ?? "Track unavailable" : blocked ? "A deck is playing" : !canLoad ? "Not allowed on this device" : undefined);
  return (
    <TrackSheet t={t} onClose={onClose}>
      {(loadedOn.length > 0 || queued) && <div className="muted small">{loadedOn.length > 0 && `Loaded on deck ${loadedOn.join(", ")}`}{loadedOn.length > 0 && queued && " · "}{queued && "Already in the Auto DJ queue"}</div>}
      <div className="loadrow">
        {decks.map((dk) => {
          const reason = why(dk.playing);
          return (
            <button key={dk.index} className="loadbtn" style={{ "--deck": deckCol(dk.index) } as React.CSSProperties} disabled={!!reason} onClick={() => onLoad(dk.index)} title={reason}>
              Load to {dk.letter}{dk.playing ? <small>playing</small> : dk.track ? <small>replaces {dk.track.title.slice(0, 14)}</small> : <small>empty</small>}
            </button>
          );
        })}
      </div>
      <div className="loadrow">
        <button className="primary" disabled={!!queueBlock || !t.available || queued} onClick={() => onQueue(false)}>Add to queue</button>
        <button disabled={!!queueBlock || !t.available || queued} onClick={() => onQueue(true)}>Play next</button>
      </div>
      {queueBlock && <small className="muted">{queueBlock}</small>}
      {d === undefined && canBrowse && <LoadingState text="Loading details…" />}
      {d && (
        <div className="detail">
          <div className="stats">
            <div><small>RATING</small><b>{d.track.rating ? "★".repeat(Math.min(5, d.track.rating)) : "—"}</b></div>
            <div><small>DJ DANCE</small><b>{d.track.dance ?? "not rated"}</b></div>
            <div><small>AUDIO DANCE</small><b>{d.audioDance != null ? Math.round(d.audioDance * 100) / 100 : "—"}</b></div>
            <div><small>ENERGY</small><b>{d.track.energy ?? "unknown"}{d.track.energyOrigin && d.track.energyOrigin !== "none" ? ` (${d.track.energyOrigin})` : ""}</b></div>
          </div>
          <div className="muted small">{[d.track.explicit && `content: ${d.track.explicit}`, d.track.family && `family: ${d.track.family}`, d.track.analysed === false && "not analysed yet", ...d.moods, ...d.subgenres].filter(Boolean).join(" · ")}</div>
          {(d.track.tags?.length ?? 0) > 0 && <div className="badges">{d.track.tags!.map((x) => <i key={x} className="badge">{x}</i>)}</div>}
          {d.memberOf.length > 0 && <div className="small"><b>In:</b> {d.memberOf.map((m) => m.name).join(", ")}</div>}
          {d.notes.map((n) => <div key={n} className="muted small">{n}</div>)}
        </div>
      )}
      <button className="ghost" onClick={onClose}>Close</button>
    </TrackSheet>
  );
}

/** Preview before anything is queued: count, duration, and what will be skipped or refused. */
function QueuePreview({ plan, queued, queueLen, onCancel, onGo }: { plan: { ids: string[]; tracks: RemoteTrack[]; next: boolean; truncated: boolean }; queued: Set<string>; queueLen: number; onCancel: () => void; onGo: () => void }) {
  const [sending, setSending] = useState(false);
  const missing = plan.tracks.filter((t) => !t.available).length;
  const dup = plan.tracks.filter((t) => queued.has(t.id)).length;
  const ok = plan.tracks.length - missing - dup;
  const secs = plan.tracks.filter((t) => t.available && !queued.has(t.id)).reduce((n, t) => n + (t.duration || 0), 0);
  const over = queueLen + ok > MAX_QUEUE_LENGTH;
  return (
    <div className="sheet-back" onClick={onCancel}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Add to the Auto DJ queue" onClick={(e) => e.stopPropagation()}>
        <h3>{plan.next ? "Play these next?" : "Add to the queue?"}</h3>
        <div className="stats"><div><small>TRACKS</small><b>{ok}</b></div><div><small>TIME</small><b>{fmtTime(secs)}</b></div><div><small>QUEUE NOW</small><b>{queueLen}</b></div></div>
        {plan.truncated && <p className="muted small">Only the first {MAX_QUEUE_LENGTH} tracks are included.</p>}
        {dup > 0 && <p className="muted small">{dup} already in the queue — will be skipped.</p>}
        {missing > 0 && <p className="error">{missing} unavailable — will be skipped.</p>}
        {over && <p className="error">The queue holds at most {MAX_QUEUE_LENGTH} tracks; some will be refused.</p>}
        {ok > QUEUE_CONFIRM_OVER && <p className="muted small">This adds more than {QUEUE_CONFIRM_OVER} tracks. Nothing already queued is replaced.</p>}
        <button className="primary" disabled={ok === 0 || sending} onClick={() => { setSending(true); onGo(); }}>{sending ? "Adding…" : plan.next ? `Play ${ok} next` : `Add ${ok} to queue`}</button>
        <button className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
