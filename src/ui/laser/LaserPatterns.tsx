/** Laser Studio → Patterns: the catalogue (card grid / list), inspector and the virtual preview. Never touches DMX. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { LaserStudio } from "../../laser/LaserStudio";
import { categoriesOf, EMPTY_QUERY, filterPatterns, tagsOf, virtualPaths, type PatternQuery, type PatternSort, type PatternView } from "../../laser/patterns";
import { ACCURACY_LABELS, accuracyOf, DEFAULT_TRANSFORM, exceedsField, previewColours, previewControls, thumbnailDataUrl, transformPaths, type PreviewTransform } from "../../laser/preview";
import { VIRTUAL_CATALOGUE_ID } from "../../laser/patterns";
import { useApp } from "../context";

export function useLaserChange(s: LaserStudio): number {
  const [n, setN] = useState(0);
  useEffect(() => s.on("change", () => setN((x) => x + 1)), [s]);
  return n;
}

function PathsSvg({ paths, colour, size = 120 }: { paths: ReturnType<typeof virtualPaths>; colour: string; size?: number }) {
  const d = paths.map((p) => (p.pts.length ? `M${p.pts.map(([x, y]) => `${((x + 1) / 2) * 100} ${((1 - y) / 2) * 100}`).join("L")}${p.closed ? "Z" : ""}` : "")).join("");
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label="Virtual pattern preview">
      <rect width="100" height="100" fill="#0b0d12" />
      <path d={d} fill="none" stroke={colour} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Geometry is unknown for fixture slots: draw nothing (never invent a shape). */
function pathsFor(v: PatternView) {
  return v.entry.source === "virtual" ? virtualPaths(v.entry.id.replace(/^virtual\//, "")) : [];
}

export function LaserPatterns({ studio }: { studio: LaserStudio }) {
  useLaserChange(studio);
  const profiles = studio.profiles();
  const [cat, setCat] = useState<string>(VIRTUAL_CATALOGUE_ID);
  const [q, setQ] = useState<PatternQuery>(EMPTY_QUERY);
  const [sort, setSort] = useState<PatternSort>("id");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [sel, setSel] = useState<string | null>(null);
  const views = studio.views(cat);
  const shown = useMemo(() => filterPatterns(views, q, sort, studio.recent(cat)), [views, q, sort, cat, studio]);
  const current = views.find((v) => v.entry.id === sel) ?? null;
  return (
    <div className="ls-patterns">
      <div className="ls-toolbar">
        <label>
          Catalogue{" "}
          <select value={cat} onChange={(e) => { setCat(e.target.value); setSel(null); }}>
            <option value={VIRTUAL_CATALOGUE_ID}>Virtual patterns (illustrative)</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.model} — {p.mode.name} (25 unnamed slots)</option>)}
          </select>
        </label>
        <input type="search" placeholder="Search name, tag, category" value={q.text} onChange={(e) => setQ({ ...q, text: e.target.value })} aria-label="Search patterns" />
        <select value={q.category} onChange={(e) => setQ({ ...q, category: e.target.value })} aria-label="Category"><option value="">All categories</option>{categoriesOf(views).map((c) => <option key={c}>{c}</option>)}</select>
        <select value={q.tag} onChange={(e) => setQ({ ...q, tag: e.target.value })} aria-label="Tag"><option value="">All tags</option>{tagsOf(views).map((c) => <option key={c}>{c}</option>)}</select>
        <select value={sort} onChange={(e) => setSort(e.target.value as PatternSort)} aria-label="Sort"><option value="id">Sort: slot / id</option><option value="name">Name</option><option value="recent">Recent</option><option value="favourite">Favourites first</option><option value="category">Category</option></select>
        <label><input type="checkbox" checked={q.favouritesOnly} onChange={(e) => setQ({ ...q, favouritesOnly: e.target.checked })} /> Favourites</label>
        <button className={layout === "grid" ? "active" : ""} onClick={() => setLayout("grid")}>Cards</button>
        <button className={layout === "list" ? "active" : ""} onClick={() => setLayout("list")}>List</button>
        <button disabled={!studio.canUndo()} onClick={() => studio.undo()}>Undo</button>
        <button disabled={!studio.canRedo()} onClick={() => studio.redo()}>Redo</button>
      </div>
      {cat !== VIRTUAL_CATALOGUE_ID && <p className="ls-note">These 25 slots are named in the manual only as "pattern 1–25". Their shapes, DMX boundaries and behaviour are <b>unknown</b> — no picture is shown because none would be true. Name them from what you observe, under your own supervision, with the fixture's own controls.</p>}
      <div className="ls-cols">
        <div className={`ls-catalogue ls-${layout}`} role="list">
          {shown.length === 0 && <p className="hint">No patterns match.</p>}
          {shown.map((v) => (
            <div key={v.entry.id} role="listitem" tabIndex={0} className={`ls-card${sel === v.entry.id ? " active" : ""}`} onClick={() => { setSel(v.entry.id); studio.markViewed(cat, v.entry.id); }} onKeyDown={(e) => { if (e.key === "Enter") setSel(v.entry.id); }}>
              {v.meta.thumbnail ? <img src={v.meta.thumbnail} alt="" width={64} height={64} /> : v.entry.source === "virtual" ? <PathsSvg paths={pathsFor(v)} colour="#40ff70" size={64} /> : <div className="ls-unknown" aria-hidden="true">?</div>}
              <div><b>{v.displayName}</b><small>{v.meta.category || v.entry.category} · {v.geometry}</small></div>
              <button className="ls-fav" aria-label={v.meta.favourite ? "Remove favourite" : "Add favourite"} onClick={(e) => { e.stopPropagation(); studio.toggleFavourite(cat, v.entry.id); }}>{v.meta.favourite ? "★" : "☆"}</button>
            </div>
          ))}
        </div>
        <aside className="ls-inspector">{current ? <Inspector key={current.entry.id} studio={studio} cat={cat} view={current} /> : <p className="hint">Select a pattern to edit its name, tags and notes and to see the virtual preview.</p>}</aside>
      </div>
    </div>
  );
}

