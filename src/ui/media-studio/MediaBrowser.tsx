/** The downloaded files and exported clips: artwork, preview, and file management. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaItem, MediaStudioBridge } from "../../media-studio/types";
import { useApp } from "../context";
import { bytes, duration, ErrorLine, useKept } from "./shared";
import { errorText } from "./store";

type Filter = "all" | "audio" | "video" | "clip";
type Sort = "newest" | "name" | "size";

/** Artwork already fetched this session, so returning to the tab is instant. */
const artCache = new Map<string, string>();

function Art({ item, url }: { item: MediaItem; url: string | undefined }) {
  return url ? <img src={url} alt="" draggable={false} /> : <span className="ms-noart">{item.kind === "video" ? "▶" : "♪"}</span>;
}

export function MediaBrowser({ bridge, onEdit, onPickFile }: { bridge: MediaStudioBridge; onEdit: (item: MediaItem) => void; onPickFile: () => void }) {
  const app = useApp();
  const [items, setItems] = useState<MediaItem[] | null>(null);
  const [art, setArt] = useState<ReadonlyMap<string, string>>(artCache);
  const [query, setQuery] = useKept("media.query", "");
  const [filter, setFilter] = useKept<Filter>("media.filter", "all");
  const [sort, setSort] = useKept<Sort>("media.sort", "newest");
  const [selected, setSelected] = useKept<string | null>("media.selected", null);
  const [preview, setPreview] = useState<{ id: string; url: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wanted = useRef<string | null>(null);

  const refresh = useCallback(() => bridge.call("media", null).then(setItems).catch((e) => setError(errorText(e))), [bridge]);
  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    let live = true;
    void (async () => {
      for (const i of items ?? []) {
        if (!live) return;
        if (artCache.has(i.id)) continue;
        const url = await bridge.call("mediaArt", { id: i.id }).catch(() => null);
        if (!url) continue;
        artCache.set(i.id, url);
        if (live) setArt(new Map(artCache));
      }
    })();
    return () => { live = false; };
  }, [items, bridge]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  const q = query.trim().toLowerCase();
  const shown = (items ?? [])
    .filter((i) => (filter === "all" ? true : filter === "clip" ? i.source === "clip" : i.kind === filter && i.source !== "clip"))
    .filter((i) => !q || `${i.title} ${i.creator} ${i.name}`.toLowerCase().includes(q))
    .sort((a, b) => (sort === "name" ? a.title.localeCompare(b.title) : sort === "size" ? b.sizeBytes - a.sizeBytes : b.addedAt - a.addedAt));
  const item = items?.find((i) => i.id === selected) ?? null;

  const select = (id: string) => {
    wanted.current = null;
    setSelected(id); setPreview(null); setConfirming(null); setError(null);
  };
  const performing = () => app.engine.getState().decks.some((d) => d.playing);
  const blocked = "Preview is off while a deck is playing: it would come out of the computer's default output.";
  const startPreview = async (i: MediaItem) => {
    if (performing()) { setError(blocked); return; }
    setError(null); setSelected(i.id);
    wanted.current = i.id;
    try {
      const data = (await bridge.call("clipData", { id: i.id })).slice();
      if (wanted.current !== i.id) return;
      setPreview({ id: i.id, url: URL.createObjectURL(new Blob([data.buffer as ArrayBuffer])) });
    } catch (e) { setError(errorText(e)); }
  };
  const guard = (e: React.SyntheticEvent<HTMLMediaElement>) => { if (performing()) { e.currentTarget.pause(); setError(blocked); } };
  const remove = async (id: string) => {
    setPreview(null); setConfirming(null); setError(null);
    try {
      await bridge.call("mediaDelete", { id });
      artCache.delete(id);
      setSelected(null);
      await refresh();
    } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <div className="ms-bar">
        <input className="ms-grow" aria-label="Filter" placeholder="Filter by title, creator or file name" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
          <option value="all">Everything</option><option value="audio">Audio</option><option value="video">Video</option><option value="clip">Clips</option>
        </select>
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="newest">Newest first</option><option value="name">Title</option><option value="size">Largest first</option>
        </select>
        <button onClick={() => void refresh()}>Refresh</button>
        <button onClick={onPickFile}>Cut from another file…</button>
      </div>
      <ErrorLine text={error} />
      {items && !items.length && <p className="ms-hint">Nothing here yet. Finished downloads and exported clips appear here.</p>}
      {!!items?.length && !shown.length && <p className="ms-hint">Nothing matches.</p>}
      <div className="ms-browser">
        <ul className="ms-grid">
          {shown.map((i) => (
            <li key={i.id}>
              <button className={`ms-card${i.id === selected ? " selected" : ""}`} onClick={() => select(i.id)} onDoubleClick={() => void startPreview(i)} title={i.name}>
                <span className="ms-thumb"><Art item={i} url={art.get(i.id)} />{i.durationS != null && <span className="ms-time">{duration(i.durationS)}</span>}</span>
                <span className="ms-card-title">{i.title}</span>
                <span className="ms-hint">{[i.creator, i.format.toUpperCase(), bytes(i.sizeBytes)].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
        {item && (
          <aside className="ms-panel ms-detail">
            <div className="ms-preview">
              {preview?.id !== item.id ? <Art item={item} url={art.get(item.id)} />
                : item.kind === "video" ? <video src={preview.url} poster={art.get(item.id)} controls autoPlay onPlay={guard} />
                : <><Art item={item} url={art.get(item.id)} /><audio src={preview.url} controls autoPlay onPlay={guard} /></>}
            </div>
            <b>{item.title}</b>
            <dl className="ms-dl">
              {item.creator && <><dt>Creator</dt><dd>{item.creator}</dd></>}
              <dt>Type</dt><dd>{item.kind === "video" ? "Video" : "Audio"} · {item.format.toUpperCase()}{item.source === "clip" ? " · exported clip" : ""}</dd>
              {item.durationS != null && <><dt>Length</dt><dd>{duration(item.durationS)}</dd></>}
              <dt>Size</dt><dd>{bytes(item.sizeBytes)}</dd>
              <dt>Saved</dt><dd>{new Date(item.addedAt).toLocaleString()}</dd>
              <dt>File</dt><dd>{item.name}</dd>
            </dl>
            <div className="ms-row">
              <button className="primary" onClick={() => void startPreview(item)}>▶ Preview</button>
              <button onClick={() => onEdit(item)}>✂ Cut a clip</button>
              <button onClick={() => void bridge.call("mediaReveal", { id: item.id }).catch((e) => setError(errorText(e)))}>Show file</button>
              {confirming !== item.id && <button onClick={() => setConfirming(item.id)}>Delete…</button>}
            </div>
            {confirming === item.id && (
              <div className="ms-notice">
                Move this file to the Recycle Bin? Anywhere else in the app that uses it (library, playlists, visual media) will show it as missing.
                <div className="ms-row"><button onClick={() => void remove(item.id)}>Delete file</button><button onClick={() => setConfirming(null)}>Keep it</button></div>
              </div>
            )}
          </aside>
        )}
      </div>
    </>
  );
}
