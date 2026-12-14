import { useCallback, useEffect, useState } from "react";
import type { Collection } from "../library/CollectionStore";
import { useApp } from "./context";
import { useFrameStore } from "./hooks";
import { draggedRefs, TRACK_REFS } from "./PlaylistPanel";
import { crateToM3U8, safePlaylistName } from "../library/m3u8";
import { Popover } from "./library/Popover";
import { ExportPackageButton, ImportPackageButton } from "./package/PackageButton";
import { useSmartCounts } from "./library/smartHooks";

export function useCollections() {
  const { collections } = useApp();
  return useFrameStore(useCallback((cb) => collections.on("change", cb), [collections]), () => collections.getState());
}

export function CollectionActions({ refs, onDone }: { refs: string[]; onDone?: () => void }) {
  const { collections } = useApp(), state = useCollections();
  const [multiple,setMultiple]=useState<string[]>([]);
  const crates = state.collections.filter((c) => c.kind === "crate" && !c.smart).sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updatedAt - a.updatedAt);
  return <>
    <select aria-label="Add to Crate" value="" disabled={!refs.length || !state.loaded} onChange={(e) => {
      if (e.target.value === "__new") collections.createCrate("New Crate", refs);
      else collections.addTracks(e.target.value, refs);
      onDone?.();
    }}>
      <option value="" disabled>Add to Crate…</option>
      <option value="__new">Create Crate from Selection</option>
      {crates.map((c) => <option key={c.id} value={c.id}>{c.favorite ? "★ " : ""}{c.name}</option>)}
    </select>
    <details className="multi-crate-picker"><summary>Add to multiple crates…</summary><div>{crates.map((c)=><label key={c.id}><input type="checkbox" checked={multiple.includes(c.id)} onChange={()=>setMultiple((ids)=>ids.includes(c.id)?ids.filter(x=>x!==c.id):[...ids,c.id])}/>{c.name}</label>)}<button disabled={!refs.length||!multiple.length} onClick={()=>{for(const id of multiple)collections.addTracks(id,refs);setMultiple([]);onDone?.();}}>Add to {multiple.length} crate{multiple.length===1?"":"s"}</button></div></details>
    <button disabled={!refs.length} onClick={() => {
      const lines = refs.map((ref) => `${ref.split(/[\\/]/).pop()}: ${collections.containing(ref).map((c) => c.name).join(", ") || "No crates"}`);
      window.alert(lines.join("\n")); onDone?.();
    }}>Show Collection Membership</button>
  </>;
}

const NODE = "application/x-dbdj-collection";