function Inspector({ studio, cat, view }: { studio: LaserStudio; cat: string; view: PatternView }) {
  const [tags, setTags] = useState(view.meta.tags.join(", "));
  const profile = view.entry.profileId ? studio.profile(view.entry.profileId) : null;
  const [obs, setObs] = useState({ identity: view.meta.observed?.identity ?? "", characteristics: view.meta.observed?.characteristics ?? "", limitations: view.meta.observed?.limitations ?? "" });
  const [msg, setMsg] = useState("");
  return (
    <div>
      <h3>{view.displayName}</h3>
      <p className="ls-note">{view.entry.description}</p>
      <label>Name<input value={view.meta.name} placeholder={view.entry.defaultName} maxLength={80} onChange={(e) => studio.updateMeta(cat, view.entry.id, { name: e.target.value })} /></label>
      <label>Category<input value={view.meta.category} placeholder={view.entry.category} maxLength={60} onChange={(e) => studio.updateMeta(cat, view.entry.id, { category: e.target.value })} /></label>
      <label>Tags (comma separated)<input value={tags} onChange={(e) => setTags(e.target.value)} onBlur={() => studio.updateMeta(cat, view.entry.id, { tags: tags.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 20) })} /></label>
      <label>Notes<textarea value={view.meta.notes} maxLength={2000} onChange={(e) => studio.updateMeta(cat, view.entry.id, { notes: e.target.value })} /></label>
      {view.entry.source === "fixture" && (
        <details>
          <summary>Record an observation (no output is sent from here)</summary>
          <label>What it looks like<input value={obs.identity} onChange={(e) => setObs({ ...obs, identity: e.target.value })} /></label>
          <label>Characteristics<textarea value={obs.characteristics} onChange={(e) => setObs({ ...obs, characteristics: e.target.value })} /></label>
          <label>Limitations<textarea value={obs.limitations} onChange={(e) => setObs({ ...obs, limitations: e.target.value })} /></label>
          <button onClick={() => setMsg(studio.recordObservation(cat, view.entry.id, { ...obs, supportedTransforms: "", verifiedOn: null }) ?? "Saved as an operator observation (not verified).")}>Save observation</button>
          {msg && <p role="status">{msg}</p>}
        </details>
      )}
      <Preview studio={studio} view={view} profile={profile} />
    </div>
  );
}

