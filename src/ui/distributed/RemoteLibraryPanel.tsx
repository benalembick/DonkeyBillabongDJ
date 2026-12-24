/**
 * Desktop Remote: the master's library, crates, playlists, ratings/tags and the import (upload) queue. Every row is an
 * opaque-id summary the master chose to send; every edit is a revisioned command the master validates and applies
 * through its own stores. Nothing here reads a file path, and nothing is copied from the master except the page on screen.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context";
import { deckLetter } from "../../core/actions";
import type { RemoteLive } from "../../distributed/live/client";
import type { LibSummary, TrackView, UploadView } from "../../distributed/library/client";
import type { ImportConfig } from "../../distributed/library/ops";
import type { CollectionsPaged } from "../../distributed/library/ops";
import type { LibraryQuery, RemoteTrack } from "../../remote/protocol";

const useLive = (): RemoteLive => (useApp() as unknown as { remote: { live: RemoteLive } }).remote.live;
const mb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
type Cols = Awaited<ReturnType<RemoteLive["library"]["collections"]>>;
type ColItem = CollectionsPaged["items"][number];

function Stars({ value, disabled, onPick }: { value: number; disabled?: boolean; onPick(n: number): void }) {
  return <span className="rl-stars" role="group" aria-label="Rating">{[1, 2, 3, 4, 5].map((n) => <button key={n} className={n <= value ? "on" : ""} disabled={disabled} aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => onPick(n === value ? 0 : n)}>★</button>)}</span>;
}

function useRev(live: RemoteLive): number {
  const [rev, setRev] = useState(0);
  useEffect(() => live.library.on("rev", (r) => setRev((n) => n + 1 + (r ? 0 : 0))), [live]);
  return rev;
}

// ── detail ────────────────────────────────────────────────────────────────────

function TrackDetailView({ id, onClose, onChanged }: { id: string; onClose(): void; onChanged(): void }) {
  const live = useLive(); const lib = live.library;
  const [v, setV] = useState<TrackView | null>(null);
  const [tags, setTags] = useState<{ id: string; name: string; category: string }[]>([]);
  const [f, setF] = useState({ title: "", artist: "", album: "", genre: "", year: "" });
  const load = useCallback(() => { void lib.track(id).then((t) => { setV(t); if (t.fields) setF({ title: t.fields.title, artist: t.fields.artist, album: t.fields.album, genre: t.fields.genre, year: t.fields.year ? String(t.fields.year) : "" }); }).catch((e) => live.link.explain(e, "Track details")); }, [id, lib, live]);
  useEffect(load, [load]);
  useEffect(() => { void lib.tags().then(setTags).catch(() => undefined); }, [lib]);
  if (!v || !v.detail || !v.fields) return <aside className="rl-detail"><button className="tiny" onClick={onClose}>Close</button><p className="hint">{v ? "That track is no longer in the master's library." : "Loading…"}</p></aside>;
  const { detail, fields } = v;
  const dirty = f.title !== fields.title || f.artist !== fields.artist || f.album !== fields.album || f.genre !== fields.genre || f.year !== (fields.year ? String(fields.year) : "");
  const save = async () => {
    const patch: Record<string, string | number> = {};
    for (const k of ["title", "artist", "album", "genre"] as const) if (f[k] !== fields[k]) patch[k] = f[k];
    if (f.year !== (fields.year ? String(fields.year) : "") && /^\d{4}$/.test(f.year)) patch.year = Number(f.year);
    if (!Object.keys(patch).length) return;
    if (await lib.edit(id, patch, v.rev)) { onChanged(); load(); }
  };
  const toggleTag = async (tagId: string, has: boolean) => { if (await lib.bulk({ ids: [id], ...(has ? { removeTags: [tagId] } : { addTags: [tagId] }) })) { onChanged(); load(); } };
  return (
    <aside className="rl-detail" aria-label="Track details">
      <div className="rl-detail-head"><b>{detail.track.title}</b><button className="tiny" onClick={onClose}>Close</button></div>
      <p className="hint">{detail.track.artist} · {detail.track.bpm ? Math.round(detail.track.bpm) : "no BPM"} · {detail.track.camelot ?? detail.track.key ?? "no key"} · {fields.analysis}</p>
      <Stars value={fields.rating} onPick={(n) => void lib.rate(id, n, v.rev).then((r) => { if (r) { onChanged(); load(); } })} />
      {(["title", "artist", "album", "genre", "year"] as const).map((k) => <label key={k} className="rl-field"><span>{k}</span><input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} maxLength={k === "year" ? 4 : 200} /></label>)}
      <button disabled={!dirty} onClick={() => void save()}>Save tags to the file…</button>
      <h4>Tags</h4>
      <div className="rl-tags">{tags.length === 0 && <span className="hint">No tags exist on the master yet.</span>}{tags.slice(0, 120).map((t) => { const has = fields.tagIds.includes(t.id); return <button key={t.id} className={`chip${has ? " on" : ""}`} aria-pressed={has} onClick={() => void toggleTag(t.id, has)} title={t.category}>{t.name}</button>; })}</div>
      {detail.memberOf.length > 0 && <><h4>In</h4><ul className="rl-in">{detail.memberOf.map((m) => <li key={m.id}>{m.name} <span className="hint">{m.kind}</span></li>)}</ul></>}
      {detail.notes.map((n, i) => <p key={i} className="hint">{n}</p>)}
    </aside>
  );
}

// ── library browser ───────────────────────────────────────────────────────────

function Browser() {
  const live = useLive(); const lib = live.library;
  const rev = useRev(live);
  const deckCount = live.engine.deckCount();
  const [cols, setCols] = useState<Cols | null>(null);
  const [source, setSource] = useState<string>("");
  const [q, setQ] = useState("");
  const [analysis, setAnalysis] = useState<"" | "analysed" | "unanalysed">("");
  const [ratingMin, setRatingMin] = useState(0);
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState<NonNullable<LibraryQuery["sort"]>>("title");
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  const [rows, setRows] = useState<RemoteTrack[]>([]);
  const [total, setTotal] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const gen = useRef(0);
  const sum = useSummary(live);

  const reloadCols = useCallback(() => { void lib.collections().then(setCols).catch((e) => live.link.explain(e, "Collections")); }, [lib, live]);
  useEffect(reloadCols, [reloadCols, rev]);

  const query = useMemo<LibraryQuery>(() => ({ ...(q.trim() ? { q: q.trim() } : {}), ...(analysis ? { analysis } : {}), ...(ratingMin ? { ratingMin } : {}), ...(tag ? { tag } : {}), ...(source ? { collection: source } : {}), sort, dir }), [q, analysis, ratingMin, tag, source, sort, dir]);
  const run = useCallback((offset: number) => {
    const my = ++gen.current; setBusy(true); setErr(null);
    lib.search({ ...query, offset, limit: 50 }).then((p) => { if (my !== gen.current) return; setRows((old) => (offset > 0 ? [...old, ...p.items] : p.items)); setTotal(p.total); setNext(p.nextOffset); if (p.gone) { setErr("That collection no longer exists on the master."); setSource(""); } })
      .catch((e) => { if (my === gen.current) setErr(e instanceof Error ? e.message : "Search failed"); }).finally(() => { if (my === gen.current) setBusy(false); });
  }, [lib, query]);
  useEffect(() => { setPicked(new Set()); const t = setTimeout(() => run(0), 250); return () => clearTimeout(t); }, [run, rev]);

  const items = cols?.items ?? [];
  const crates = items.filter((c) => (c.kind === "crate") && !c.readOnly), playlists = items.filter((c) => c.kind === "playlist");
  const revOf = (id: string) => cols?.revs[id] ?? 0;
  const ids = [...picked];
  const afterWrite = () => { reloadCols(); run(0); };
  const addTo = async (target: string) => {
    if (!target || !ids.length) return;
    const isPl = target.startsWith("pl:");
    const r = await (isPl ? lib.addToPlaylist(target, ids, revOf(target)) : lib.addToCrate(target, ids, revOf(target)));
    if (r) { live.link.notify("info", `Added ${"added" in r ? r.added : ids.length} track(s).`); afterWrite(); }
  };
  // Electron has no window.prompt, so names are typed into a small inline form.
  const [ask, setAsk] = useState<{ title: string; go(name: string): Promise<unknown> } | null>(null);
  const [askText, setAskText] = useState("");
  const newCollection = (kind: "crate" | "playlist") => { setAskText(""); setAsk({ title: `New ${kind} name${ids.length ? ` (with the ${ids.length} selected track${ids.length === 1 ? "" : "s"})` : ""}`, go: async (name) => { const r = await (kind === "crate" ? lib.createCrate(name, ids) : lib.createPlaylist(name, ids)); if (r) afterWrite(); } }); };
  const newTag = () => { setAskText(""); setAsk({ title: `New tag name (added to the ${ids.length} selected track${ids.length === 1 ? "" : "s"})`, go: async (name) => { const t = await lib.createTag("custom", name); if (t && (await lib.bulk({ ids, addTags: [t.id] }))) afterWrite(); } }); };
  const current = items.find((c) => c.id === source);
  const editable = !!current && (current.kind === "crate" && !current.readOnly && !current.dynamic || current.kind === "playlist");
  const removeFromSource = async () => {
    if (!current || !ids.length) return;
    if (current.kind === "playlist") { const pos = rows.flatMap((t, i) => (picked.has(t.id) ? [i] : [])); if (await lib.dropFromPlaylist(current.id, pos, revOf(current.id))) afterWrite(); }
    else if (await lib.dropFromCrate(current.id, ids, revOf(current.id))) afterWrite();
  };
  const tagOptions = cols?.tags ?? [];

  return (
    <div className="rl">
      <nav className="rl-sources" aria-label="Sources">
        <button className={!source ? "active" : ""} onClick={() => setSource("")}>All tracks{sum ? <span className="hint"> {sum.tracks.toLocaleString()}</span> : null}</button>
        {(["folder", "crate", "smart", "search", "playlist", "blend", "journey", "set", "event", "stage"] as const).map((k) => { const list = items.filter((c) => c.kind === k); return list.length ? <div key={k} className="rl-group"><h5>{k === "search" ? "saved searches" : `${k}s`}</h5>{list.slice(0, 200).map((c: ColItem) => <button key={c.id} className={source === c.id ? "active" : ""} onClick={() => setSource(c.id)} title={c.readOnly ? "Read-only on a remote" : undefined}>{c.name}{c.count !== null ? <span className="hint"> {c.count}</span> : null}</button>)}</div> : null; })}
        <div className="rl-new"><button className="tiny" onClick={() => newCollection("crate")}>＋ Crate</button><button className="tiny" onClick={() => newCollection("playlist")}>＋ Playlist</button></div>
        {cols?.notes.map((n, i) => <p key={i} className="hint">{n}</p>)}
      </nav>
      <div className="rl-main">
        <div className="rl-bar">
          <input type="search" placeholder="Search the master's library…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
          <select value={analysis} onChange={(e) => setAnalysis(e.target.value as typeof analysis)} aria-label="Analysis status"><option value="">Any analysis</option><option value="analysed">Analysed</option><option value="unanalysed">Not analysed</option></select>
          <select value={ratingMin} onChange={(e) => setRatingMin(Number(e.target.value))} aria-label="Minimum rating"><option value={0}>Any rating</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}★+</option>)}</select>
          <select value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag"><option value="">Any tag</option>{tagOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort"><option value="title">Title</option><option value="artist">Artist</option><option value="bpm">BPM</option><option value="added">Added</option><option value="year">Year</option></select>
          <button className="tiny" onClick={() => setDir(dir === "asc" ? "desc" : "asc")} aria-label={`Sort ${dir === "asc" ? "descending" : "ascending"}`}>{dir === "asc" ? "↑" : "↓"}</button>
          <span className="hint">{busy ? "searching…" : `${total.toLocaleString()} track${total === 1 ? "" : "s"}`}</span>
        </div>
        {picked.size > 0 && (
          <div className="rl-bulk" role="toolbar" aria-label="Selected tracks">
            <b>{picked.size} selected</b>
            <Stars value={0} onPick={(n) => void lib.bulk({ ids, rating: n }).then((r) => r && afterWrite())} />
            <select value="" onChange={(e) => { const v = e.target.value; e.target.value = ""; if (v === "+new") newTag(); else if (v) void lib.bulk({ ids, addTags: [v] }).then((r) => r && afterWrite()); }} aria-label="Add tag"><option value="">Add tag…</option><option value="+new">New tag…</option>{tagOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            <select value="" onChange={(e) => { const v = e.target.value; e.target.value = ""; void addTo(v); }} aria-label="Add to"><option value="">Add to…</option>{crates.map((c) => <option key={c.id} value={c.id}>Crate: {c.name}</option>)}{playlists.map((c) => <option key={c.id} value={c.id}>Playlist: {c.name}</option>)}</select>
            {editable && <button className="tiny" onClick={() => void removeFromSource()}>Remove from this {current!.kind}</button>}
            <button className="tiny" onClick={() => setPicked(new Set())}>Clear</button>
          </div>
        )}
        {ask && (
          <form className="rl-ask" onSubmit={(e) => { e.preventDefault(); const n = askText.trim(); if (n) { const a = ask; setAsk(null); void a.go(n); } }}>
            <label>{ask.title} <input autoFocus value={askText} maxLength={80} onChange={(e) => setAskText(e.target.value)} /></label>
            <button type="submit" disabled={!askText.trim()}>Create</button><button type="button" onClick={() => setAsk(null)}>Cancel</button>
          </form>
        )}
        {err && <p className="remote-warn">{err}</p>}
        <ul className="remote-tracks rl-rows">
          {rows.map((t) => (
            <li key={t.id}>
              <input type="checkbox" checked={picked.has(t.id)} onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(t.id)) n.delete(t.id); else n.add(t.id); return n; })} aria-label={`Select ${t.title}`} />
              <span className="rt-title"><b>{t.title}</b> <span className="hint">{t.artist}</span></span>
              <span className="rt-meta">{t.bpm ? Math.round(t.bpm) : "–"} · {t.camelot ?? t.key ?? "–"}{t.analysed === false ? " · not analysed" : ""}</span>
              <Stars value={t.rating ?? 0} onPick={(n) => void lib.track(t.id).then((v) => lib.rate(t.id, n, v.rev)).then((r) => r && afterWrite())} />
              <span className="rt-load"><button className="tiny" title="Listen on this computer only (not the programme)" disabled={!live.link.isLive()} onClick={() => void live.preview.load(t.id)}>▶ Preview</button>{Array.from({ length: deckCount }, (_, d) => <button key={d} className="tiny" disabled={!live.link.isLive() || !t.available} title={t.available ? `Load on deck ${deckLetter(d)} on the master` : t.unavailableReason ?? "Unavailable"} onClick={() => void live.engine.loadTrackById(d, t.id)}>{deckLetter(d)}</button>)}<button className="tiny" onClick={() => setOpen(t.id)}>Details</button></span>
            </li>
          ))}
        </ul>
        {next !== null && <button onClick={() => run(next)} disabled={busy}>More ({Math.max(0, total - rows.length).toLocaleString()} left)</button>}
        {!busy && rows.length === 0 && !err && <p className="hint">No tracks match.</p>}
      </div>
      {open && <TrackDetailView id={open} onClose={() => setOpen(null)} onChanged={afterWrite} />}
    </div>
  );
}

function useSummary(live: RemoteLive): LibSummary | null {
  const [s, setS] = useState<LibSummary | null>(live.library.summary());
  useEffect(() => live.library.on("summary", setS), [live]);
  return s;
}

// ── import ────────────────────────────────────────────────────────────────────

const STATE_TEXT: Record<UploadView["state"], string> = { waiting: "Waiting", hashing: "Checking the file", sending: "Sending", verifying: "Master is verifying", queued: "Added; queued for analysis", analysing: "Analysing on the master", done: "Done", duplicate: "Already in the library", failed: "Failed", cancelled: "Cancelled" };

function ImportPanel() {
  const live = useLive(); const lib = live.library;
  const [cfg, setCfg] = useState<ImportConfig | null>(null);
  const [dest, setDest] = useState("");
  const [jobs, setJobs] = useState<UploadView[]>(lib.uploads());
  const [problems, setProblems] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  useEffect(() => lib.on("uploads", () => setJobs(lib.uploads())), [lib]);
  useEffect(() => { void lib.importConfig().then(setCfg).catch((e) => live.link.explain(e, "Import settings")); }, [lib, live]);
  const add = (files: FileList | File[] | null) => { if (!files) return; const bad: string[] = []; for (const f of [...files]) { const why = lib.enqueue(f, dest || undefined); if (why) bad.push(why); } setProblems(bad); };
  const busy = jobs.some((j) => ["waiting", "hashing", "sending", "verifying"].includes(j.state));
  return (
    <div className="rl-import" onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
      <p>Send audio files from <b>this computer</b> to the master's library. Files are checked (type, content and checksum) before they are added; a file that is already there is not stored twice. Nothing is queued while the link is down.</p>
      {cfg && !cfg.enabled && <p className="remote-warn">The master has no approved import folder. {cfg.notes.join(" ")}</p>}
      <div className={`rl-drop${over ? " over" : ""}`}>
        <label className="rl-pick">Choose files…<input type="file" multiple accept={(cfg?.extensions ?? ["mp3", "wav", "flac", "m4a", "aac", "ogg", "opus", "aiff"]).map((e) => `.${e}`).join(",")} onChange={(e) => { add(e.target.files); e.target.value = ""; }} disabled={!live.link.isLive() || (cfg ? !cfg.enabled : false)} /></label>
        <span className="hint">or drop them here · up to {cfg ? mb(cfg.maxBytes) : "…"} each</span>
        {cfg && cfg.destinations.length > 1 && <label className="rl-field"><span>store in</span><select value={dest} onChange={(e) => setDest(e.target.value)}>{cfg.destinations.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</select></label>}
      </div>
      {problems.map((p, i) => <p key={i} className="remote-warn">{p}</p>)}
      <ul className="rl-uploads">
        {jobs.map((j) => (
          <li key={j.key} className={`up-${j.state}`}>
            <span className="rt-title"><b>{j.name}</b> <span className="hint">{mb(j.size)}</span></span>
            <progress max={j.size} value={j.sent} aria-label={`${j.name} progress`} />
            <span className="hint">{STATE_TEXT[j.state]}{j.message ? ` — ${j.message}` : ""}</span>
            {["waiting", "hashing", "sending", "verifying"].includes(j.state) && <button className="tiny" onClick={() => lib.cancel(j.key)}>Cancel</button>}
          </li>
        ))}
      </ul>
      {jobs.length > 0 && !busy && <button className="tiny" onClick={() => lib.clearFinished()}>Clear finished</button>}
    </div>
  );
}

export function RemoteLibraryPanel() {
  const [sub, setSub] = useState<"browse" | "import">("browse");
  return (
    <div className="rl-wrap">
      <div className="rl-sub" role="tablist"><button role="tab" aria-selected={sub === "browse"} className={sub === "browse" ? "active" : ""} onClick={() => setSub("browse")}>Browse &amp; organise</button><button role="tab" aria-selected={sub === "import"} className={sub === "import" ? "active" : ""} onClick={() => setSub("import")}>Import from this computer</button></div>
      {sub === "browse" ? <Browser /> : <ImportPanel />}
    </div>
  );
}