export function CollectionNav({ selectedId, onOpen, onNewSmart, onEditSmart, onTemplates }: { selectedId: string | null; onOpen: (id: string) => void; onNewSmart?: () => void; onEditSmart?: (id: string) => void; onTemplates?: () => void }) {
  const app = useApp(), state = useCollections();
  const smartCounts = useSmartCounts();
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; c: Collection } | null>(null);
  const [drop, setDrop] = useState<{ id: string; zone: "before" | "after" | "into" } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem("dbdj.ui.collapsedCollections") ?? "[]")); } catch { return new Set(); } });
  const toggle = (id: string) => setCollapsed((old) => { const n = new Set(old); n.has(id) ? n.delete(id) : n.add(id); localStorage.setItem("dbdj.ui.collapsedCollections", JSON.stringify([...n])); return n; });
  const matches = (c: Collection) => !query || c.name.toLowerCase().includes(query.toLowerCase());
  useEffect(() => {
    if (!menu) return;
    const close = (e?: Event) => { if (e instanceof PointerEvent && e.target instanceof Element && e.target.closest(".collection-menu")) return; setMenu(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    window.addEventListener("pointerdown", close); window.addEventListener("keydown", key); window.addEventListener("blur", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", key); window.removeEventListener("blur", close); };
  }, [menu]);
  const create = (kind: "folder" | "crate", parentId: string | null = null) => {
    const c = kind === "folder" ? app.collections.createFolder("New Folder", parentId) : app.collections.createCrate("New Crate", [], parentId);
    if (parentId) setCollapsed((old) => { const n = new Set(old); n.delete(parentId); return n; });
    setRenaming(c.id); if (kind === "crate") onOpen(c.id);
  };
  /** Where a dragged crate/folder lands relative to a row: top/bottom of a row = before/after it, middle of a folder = into it. */
  const dropZone = (e: React.DragEvent<HTMLElement>, c: Collection): "before" | "after" | "into" => {
    const r = e.currentTarget.getBoundingClientRect(), y = (e.clientY - r.top) / Math.max(1, r.height);
    if (c.kind === "folder") return y < 0.28 ? "before" : y > 0.72 ? "after" : "into";
    return y < 0.5 ? "before" : "after";
  };
  const dropNode = (node: string, target: Collection, zone: "before" | "after" | "into") => {
    if (zone === "into") { app.collections.move(node, target.id); setCollapsed((old) => { const n = new Set(old); n.delete(target.id); return n; }); return; }
    const siblings = app.collections.children(target.parentId).filter((x) => x.id !== node), at = siblings.findIndex((x) => x.id === target.id);
    if (at >= 0) app.collections.move(node, target.parentId, zone === "before" ? at : at + 1);
  };
  const render = (parentId: string | null, depth = 0): React.ReactNode => app.collections.children(parentId).map((c) => {
    const children = c.kind === "folder" ? app.collections.children(c.id) : [];
    if (query && !matches(c) && !children.some(matches)) return null;
    const label = <>
      <span className="ct-main"><span className="ct-icon" style={c.color ? { color: c.color } : undefined} aria-hidden>{c.kind === "folder" ? (collapsed.has(c.id) ? "▸" : "▾") : (c.icon || (c.smart ? "⚡" : "▣"))}</span>{c.pinned ? <span className="ct-flag" title="Pinned" aria-label="Pinned">⌖</span> : null}{c.favorite ? <span className="ct-flag" title="Favourite" aria-label="Favourite">★</span> : null}<span className="ct-name">{c.name}</span></span>
      <span className="count" title={c.smart ? "Matching tracks — updated automatically" : undefined}>{c.smart ? smartCounts.get(c.id) ?? "…" : c.kind === "crate" ? c.refs.length : children.length}</span>
    </>;
    return <div key={c.id} className="collection-node">
      {renaming === c.id
        ? <form className="ct-rename" style={{ paddingLeft: 8 + depth * 14 }} onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get("name"); if (typeof v === "string") app.collections.rename(c.id, v); setRenaming(null); }}>
            <input name="name" autoFocus aria-label={`Rename ${c.name}`} defaultValue={c.name} onFocus={(e) => e.currentTarget.select()} onBlur={(e) => { app.collections.rename(c.id, e.currentTarget.value); setRenaming(null); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setRenaming(null); } }} />
          </form>
        : <button role="treeitem" aria-level={depth + 1} aria-selected={selectedId === c.id} aria-expanded={c.kind === "folder" ? !collapsed.has(c.id) : undefined} tabIndex={selectedId === c.id || (!selectedId && depth === 0) ? 0 : -1} className={`${selectedId === c.id ? "active" : ""}${c.smart ? " smart" : ""}${drop?.id === c.id ? ` drop-${drop.zone}` : ""}`} style={{ paddingLeft: 8 + depth * 14 }} draggable
            title={`${c.smart ? "Smart Crate (membership is automatic): " : ""}${c.name}${c.description ? ` — ${c.description}` : ""}${c.smartIssues?.length ? " — its rules need attention" : ""}`}
            onDragStart={(e) => { e.dataTransfer.setData(NODE, c.id); e.dataTransfer.effectAllowed = "move"; }}
            onDragEnd={() => setDrop(null)}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop((d) => d?.id === c.id ? null : d); }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(NODE)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; const z = dropZone(e, c); setDrop((d) => d?.id === c.id && d.zone === z ? d : { id: c.id, zone: z }); }
              else if (!c.smart && c.kind === "crate" && e.dataTransfer.types.includes(TRACK_REFS)) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault(); setDrop(null);
              const node = e.dataTransfer.getData(NODE);
              if (node) { if (node !== c.id) dropNode(node, c, dropZone(e, c)); }
              else if (c.kind === "crate" && !c.smart) app.collections.addTracks(c.id, draggedRefs(e.dataTransfer));
            }}
            onClick={() => c.kind === "folder" ? toggle(c.id) : onOpen(c.id)}
            onKeyDown={(e) => {
              const tree = e.currentTarget.closest("[role=tree]"), items = tree ? [...tree.querySelectorAll<HTMLButtonElement>("[role=treeitem]")] : [], at = items.indexOf(e.currentTarget);
              if (e.key === "ArrowDown") { e.preventDefault(); items[Math.min(items.length - 1, at + 1)]?.focus(); }
              else if (e.key === "ArrowUp") { e.preventDefault(); items[Math.max(0, at - 1)]?.focus(); }
              else if (e.key === "ArrowRight" && c.kind === "folder" && collapsed.has(c.id)) { e.preventDefault(); toggle(c.id); }
              else if (e.key === "ArrowLeft" && c.kind === "folder" && !collapsed.has(c.id)) { e.preventDefault(); toggle(c.id); }
              else if (e.key === "F2") { e.preventDefault(); setRenaming(c.id); }
              else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left + 24, y: r.bottom, c }); }
            }}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, c }); }}>
            {label}
          </button>}
      {c.kind === "folder" && !collapsed.has(c.id) && render(c.id, depth + 1)}
    </div>;
  });
  const act = (fn: () => void) => () => { setMenu(null); fn(); };
  return <div className="collection-tree" role="tree" aria-label="Crates and folders"
    onDragOver={(e) => { if (e.target === e.currentTarget && e.dataTransfer.types.includes(NODE)) e.preventDefault(); }}
    onDrop={(e) => { if (e.target !== e.currentTarget) return; const node = e.dataTransfer.getData(NODE); if (node) { e.preventDefault(); app.collections.move(node, null); } }}>
    <input aria-label="Search collections" placeholder="Find crate…" value={query} onChange={(e) => setQuery(e.target.value)} />
    <div className="collection-tree-actions"><button title="Create folder" onClick={() => create("folder")}>+ Folder</button><button title="Create crate" onClick={() => create("crate")}>+ Crate</button></div>
    {onNewSmart && <div className="collection-tree-actions"><button title="Create a Smart Crate whose tracks are chosen automatically by rules" onClick={onNewSmart}>⚡ Smart Crate</button>{onTemplates && <button title="Start from a ready-made Smart Crate" onClick={onTemplates}>Templates…</button>}</div>}
    <div className="collection-tree-actions"><ImportPackageButton /></div>
    {state.loaded && !state.collections.length && <p className="hint">Create a crate, then drag tracks onto it. Audio files stay exactly where they are.</p>}
    {render(null)}
    {menu && <div className="collection-menu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 190), top: Math.min(menu.y, window.innerHeight - 220) }}>
      <button role="menuitem" onClick={act(() => setRenaming(menu.c.id))}>Rename <kbd>F2</kbd></button>
      {menu.c.kind === "folder" && <><button role="menuitem" onClick={act(() => create("crate", menu.c.id))}>New crate inside</button><button role="menuitem" onClick={act(() => create("folder", menu.c.id))}>New subfolder</button></>}
      {menu.c.smart && <button role="menuitem" onClick={act(() => onEditSmart?.(menu.c.id))}>Edit rules…</button>}
      {menu.c.kind === "crate" && <button role="menuitem" onClick={act(() => app.collections.duplicate(menu.c.id))}>Duplicate</button>}
      <span onClick={() => setMenu(null)}><ExportPackageButton items={[{ kind: "collection", id: menu.c.id }]} className="collection-menu-item" label="Export package…" /></span>
      <button role="menuitem" onClick={act(() => app.collections.favorite(menu.c.id, !menu.c.favorite))}>{menu.c.favorite ? "Remove from favourites" : "Add to favourites"}</button>
      <button role="menuitem" onClick={act(() => app.collections.pin(menu.c.id, !menu.c.pinned))}>{menu.c.pinned ? "Unpin" : "Pin"}</button>
      {menu.c.parentId && <button role="menuitem" onClick={act(() => app.collections.move(menu.c.id, null))}>Move to top level</button>}
      <button role="menuitem" className="danger" onClick={act(() => { if (window.confirm(`Delete ${menu.c.kind} “${menu.c.name}”?${menu.c.kind === "folder" ? " Everything inside it is removed too." : ""} Tracks and audio files are never deleted.`)) void app.collections.remove(menu.c.id); })}>Delete…</button>
    </div>}
  </div>;
}