function Preview({ studio, view, profile }: { studio: LaserStudio; view: PatternView; profile: ReturnType<LaserStudio["profile"]> }) {
  const [t, setT] = useState<PreviewTransform>(DEFAULT_TRANSFORM);
  const [name, setName] = useState("");
  const { virtualStage } = useApp();
  const [stageMsg, setStageMsg] = useState("");
  const [spinning, setSpinning] = useState(false);
  const [phase, setPhase] = useState(0);
  const raf = useRef(0);
  useEffect(() => {
    if (!spinning) return;
    let last = performance.now();
    const step = (now: number) => {
      setPhase((p) => (p + ((now - last) / 1000) * 90 * (t.spin || 1)) % 360);
      last = now;
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [spinning, t.spin]);
  const controls = previewControls(view.entry, profile);
  const colours = view.entry.source === "virtual" ? [] : previewColours(profile);
  const en = (id: string) => controls.find((c) => c.id === id);
  const base = pathsFor(view);
  const shownPaths = transformPaths(base, t, spinning ? phase : 0);
  const accuracy = accuracyOf(view.entry, view.geometry);
  const set = (p: Partial<PreviewTransform>) => setT({ ...t, ...p });
  return (
    <div className="ls-preview">
      <h4>Virtual preview</h4>
      <p className="ls-banner" role="note">VIRTUAL PREVIEW — nothing is sent to any fixture. {ACCURACY_LABELS[accuracy]}.</p>
      {base.length ? <PathsSvg paths={shownPaths} colour={t.colour} size={200} /> : <div className="ls-unknown big">Geometry unknown — no preview is drawn for this slot.</div>}
      {exceedsField(shownPaths) && <p className="ls-note">Part of the shape is outside the virtual field (approximate).</p>}
      <div className="ls-controls">
        {([ ["rotation", "Rotation", -180, 180], ["posH", "Position H", -1, 1], ["posV", "Position V", -1, 1], ["size", "Size", 0.1, 1.5] ] as const).map(([k, label, lo, hi]) => (
          <label key={k} title={en(k === "posH" || k === "posV" ? "position" : k)?.note}>
            {label}
            <input type="range" min={lo} max={hi} step={0.01} value={t[k]} disabled={!en(k === "posH" || k === "posV" ? "position" : k)?.enabled} onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<PreviewTransform>)} />
          </label>
        ))}
        <label><input type="checkbox" checked={t.flipH} disabled={!en("flipH")?.enabled} onChange={(e) => set({ flipH: e.target.checked })} /> Flip horizontal</label>
        <label><input type="checkbox" checked={t.flipV} disabled={!en("flipV")?.enabled} onChange={(e) => set({ flipV: e.target.checked })} /> Flip vertical</label>
        <label><input type="checkbox" checked={spinning} disabled={!en("rotation")?.enabled} onChange={(e) => setSpinning(e.target.checked)} /> Animate rotation</label>
        {colours.length > 0 ? (
          <label>Colour<select value={t.colour} disabled={!en("colour")?.enabled} onChange={(e) => set({ colour: e.target.value })}>{colours.map((c) => <option key={c.id} value={c.hex} title={c.note}>{c.label}{c.note.includes("unverified") ? " (unverified)" : ""}</option>)}</select></label>
        ) : (
          <label>Colour<input type="color" value={t.colour} onChange={(e) => set({ colour: e.target.value })} /></label>
        )}
      </div>
      {controls.filter((c) => !c.enabled).map((c) => <p key={c.id} className="ls-note">{c.id}: {c.note}</p>)}
      <div className="ls-row">
        <button title="Shows a virtual laser beam on the Virtual Stage using its existing in-memory test look. Nothing is sent to any fixture." onClick={() => {
          const lasers = virtualStage.renderState().filter((f) => f.kind === "laser");
          if (!lasers.length) { setStageMsg("The Virtual Stage has no laser fixture. Add one on the Virtual Stage tab."); return; }
          for (const f of lasers) virtualStage.setTestLook(f.id, { enabled: true, intensity: 1, colour: t.colour });
          setStageMsg(`Showing a virtual beam on ${lasers.length} stage laser(s). Virtual only.`);
        }}>Preview on Virtual Stage</button>
        <button onClick={() => { for (const f of virtualStage.renderState().filter((x) => x.kind === "laser")) virtualStage.clearTestLook(f.id); setStageMsg("Stage previews cleared."); }}>Clear stage preview</button>
      </div>
      {stageMsg && <p role="status" className="ls-note">{stageMsg}</p>}
      <div className="ls-row">
        <input placeholder="Preview name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <button onClick={() => { studio.savePreview({ name, patternId: view.entry.id, profileId: view.entry.profileId, transform: t, accuracy }); setName(""); }}>Save preview</button>
        <button disabled={!base.length} onClick={() => studio.updateMeta(view.entry.profileId ?? VIRTUAL_CATALOGUE_ID, view.entry.id, { thumbnail: thumbnailDataUrl(shownPaths, t.colour) })}>Capture thumbnail</button>
      </div>
    </div>
  );
}
