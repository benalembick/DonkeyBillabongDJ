/** Media playlists and photo slideshows (WP5): build an ordered list, save it, show it as a layer or launch it from a slot. */
import { useState, useSyncExternalStore } from "react";
import type { LayerStudio } from "../../vdj/layers/LayerStudio";
import { thumbUrl } from "../../vdj/layers/mediaRuntime";
import type { MediaAsset } from "../../vdj/layers/mediaTypes";
import { MAX_PLAYLISTS, missingItems, newPlaylist, reorderItems, type Playlist } from "../../vdj/layers/playlists";
import { FITS, MAX_SLIDES, MAX_SLIDE_MS, MIN_SLIDE_MS } from "../../vdj/layers/types";

function useLS(s: LayerStudio) { return useSyncExternalStore(s.subscribe, s.getState); }
function useLib(s: LayerStudio) { return useSyncExternalStore(s.media.subscribe, s.media.getState); }

export function PlaylistPanel({ studio }: { studio: LayerStudio }) {
  const st = useLS(studio); const lib = useLib(studio);
  const [id, setId] = useState<string | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const pl = st.playlists.find((p) => p.id === id) ?? null;
  const save = (p: Playlist) => studio.savePlaylist(p);
  const add = (assets: MediaAsset[]) => { if (!pl) return; const items = [...pl.items, ...assets.filter((a) => a.kind === "image" || a.kind === "video").map((a) => ({ assetId: a.id, kind: a.kind as "image" | "video", durationMs: a.kind === "video" && a.duration ? Math.max(MIN_SLIDE_MS, Math.round(a.duration * 1000)) : null }))].slice(0, MAX_SLIDES); save({ ...pl, items }); };
  const fromFolder = async () => {
    const r = await studio.media.import("folder", false); if (!r) return;
    const imgs = [...r.added, ...r.duplicates].filter((a) => a.kind === "image").sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!imgs.length) return;
    const p = { ...newPlaylist(`Slideshow ${st.playlists.length + 1}`), items: imgs.slice(0, MAX_SLIDES).map((a) => ({ assetId: a.id, kind: "image" as const, durationMs: null })) };
    save(p); setId(p.id);
  };
  const upd = (patch: Partial<Playlist>) => pl && save({ ...pl, ...patch });
  const assetOf = (aid: string) => studio.media.byId(aid);
  return (
    <div className="vml-playlists" data-testid="vml-playlists">
      <div className="row">
        <select value={id ?? ""} onChange={(e) => setId(e.target.value || null)} aria-label="Playlist" data-testid="pl-select"><option value="">— choose a playlist —</option>{st.playlists.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.items.length})</option>)}</select>
        <button onClick={() => { if (st.playlists.length >= MAX_PLAYLISTS) return; const p = newPlaylist(`Playlist ${st.playlists.length + 1}`); save(p); setId(p.id); }} data-testid="pl-new">New</button>
        <button onClick={() => void fromFolder()} title="Pick a folder of photos: they are imported (referenced, never copied or deleted) and become a slideshow in file-name order" data-testid="pl-folder">Slideshow from folder…</button>
      </div>
      {!pl && <p className="vml-hint">A playlist is an ordered list of photos and videos shown one after another in a single layer. Videos play muted, one at a time.</p>}
      {pl && (
        <>
          <div className="row">
            <input value={pl.name} maxLength={40} onChange={(e) => upd({ name: e.target.value })} aria-label="Playlist name" data-testid="pl-name" />
            <button onClick={() => { const lid = studio.addPlaylistLayer(pl.id); if (lid) studio.select(lid); }} disabled={pl.items.length === 0} data-testid="pl-show">Show as layer</button>
            <button onClick={() => { studio.deletePlaylist(pl.id); setId(null); }}>Delete</button>
          </div>
          {missingItems(pl, (x) => assetOf(x)) > 0 && <p className="vml-msg warn">{missingItems(pl, (x) => assetOf(x))} item(s) are missing from the library and are skipped when shown.</p>}
          <div className="pl-set">
            <label>Default time<input type="number" min={MIN_SLIDE_MS / 1000} max={MAX_SLIDE_MS / 1000} step={1} value={pl.defaultMs / 1000} onChange={(e) => upd({ defaultMs: Number(e.target.value) * 1000 })} /> s</label>
            <label>Order<select value={pl.order} onChange={(e) => upd({ order: e.target.value as never })}><option value="sequence">In order</option><option value="shuffle">Shuffle</option></select></label>
            <label className="vml-chk"><input type="checkbox" checked={pl.repeat} onChange={(e) => upd({ repeat: e.target.checked })} /> Repeat</label>
            <label>Fit<select value={pl.fit} onChange={(e) => upd({ fit: e.target.value as never })}>{FITS.map((f) => <option key={f}>{f}</option>)}</select></label>
            <label>Crossfade<input type="range" min={0} max={3000} step={100} value={pl.crossMs} onChange={(e) => upd({ crossMs: Number(e.target.value) })} /> {pl.crossMs} ms</label>
            <label>Gentle zoom<input type="range" min={0} max={0.3} step={0.01} value={pl.zoom} onChange={(e) => upd({ zoom: Number(e.target.value) })} /> {Math.round(pl.zoom * 100)}%</label>
          </div>
          <ol className="pl-items" data-testid="pl-items">
            {pl.items.map((it, i) => { const a = assetOf(it.assetId); return (
              <li key={`${it.assetId}-${i}`} className={!a || a.missing ? "miss" : ""}>
                {a?.hasThumb ? <img src={thumbUrl(a.id)} alt="" /> : <span className="ph">{it.kind === "video" ? "▶" : "▣"}</span>}
                <span className="nm">{a?.name ?? "(missing)"}</span>
                <input type="number" min={MIN_SLIDE_MS / 1000} max={MAX_SLIDE_MS / 1000} placeholder={String(pl.defaultMs / 1000)} value={it.durationMs ? it.durationMs / 1000 : ""} onChange={(e) => upd({ items: pl.items.map((x, k) => (k === i ? { ...x, durationMs: e.target.value ? Number(e.target.value) * 1000 : null } : x)) })} aria-label="Seconds" title="Seconds (blank = default)" />
                <button onClick={() => upd({ items: reorderItems(pl.items, i, i - 1) })} disabled={i === 0} aria-label="Move up">↑</button>
                <button onClick={() => upd({ items: reorderItems(pl.items, i, i + 1) })} disabled={i === pl.items.length - 1} aria-label="Move down">↓</button>
                <button onClick={() => upd({ items: pl.items.filter((_, k) => k !== i) })} aria-label="Remove">✕</button>
              </li>); })}
            {pl.items.length === 0 && <li className="empty">Empty — add media below.</li>}
          </ol>
          <h4>Add from the library ({lib.assets.length})</h4>
          <div className="row">
            <button onClick={() => add(lib.assets.filter((a) => pick.has(a.id)))} disabled={pick.size === 0} data-testid="pl-add-picked">Add {pick.size} selected</button>
            <button onClick={() => add(lib.assets.filter((a) => a.kind === "image" && !a.missing).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })))}>Add all photos</button>
            <button onClick={() => setPick(new Set())} disabled={pick.size === 0}>Clear</button>
          </div>
          <ul className="pl-lib">
            {lib.assets.map((a) => <li key={a.id} className={`${pick.has(a.id) ? "sel" : ""} ${a.missing ? "miss" : ""}`} onClick={() => setPick((p) => { const n = new Set(p); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); return n; })} onDoubleClick={() => add([a])} title={a.name}>
              {a.hasThumb ? <img src={thumbUrl(a.id)} alt={a.name} /> : <span className="ph">{a.kind === "video" ? "▶" : "▣"}</span>}<span className="nm">{a.name}</span></li>)}
          </ul>
        </>
      )}
    </div>
  );
}