/** Crate options popover, shown on the track browser's title line while a crate is open. */
export function CrateOptions({ crate, selectedRefs, onDeleted }: { crate: Collection; selectedRefs: string[]; onDeleted?: () => void }) {
  const app = useApp(), state = useCollections();
  const [name, setName] = useState(crate.name);
  const [description, setDescription] = useState(crate.description);
  useEffect(() => { setName(crate.name); setDescription(crate.description); }, [crate.id, crate.name, crate.description]);
  const others = state.collections.filter((c) => c.kind === "crate" && !c.smart && c.id !== crate.id);
  return <Popover label={<>⚙ Crate</>} title="Crate options" align="right" className="crate-options">
    {(close) => <div className="crate-options-panel">
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== crate.name && app.collections.rename(crate.id, name)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></label>
      <label>Description<textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} onBlur={() => description !== crate.description && app.collections.describe(crate.id, description)} /></label>
      <div className="crate-options-row">
        <label className="crate-color" title="Crate colour">Colour <input type="color" value={crate.color ?? "#527dff"} onChange={(e) => app.collections.style(crate.id, e.target.value, crate.icon)} /></label>
        <label>Icon <select aria-label="Crate icon" value={crate.icon ?? "▣"} onChange={(e) => app.collections.style(crate.id, crate.color, e.target.value)}>{["▣", "♫", "★", "⚡", "♥", "◆"].map((i) => <option key={i}>{i}</option>)}</select></label>
      </div>
      <div className="crate-options-row">
        <button aria-pressed={crate.favorite} onClick={() => app.collections.favorite(crate.id, !crate.favorite)}>{crate.favorite ? "★ Favourite" : "☆ Favourite"}</button>
        <button aria-pressed={crate.pinned} onClick={() => app.collections.pin(crate.id, !crate.pinned)}>{crate.pinned ? "⌖ Pinned" : "Pin"}</button>
        <button onClick={() => { app.collections.duplicate(crate.id); close(); }}>Duplicate</button>
      </div>
      <label>Folder<select aria-label="Move crate to folder" value={crate.parentId ?? ""} onChange={(e) => app.collections.move(crate.id, e.target.value || null)}><option value="">Top level</option>{state.collections.filter((c) => c.kind === "folder").map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Selected tracks ({selectedRefs.length})<select aria-label="Copy or move selected tracks" value="" disabled={!selectedRefs.length || !others.length} onChange={(e) => { const [mode, to] = e.target.value.split(":"); if (mode === "copy") app.collections.copyTracks(crate.id, to, selectedRefs); else if (mode === "move") app.collections.moveTracks(crate.id, to, selectedRefs); close(); }}><option value="">Copy or move to…</option>{others.flatMap((c) => [<option key={`copy-${c.id}`} value={`copy:${c.id}`}>Copy to {c.name}</option>, <option key={`move-${c.id}`} value={`move:${c.id}`}>Move to {c.name}</option>])}</select></label>
      <div className="crate-options-row">
        <button onClick={() => { app.playlists.create(crate.name, crate.refs); close(); }}>Convert to Playlist</button>
        <button onClick={() => void (async () => { const result = crateToM3U8(crate.refs, (ref) => app.library.getByRef(ref) ?? undefined); const saved = await app.platform.saveTextFile(`${safePlaylistName(crate.name)}.m3u8`, result.text, "m3u8"); if (saved && result.missing.length) window.alert(`Exported with ${result.missing.length} missing or unavailable track(s) skipped.`); })()}>Export M3U8</button>
      </div>
      <button onClick={() => { const q = app.autoDJ.getState(); app.collections.addTracks(crate.id, [q.current, ...q.upcoming].filter((r): r is string => !!r)); close(); }} title="Copies the current Auto DJ queue into this crate; the queue itself is not changed">Add the Auto DJ queue to this crate</button>
      <button className="danger" onClick={() => { if (window.confirm(`Delete crate “${crate.name}”? Tracks and audio files will not be deleted.`)) { void app.collections.remove(crate.id); close(); onDeleted?.(); } }}>Delete crate…</button>
    </div>}
  </Popover>;
}
