/** Discover, URL Import and Playlists. */
import { useState } from "react";
import { checkUrl, PROVIDERS } from "../../media-studio/policy";
import type { Collection, Inspection, OutputChoice, ProviderId, SearchQuery, SearchResult, SourceFormat } from "../../media-studio/types";
import { bytes, ChoiceFields, duration, EligibilityBadge, ErrorLine, MatchBadge, Panel, PlaylistField, RightsCheck, setKept, useKept, useLibraryMatch, type TabProps } from "./shared";
import { errorText } from "./store";

// ───────────── Discover ─────────────

export function DiscoverTab({ bridge, go }: TabProps) {
  const [query, setQuery] = useKept<SearchQuery>("search.query", { provider: "archive", text: "", page: 1, mediaType: "any" });
  const [results, setResults] = useKept<SearchResult[] | null>("search.results", null);
  const [hasMore, setHasMore] = useKept("search.more", false);
  const [busy, setBusy] = useKept("search.busy", false);
  const [error, setError] = useKept<string | null>("search.error", null);
  const [length, setLength] = useKept("search.length", "any");
  const [sort, setSort] = useKept("search.sort", "relevance");
  const match = useLibraryMatch();
  const provider = PROVIDERS[query.provider];

  const search = async (page: number) => {
    const q = { ...query, page };
    setQuery(q); setBusy(true); setError(null);
    try {
      const r = await bridge.call("search", q);
      setResults((old) => (page === 1 || !old ? r.results : [...old, ...r.results]));
      setHasMore(r.hasMore);
    } catch (e) {
      if (!/cancel/i.test(errorText(e))) setError(errorText(e));
    } finally { setBusy(false); }
  };
  const inspect = (url: string) => { setKept("url.text", url); setKept("url.auto", url); go("url"); };

  const shown = (results ?? [])
    .filter((r) => length === "any" || r.durationS == null || (length === "short" ? r.durationS < 240 : length === "medium" ? r.durationS >= 240 && r.durationS <= 600 : r.durationS > 600))
    .sort((a, b) => (sort === "title" ? a.title.localeCompare(b.title) : sort === "length" ? (a.durationS ?? 1e9) - (b.durationS ?? 1e9) : 0));

  return (
    <>
      <form className="ms-bar" onSubmit={(e) => { e.preventDefault(); if (provider.search) void search(1); else void bridge.call("openSearchPage", { provider: query.provider, text: query.text }); }}>
        <input className="ms-grow" aria-label="Keywords" placeholder="Search by artist, title or keyword" value={query.text} onChange={(e) => setQuery({ ...query, text: e.target.value })} />
        <select aria-label="Source" value={query.provider} onChange={(e) => { setQuery({ ...query, provider: e.target.value as ProviderId }); setResults(null); setHasMore(false); setError(null); }}>
          {Object.entries(PROVIDERS).map(([id, p]) => <option key={id} value={id}>{p.name}{p.search ? "" : " (opens site)"}</option>)}
        </select>
        {query.provider === "archive" && (
          <select aria-label="Media type" value={query.mediaType} onChange={(e) => setQuery({ ...query, mediaType: e.target.value as SearchQuery["mediaType"] })}>
            <option value="any">Audio and video</option><option value="audio">Audio</option><option value="video">Video</option>
          </select>
        )}
        <select aria-label="Length" value={length} onChange={(e) => setLength(e.target.value)}>
          <option value="any">Any length</option><option value="short">Under 4 min</option><option value="medium">4–10 min</option><option value="long">Over 10 min</option>
        </select>
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="relevance">Relevance</option><option value="title">Title</option><option value="length">Length</option>
        </select>
        <button className="primary" type="submit" disabled={busy || !query.text.trim()}>{provider.search ? "Search" : "Search on the site ↗"}</button>
        {busy && <button type="button" onClick={() => void bridge.call("cancelSearch", null)}>Cancel</button>}
      </form>
      <ErrorLine text={error} />
      {!provider.search && <p className="ms-hint">{provider.name} can't be searched from inside the app. Search on the site, then paste the link into URL Import.</p>}
      {busy && <p className="ms-hint">Searching {provider.name}…</p>}
      {results && !busy && !shown.length && <p className="ms-hint">No results.</p>}
      {!results && !busy && provider.search && <p className="ms-hint">Searching shows details only. Nothing is downloaded until you inspect an item and add it to the queue.</p>}
      {!!shown.length && (
        <table className="ms-table">
          <thead><tr><th>Title</th><th>Creator</th><th>Length</th><th>Type</th><th>Library</th><th>Eligibility</th><th /></tr></thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={`${r.sourceId}-${i}`}>
                <td className="ms-title" title={r.title}>{r.title}</td>
                <td>{r.creator || "—"}</td>
                <td>{duration(r.durationS)}</td>
                <td>{r.mediaType}</td>
                <td><MatchBadge match={match(r.title, r.creator, r.durationS)} /></td>
                <td>{r.licenceUrl && /creativecommons/i.test(r.licenceUrl) ? <span className="ms-badge ms-el-open-licence">✓ Open licence</span> : <span className="ms-badge">Check on inspect</span>}</td>
                <td className="ms-actions"><button onClick={() => inspect(r.url)}>Inspect</button><button onClick={() => void bridge.call("openExternal", { url: r.url })}>Open ↗</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {hasMore && !busy && <button onClick={() => void search(query.page + 1)}>Load more</button>}
    </>
  );
}

// ───────────── URL Import ─────────────

const formatLabel = (f: SourceFormat) =>
  [f.ext.toUpperCase(), f.height ? `${f.height}p` : null, f.vcodec && f.vcodec !== f.ext ? f.vcodec : null, f.acodec && f.acodec !== f.ext ? f.acodec : null, f.sampleRate ? `${(f.sampleRate / 1000).toFixed(1)} kHz` : null, f.kbps ? `${Math.round(f.kbps)} kbps` : null, f.sizeBytes ? `${f.sizeIsEstimate ? "≈ " : ""}${bytes(f.sizeBytes)}` : "size unknown"].filter(Boolean).join(" · ");

export function UrlTab({ bridge, go }: TabProps) {
  const [url, setUrl] = useKept("url.text", "");
  const [auto, setAuto] = useKept("url.auto", "");
  const [item, setItem] = useKept<Inspection | null>("url.item", null);
  const [busy, setBusy] = useKept("url.busy", false);
  const [error, setError] = useKept<string | null>("url.error", null);
  const [notice, setNotice] = useKept<string | null>("url.notice", null);
  const [choice, setChoice] = useKept<OutputChoice>("url.choice", { kind: "audio", format: "original" });
  const [playlist, setPlaylist] = useKept("url.playlist", "");
  const [rights, setRights] = useKept("url.rights", false);
  const match = useLibraryMatch();

  const inspect = async (target: string) => {
    setError(null); setNotice(null);
    try {
      if (checkUrl(target).isCollection) { setKept("playlist.text", target); go("playlists"); return; }
    } catch (e) { setError(errorText(e)); return; }
    setBusy(true); setItem(null); setRights(false);
    setChoice((c) => ({ ...c, formatId: undefined }));
    try { setItem(await bridge.call("inspect", { url: target })); }
    catch (e) { if (!/^cancelled$/i.test(errorText(e))) setError(errorText(e)); }
    finally { setBusy(false); }
  };
  // "Inspect" pressed on another tab.
  if (auto) { setTimeout(() => { setAuto(""); void inspect(auto); }, 0); }

  const add = async () => {
    if (!item) return;
    setError(null); setNotice(null);
    try {
      const r = await bridge.call("enqueue", { inspectionId: item.inspectionId, choice, playlist: playlist || null, rightsConfirmed: rights });
      setNotice(r.added ? "Added to the queue." : "That item is already in the queue or already imported in this format.");
    } catch (e) { setError(errorText(e)); }
  };
  const formats = item?.formats.filter((f) => (choice.kind === "audio" ? f.kind !== "video" : f.kind !== "audio")) ?? [];
  const local = item ? match(item.title, item.creator, item.durationS) : null;

  return (
    <>
      <form className="ms-bar" onSubmit={(e) => { e.preventDefault(); void inspect(url); }}>
        <input className="ms-grow" aria-label="Link" placeholder="Paste a YouTube, SoundCloud, Vimeo, Bandcamp or Internet Archive link" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="primary" type="submit" disabled={busy || !url.trim()}>Inspect</button>
        {busy && <button type="button" onClick={() => void bridge.call("cancelInspect", null)}>Cancel</button>}
      </form>
      <ErrorLine text={error} />
      {notice && <div className="ms-notice">{notice} <button className="linklike" onClick={() => go("queue")}>Open the queue</button></div>}
      {busy && <p className="ms-hint">Reading details… (nothing is downloaded)</p>}
      {!item && !busy && <p className="ms-hint">Inspecting reads a link's details and formats. It never downloads the media.</p>}
      {item && local && (
        <div className="ms-split">
          <Panel>
            <div className="ms-media">
              {item.thumbnail ? <img src={item.thumbnail} alt="" /> : <div className="ms-nothumb">♫</div>}
              <div>
                <b>{item.title}</b>
                <div className="ms-hint">{item.creator || "Unknown creator"} · {duration(item.durationS)} · {PROVIDERS[item.provider].name}</div>
                <div className="ms-row"><EligibilityBadge e={item.eligibility} /><MatchBadge match={local} /></div>
                <div className="ms-hint">{item.eligibility.reason}{item.eligibility.licenceUrl ? ` (${item.eligibility.licenceUrl})` : ""}</div>
                {local.state !== "none" && <div className="ms-hint">{local.evidence}</div>}
              </div>
            </div>
            {item.description && <p className="ms-desc">{item.description}</p>}
            {!!item.chapters.length && <details><summary>{item.chapters.length} chapters</summary><ol className="ms-list">{item.chapters.map((c, i) => <li key={i}>{duration(c.start)} — {c.title}</li>)}</ol></details>}
            {!!item.captions.length && <div className="ms-hint">Captions: {item.captions.join(", ")} (not imported yet)</div>}
            <button onClick={() => void bridge.call("openExternal", { url: item.url })}>Open source ↗</button>
          </Panel>
          <Panel title="Import">
            <div className="ms-form">
              <ChoiceFields value={choice} onChange={setChoice} />
              <label>Source format
                <select value={choice.formatId ?? ""} onChange={(e) => setChoice({ ...choice, formatId: e.target.value || undefined })}>
                  <option value="">Best available (recommended)</option>
                  {formats.map((f) => <option key={f.id} value={f.id}>{formatLabel(f)}</option>)}
                </select>
              </label>
              {choice.kind === "audio" && <PlaylistField value={playlist} onChange={setPlaylist} />}
              {item.eligibility.state === "needs-statement" && <RightsCheck checked={rights} onChange={setRights} />}
              <button className="primary" disabled={item.eligibility.state === "blocked" || !formats.length || (item.eligibility.state === "needs-statement" && !rights)} onClick={() => void add()}>Add to queue</button>
              {!formats.length && <small className="ms-hint">This item has no {choice.kind} format.</small>}
            </div>
          </Panel>
        </div>
      )}
    </>
  );
}

// ───────────── Playlists ─────────────

export function PlaylistsTab({ bridge, go }: TabProps) {
  const [url, setUrl] = useKept("playlist.text", "");
  const [list, setList] = useKept<Collection | null>("playlist.data", null);
  const [picked, setPicked] = useKept<Set<number>>("playlist.picked", new Set());
  const [playlist, setPlaylist] = useKept("playlist.name", "");
  const [busy, setBusy] = useKept("playlist.busy", false);
  const [error, setError] = useKept<string | null>("playlist.error", null);
  const [choice, setChoice] = useState<OutputChoice>({ kind: "audio", format: "original" });
  const [rights, setRights] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const match = useLibraryMatch();
  const matches = list?.entries.map((e) => match(e.title, e.creator, e.durationS)) ?? [];
  const missing = (i: number) => matches[i].state === "none" || matches[i].state === "different-version";

  const open = async () => {
    setBusy(true); setError(null); setList(null); setPicked(new Set()); setNotice(null);
    try {
      const c = await bridge.call("collection", { url });
      setList(c); setPlaylist(c.title);
    } catch (e) { if (!/^cancelled$/i.test(errorText(e))) setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const add = async () => {
    if (!list) return;
    setError(null); setNotice(null);
    try {
      const r = await bridge.call("enqueue", { collectionId: list.collectionId, indices: [...picked].sort((a, b) => a - b), choice, playlist: playlist || null, rightsConfirmed: rights });
      setNotice(`${r.added} added to the queue${r.skipped ? `, ${r.skipped} skipped (already queued, already imported or unavailable)` : ""}.`);
    } catch (e) { setError(errorText(e)); }
  };
  const select = (filter: (i: number) => boolean) => setPicked(new Set(list!.entries.filter((e) => e.eligible && filter(e.index)).map((e) => e.index)));
  const seconds = list ? [...picked].reduce((n, i) => n + (list.entries[i]?.durationS ?? 0), 0) : 0;
  // Rough: ~160 kbps source audio, or ~4 Mbps 1080p video.
  const estimate = seconds * (choice.kind === "video" ? 500_000 : choice.format === "wav" ? 288_000 : choice.format === "flac" ? 120_000 : choice.format === "mp3" ? 40_000 : 20_000);

  return (
    <>
      <form className="ms-bar" onSubmit={(e) => { e.preventDefault(); void open(); }}>
        <input className="ms-grow" aria-label="Playlist link" placeholder="Paste a playlist, set or album link" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="primary" type="submit" disabled={busy || !url.trim()}>Open playlist</button>
        {busy && <button type="button" onClick={() => void bridge.call("cancelInspect", null)}>Cancel</button>}
      </form>
      <ErrorLine text={error} />
      {busy && <p className="ms-hint">Reading the list… (nothing is downloaded)</p>}
      {notice && <div className="ms-notice">{notice} <button className="linklike" onClick={() => go("queue")}>Open the queue</button></div>}
      {!list && !busy && <p className="ms-hint">Opening a playlist only lists it. Nothing is selected or downloaded until you choose.</p>}
      {list && (
        <>
          <Panel title={`${list.title} — ${list.entries.length} items${list.truncated ? ` of ${list.total} (first ${list.entries.length} shown)` : ""}`} actions={<>
            <button onClick={() => select(() => true)}>Select all eligible</button>
            <button onClick={() => select(missing)}>Select missing only</button>
            <button onClick={() => setPicked(new Set())}>Deselect all</button>
          </>}>
            <table className="ms-table">
              <thead><tr><th /><th>#</th><th>Title</th><th>Creator</th><th>Length</th><th>Library</th></tr></thead>
              <tbody>
                {list.entries.map((e) => (
                  <tr key={e.index} className={e.eligible ? "" : "ms-dim"}>
                    <td><input type="checkbox" aria-label={`Select ${e.title}`} disabled={!e.eligible} checked={picked.has(e.index)} onChange={(x) => setPicked((old) => { const next = new Set(old); if (x.target.checked) next.add(e.index); else next.delete(e.index); return next; })} /></td>
                    <td>{e.index + 1}</td>
                    <td className="ms-title" title={e.title}>{e.title}</td>
                    <td>{e.creator || "—"}</td>
                    <td>{duration(e.durationS)}</td>
                    <td>{e.eligible ? <MatchBadge match={matches[e.index]} /> : "Unavailable"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
          <Panel title={`${picked.size} selected${estimate ? ` · roughly ${bytes(estimate)}` : ""}`}>
            <div className="ms-form ms-form-row">
              <ChoiceFields value={choice} onChange={setChoice} />
              {choice.kind === "audio" && <PlaylistField value={playlist} onChange={setPlaylist} />}
            </div>
            <RightsCheck checked={rights} onChange={setRights} />
            <button className="primary" disabled={!picked.size || !rights} onClick={() => void add()}>Add {picked.size || ""} to queue</button>
            <span className="ms-hint"> Tracks join the library playlist as each download finishes, so the order can differ from the source.</span>
          </Panel>
        </>
      )}
    </>
  );
}
