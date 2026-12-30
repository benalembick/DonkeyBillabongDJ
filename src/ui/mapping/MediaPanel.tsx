/** The app's existing Media Library (shared with VDJ Studio), shown as thumbnails to drag onto surfaces. */
import { useEffect, useState, useSyncExternalStore, type DragEvent } from "react";
import { thumbUrl } from "../../vdj/layers/mediaRuntime";
import type { MediaLibrary } from "../../vdj/layers/mediaLibrary";
import type { MediaAsset } from "../../vdj/layers/mediaTypes";

export const ASSET_DRAG = "application/x-dbdj-asset";

/** Import files dragged in from the desktop and return the library assets for them (including ones already there). */
export async function importDropped(library: MediaLibrary, e: DragEvent): Promise<MediaAsset[]> {
  const get = (globalThis as unknown as { dbdjDesktop?: { getPathForFile?: (f: File) => string } }).dbdjDesktop?.getPathForFile;
  if (!get) return [];
  const paths = [...e.dataTransfer.files].map((f) => { try { return get(f); } catch { return ""; } }).filter(Boolean);
  const r = await library.importDropped(paths);
  return r ? [...r.added, ...r.duplicates].map((a) => library.byId(a.id) ?? a) : [];
}

export function MediaPanel({ library, onUse, onReference }: { library: MediaLibrary; onUse: (a: MediaAsset) => void; onReference: (a: MediaAsset) => void }) {
  const lib = useSyncExternalStore(library.subscribe, library.getState);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => { void library.refresh(); }, [library]);
  const shown = lib.assets.filter((a) => a.name.toLowerCase().includes(search.toLowerCase()));
  const chosen = lib.assets.find((a) => a.id === picked) ?? null;
  return (
    <div className={over ? "pm-media over" : "pm-media"}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { setOver(false); if (!e.dataTransfer.files.length) return; e.preventDefault(); void importDropped(library, e); }}>
      <div className="pm-add">
        <button type="button" disabled={!lib.available || !!lib.busy} onClick={() => void library.import("files", false)}>Import files…</button>
        <button type="button" disabled={!lib.available || !!lib.busy} onClick={() => void library.import("folder", false)}>Import folder…</button>
      </div>
      <input className="pm-search" type="search" placeholder="Search media" aria-label="Search media" value={search} onChange={(e) => setSearch(e.target.value)} />
      {!lib.available && <p className="pm-note">Importing needs the desktop app.</p>}
      {(lib.busy || lib.message) && <p className="pm-note" role="status">{lib.busy ?? lib.message}</p>}
      <ul className="pm-thumbs">
        {shown.map((a) => (
          <li key={a.id}>
            <button type="button" className={picked === a.id ? "pm-thumb on" : "pm-thumb"} draggable={!a.missing && a.status !== "unsupported"} title={`${a.name}\n${a.width ?? "?"} × ${a.height ?? "?"}${a.duration ? ` · ${Math.round(a.duration)} s` : ""}${a.statusNote ? `\n${a.statusNote}` : ""}`}
              onDragStart={(e) => { e.dataTransfer.setData(ASSET_DRAG, a.id); e.dataTransfer.effectAllowed = "copy"; }} onClick={() => setPicked(a.id)} onDoubleClick={() => onUse(a)}>
              {a.hasThumb ? <img src={thumbUrl(a.id)} alt="" draggable={false} /> : <i>{a.status === "pending" ? "…" : "?"}</i>}
              <b>{a.kind === "video" ? "▶" : a.ext === ".gif" ? "GIF" : ""}</b>
              <span>{a.missing ? "⚠ " : ""}{a.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="pm-note">{lib.assets.length ? "Nothing matches." : "No media yet. Import pictures, videos or GIFs, or drag them in here."}</p>}
      {chosen && <div className="pm-add">
        <button type="button" disabled={chosen.missing} onClick={() => onUse(chosen)}>Use on surface</button>
        <button type="button" disabled={chosen.missing || chosen.kind !== "image"} title="Trace over this photo. It is never projected." onClick={() => onReference(chosen)}>Use as photo guide</button>
      </div>}
      <p className="pm-note">Drag a thumbnail onto a surface, or onto empty canvas for a new one.</p>
    </div>
  );
}
