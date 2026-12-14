/** Options popover for an open Smart Crate (the counterpart of CrateOptions for manual crates). */
import { useState } from "react";
import type { Collection } from "../../library/CollectionStore";
import { crateToM3U8, safePlaylistName } from "../../library/m3u8";
import { danglingIssues } from "../../library/query/smart";
import { useApp } from "../context";
import { useTrackIntelligenceState } from "../TrackIntelligence";
import { useCollections } from "../CollectionPanel";
import { Popover } from "./Popover";
import { refreshSmartCrates, useSmartResult } from "./smartHooks";

export function SmartOptions({ crate, onEdit, onDeleted }: { crate: Collection; onEdit: () => void; onDeleted?: () => void }) {
  const app = useApp(), state = useCollections();
  const result = useSmartResult(crate), intel = useTrackIntelligenceState();
  const dangling = danglingIssues(crate.smart!, (id) => intel.tags.some((t) => t.id === id), (id) => state.collections.some((c) => c.id === id) || app.playlists.get(id) !== undefined);
  const [name, setName] = useState(crate.name);
  const smart = crate.smart!, refs = result?.tracks.map((t) => t.ref) ?? [];
  const label = (ref: string) => app.library.getByRef(ref)?.title ?? ref;
  return (
    <Popover label={<>⚡ Smart Crate</>} title="Smart Crate options" align="right" className="crate-options" badge={crate.smartIssues?.length || dangling.length ? "!" : undefined}>
      {(close) => <div className="crate-options-panel">
        <div className="sc-hint">Membership is automatic: tracks join and leave as your metadata changes. Tracks can’t be added by hand — use “Always include” in a track’s menu instead.</div>
        {dangling.map((d, i) => <div key={i} className="sc-warn">⚠ {d.message}. That condition matches nothing until you edit it — the crate is never silently widened.</div>)}
        {crate.smartIssues?.length ? <div className="sc-warn">⚠ {crate.smartIssues[0].message}. Open the rules to repair them.</div> : null}
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== crate.name && app.collections.rename(crate.id, name)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></label>
        <div className="crate-options-row"><button className="primary" onClick={() => { onEdit(); close(); }}>Edit rules…</button><button title="Re-check relative-date rules and recount now" onClick={() => { refreshSmartCrates(); close(); }}>↻ Refresh</button></div>
        <div className="crate-options-row">
          <label className="crate-color" title="Colour">Colour <input type="color" value={crate.color ?? "#527dff"} onChange={(e) => app.collections.style(crate.id, e.target.value, crate.icon)} /></label>
          <button aria-pressed={crate.favorite} onClick={() => app.collections.favorite(crate.id, !crate.favorite)}>{crate.favorite ? "★ Favourite" : "☆ Favourite"}</button>
          <button aria-pressed={crate.pinned} onClick={() => app.collections.pin(crate.id, !crate.pinned)}>{crate.pinned ? "⌖ Pinned" : "Pin"}</button>
        </div>
        <label>Folder<select aria-label="Move to folder" value={crate.parentId ?? ""} onChange={(e) => app.collections.move(crate.id, e.target.value || null)}><option value="">Top level</option>{state.collections.filter((c) => c.kind === "folder").map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <div className="crate-options-row">
          <button disabled={!refs.length} title="A normal crate holding exactly these tracks, in this order. It won’t change afterwards." onClick={() => { app.collections.createCrate(`${crate.name} snapshot`, refs); close(); }}>Create static crate</button>
          <button disabled={!refs.length} onClick={() => { app.playlists.create(crate.name, refs); close(); }}>Convert to Playlist</button>
          <button disabled={!refs.length} onClick={() => void (async () => { const r = crateToM3U8(refs, (ref) => app.library.getByRef(ref) ?? undefined); const saved = await app.platform.saveTextFile(`${safePlaylistName(crate.name)}.m3u8`, r.text, "m3u8"); if (saved && r.missing.length) window.alert(`Exported with ${r.missing.length} unresolved track${r.missing.length === 1 ? "" : "s"}.`); })()}>Export M3U8…</button>
          <button onClick={() => { app.collections.duplicate(crate.id); close(); }}>Duplicate</button>
        </div>
        {(smart.includes.length > 0 || smart.excludes.length > 0) && <div className="sc-overrides"><b>Membership overrides</b>
          {smart.includes.map((r) => <div key={"i" + r}><span>＋ {label(r)}</span><button onClick={() => app.collections.setOverride(crate.id, [r], "none")}>Remove</button></div>)}
          {smart.excludes.map((r) => <div key={"e" + r}><span>⊘ {label(r)}</span><button onClick={() => app.collections.setOverride(crate.id, [r], "none")}>Remove</button></div>)}</div>}
        <button className="danger" onClick={() => { if (window.confirm(`Delete Smart Crate “${crate.name}”? Only the rules are deleted — tracks and audio files are untouched, and any Smart Crate that refers to it will show a warning.`)) { void app.collections.remove(crate.id); close(); onDeleted?.(); } }}>Delete Smart Crate…</button>
      </div>}
    </Popover>
  );
}
