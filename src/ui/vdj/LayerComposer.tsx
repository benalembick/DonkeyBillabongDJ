/** VML: Layer Composer panel (layer stack, inspector, Media Library, scenes). The composition preview is the stage overlay in VdjStudioWorkspace. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { TRANSITIONS, TRANSITION_LABELS } from "../../vdj/layers/transitions";
import { PlaylistPanel } from "./PlaylistPanel";
import { Sec } from "./StudioSection";
import { ChromaInspector, ImgMaskInspector, ShapeInspector, SvgImport, TextInspector, TitleTemplates, VideoScrub } from "./StudioInspector";
import { newPlaylist } from "../../vdj/layers/playlists";
import type { LayerStudio } from "../../vdj/layers/LayerStudio";
import { mediaUrl, thumbUrl } from "../../vdj/layers/mediaRuntime";
import { FILTERS, FILTER_LABELS } from "../../vdj/layers/filters";
import type { MediaAsset } from "../../vdj/layers/mediaTypes";
import {
  ANCHORS, ASPECTS, BLEND_LABELS, BLEND_MODES, EFFECTS, FITS, KIND_ICONS, KIND_LABELS, LAYER_KINDS, REACT_SOURCES, REACT_TARGETS, TARGET_RANGE, MAX_LAYERS, PLACEMENTS, PLACEMENT_LABELS,
  type AspectId, type Layer, type ReactiveMapping,
} from "../../vdj/layers/types";
import { openOnlineMedia } from "../media-studio/shared";

const PLACE_LIST = PLACEMENTS.map((id) => ({ id, label: PLACEMENT_LABELS[id] }));

function useLS(s: LayerStudio) { return useSyncExternalStore(s.subscribe, s.getState); }
function useLib(s: LayerStudio) { return useSyncExternalStore(s.media.subscribe, s.media.getState); }

function Num({ label, value, min, max, step, onChange, unit }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; unit?: string }) {
  return (
    <label className="vml-num"><span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
      <output>{Number.isInteger(step) ? value : value.toFixed(2)}{unit ?? ""}</output>
    </label>
  );
}

export function LayerComposer({ studio, initialSub = "layers" }: { studio: LayerStudio; initialSub?: "layers" | "media" | "playlists" | "scenes" }) {
  const st = useLS(studio);
  const lib = useLib(studio);
  const [sub, setSub] = useState<"layers" | "media" | "playlists" | "scenes">(initialSub);
  useEffect(() => { void studio.init(); }, [studio]);
  const sel = studio.selectedLayer();
  return (
    <div className="vml" data-testid="vml-root" tabIndex={-1} onKeyDown={(e) => {
      const tg = e.target as HTMLElement; if (tg.closest("input,select,textarea") && !(tg as HTMLInputElement).type?.match(/range|checkbox/)) return;
      const id = st.selectedId; const k = e.key.toLowerCase(); const mod = e.ctrlKey || e.metaKey;
      if (mod && k === "z") { e.preventDefault(); if (e.shiftKey) studio.redoEdit(); else studio.undoEdit(); }
      else if (mod && k === "y") { e.preventDefault(); studio.redoEdit(); }
      else if (mod && k === "c" && id) { e.preventDefault(); studio.copyLayer(id); }
      else if (mod && k === "v") { e.preventDefault(); studio.pasteLayer(); }
      else if (mod && k === "d" && id) { e.preventDefault(); studio.duplicateLayer(id); }
      else if (k === "delete" && id && tg.tagName !== "INPUT") { e.preventDefault(); studio.removeLayer(id); }
      else if (id && tg.tagName !== "INPUT" && ["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(k)) { e.preventDefault(); const s = e.shiftKey ? 0.05 : 0.005; studio.nudge(id, k === "arrowleft" ? -s : k === "arrowright" ? s : 0, k === "arrowup" ? -s : k === "arrowdown" ? s : 0); }
    }}>
      <div className="vml-bar">
        <input className="vml-name" value={st.comp.name} onChange={(e) => studio.setCompName(e.target.value)} aria-label="Composition name" />
        <select value={st.comp.aspect} onChange={(e) => studio.setAspect(e.target.value as AspectId)} aria-label="Aspect ratio" title="Composition aspect ratio (the output keeps this shape, letterboxed)">
          {Object.keys(ASPECTS).map((a) => <option key={a}>{a}</option>)}
        </select>
        <button onClick={() => studio.undoEdit()} disabled={!st.canUndo} title="Undo">↶</button>
        <button onClick={() => studio.redoEdit()} disabled={!st.canRedo} title="Redo">↷</button>
        <span className={`vml-guard ${st.guard && st.guard.limited !== "none" ? "act" : ""}`} data-testid="vml-guard" role="status" title="The final composite is checked for brightness, flash rate and brightness change; it is only ever dimmed.">
          {!st.compositorActive ? "Visualiser only" : st.guard && st.guard.limited !== "none" ? `Safety limiting (${st.safetyDetail || st.guard.limited})` : "Safety OK"}
        </span>
      </div>
      {st.message && <p className="vml-msg" role="status">{st.message}</p>}
      {st.audienceBlocked && <p className="vml-msg warn">{st.audienceBlocked}</p>}
      {st.missing.length > 0 && <p className="vml-msg warn" data-testid="vml-missing">{st.missing.length} media item(s) used here are missing — they are skipped. Open Media to relink.</p>}
      <nav className="vdj-subtabs" role="tablist">
        {(["layers", "media", "playlists", "scenes"] as const).map((t) => <button key={t} role="tab" aria-selected={sub === t} className={sub === t ? "on" : ""} onClick={() => setSub(t)} data-testid={`vml-tab-${t}`}><span className="i" aria-hidden>{t === "layers" ? "☰" : t === "media" ? "▣" : t === "playlists" ? "≡" : "▤"}</span>{t === "layers" ? "Layers" : t === "media" ? `Media (${lib.assets.length})` : t === "playlists" ? `Playlists (${st.playlists.length})` : `Scenes (${st.scenes.length})`}</button>)}
      </nav>
      {sub === "layers" && <LayersPanel studio={studio} sel={sel} />}
      {sub === "media" && <MediaPanel studio={studio} />}
      {sub === "playlists" && <PlaylistPanel studio={studio} />}
      {sub === "scenes" && <ScenesPanel studio={studio} />}
    </div>
  );
}

function LayersPanel({ studio, sel }: { studio: LayerStudio; sel: Layer | null }) {
  const st = useLS(studio);
  const [dragId, setDragId] = useState<string | null>(null);
  const [multi, setMulti] = useState<string[]>([]);
  // Show top-most first (the document stores bottom → top).
  const rows: { l: Layer; depth: number }[] = [];
  const walk = (ls: Layer[], depth: number) => { for (let i = ls.length - 1; i >= 0; i--) { rows.push({ l: ls[i], depth }); if (ls[i].kind === "group") walk((ls[i] as Extract<Layer, { kind: "group" }>).children, depth + 1); } };
  walk(st.comp.layers, 0);
  const total = rows.length;
  return (
    <div className="vml-layers">
      <Sec id="stack" icon="☰" title="Layer stack" count={total} hint={`of ${MAX_LAYERS}`}>
      <div className="vml-add">
        <select aria-label="Add layer" value="" onChange={(e) => { if (e.target.value) { studio.addLayer(e.target.value as never); } e.target.value = ""; }} data-testid="vml-add">
          <option value="">+ Add layer…</option>
          {LAYER_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </select>
        <TitleTemplates studio={studio} /><SvgImport studio={studio} />
        <button onClick={() => (multi.length > 1 ? studio.group(multi) : studio.groupSelection())} disabled={!multi.length && !st.selectedId} title="Group the checked layers (or the selected ones). Ctrl+G">Group</button>
        </div>
      <ul className="vml-stack" data-testid="vml-stack">
        {rows.map(({ l, depth }, i) => (
          <li key={l.id} className={`${l.id === st.selectedId ? "sel" : ""} ${l.visible ? "" : "hid"}`} style={{ paddingLeft: 6 + depth * 14 }} draggable={depth === 0}
            onDragStart={() => setDragId(l.id)} onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragId && dragId !== l.id && depth === 0) { const idx = st.comp.layers.findIndex((x) => x.id === l.id); studio.moveLayer(dragId, idx); } setDragId(null); }}
            onClick={() => studio.select(l.id)} data-testid="vml-layer" data-kind={l.kind}>
            <input type="checkbox" checked={multi.includes(l.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => setMulti(e.target.checked ? [...multi, l.id] : multi.filter((x) => x !== l.id))} aria-label={`Select ${l.name} for grouping`} />
            <span className="ic">{KIND_ICONS[l.kind]}</span>
            <span className="nm">{l.name}</span>
            <button onClick={(e) => { e.stopPropagation(); studio.toggleVisible(l.id); }} aria-pressed={l.visible} title={l.visible ? "Hide" : "Show"} data-testid="vml-vis">{l.visible ? "👁" : "–"}</button>
            <button onClick={(e) => { e.stopPropagation(); studio.toggleLock(l.id); }} aria-pressed={l.locked} title={l.locked ? "Unlock" : "Lock"}>{l.locked ? "🔒" : "🔓"}</button>
            <button onClick={(e) => { e.stopPropagation(); if (i > 0 && depth === 0) { const idx = st.comp.layers.findIndex((x) => x.id === l.id); studio.moveLayer(l.id, idx + 1); } }} title="Move up" disabled={depth !== 0}>▲</button>
            <button onClick={(e) => { e.stopPropagation(); const idx = st.comp.layers.findIndex((x) => x.id === l.id); studio.moveLayer(l.id, idx - 1); }} title="Move down" disabled={depth !== 0}>▼</button>
          </li>
        ))}
        {rows.length === 0 && <li className="empty">No layers. The visualiser plays on its own until you add one.</li>}
      </ul>
      </Sec>
      {sel ? <Inspector studio={studio} layer={sel} /> : <p className="vml-hint">Select a layer to edit it.</p>}
    </div>
  );
}

function Inspector({ studio, layer: l }: { studio: LayerStudio; layer: Layer }) {
  const lib = useLib(studio);
  const u = (p: Record<string, unknown>) => studio.update(l.id, p as never);
  const t = (p: Record<string, unknown>) => studio.update(l.id, { transform: { ...l.transform, ...p } } as never);
  const assets = lib.assets.filter((a) => (l.kind === "image" ? a.kind === "image" : l.kind === "video" ? a.kind === "video" : false));
  const setMap = (i: number, p: Partial<ReactiveMapping>) => u({ reactive: l.reactive.map((m, j) => (j === i ? { ...m, ...p } : m)) });
  const hasContent = l.kind !== "visualiser" && l.kind !== "group";
  return (
    <div className="vml-insp" data-testid="vml-inspector">
      <div className="row">
        <input value={l.name} onChange={(e) => studio.rename(l.id, e.target.value)} aria-label="Layer name" />
        <button onClick={() => studio.duplicateLayer(l.id)} title="Duplicate">⧉</button>
        {l.kind === "group" && <button onClick={() => studio.ungroup(l.id)}>Ungroup</button>}
        <button onClick={() => studio.removeLayer(l.id)} title="Delete" data-testid="vml-delete">🗑</button>
      </div>
      <div className="row vml-tools" data-testid="vml-tools">
        <button onClick={() => studio.copyLayer(l.id)} title="Copy layer (Ctrl+C)">Copy</button>
        <button onClick={() => studio.pasteLayer()} title="Paste layer (Ctrl+V)" data-testid="vml-paste">Paste</button>
        <button onClick={() => studio.copyStyle(l.id)} title="Copy opacity, blend, filter and effects">Copy style</button>
        <button onClick={() => studio.pasteStyle(l.id)} title="Paste style onto this layer">Paste style</button>
      </div>

      {hasContent && (
        <Sec id="insp-content" icon={KIND_ICONS[l.kind]} title={`${KIND_LABELS[l.kind]} content`}>
          {l.kind === "solid" && <label className="vml-sel"><span>Colour</span><input type="color" value={l.color} onChange={(e) => u({ color: e.target.value })} /></label>}
          {l.kind === "gradient" && (<>
            <label className="vml-sel"><span>From</span><input type="color" value={l.from} onChange={(e) => u({ from: e.target.value })} /></label>
            <label className="vml-sel"><span>To</span><input type="color" value={l.to} onChange={(e) => u({ to: e.target.value })} /></label>
            <Num label="Angle" value={l.angle} min={0} max={360} step={1} onChange={(v) => u({ angle: v })} unit="°" />
          </>)}
          {l.kind === "text" && <TextInspector studio={studio} l={l} u={u} />}
          {l.kind === "shape" && <ShapeInspector l={l} u={u} />}
          {l.kind === "effect" && (<>
            <label className="vml-sel"><span>Effect</span><select value={l.effect} onChange={(e) => u({ effect: e.target.value })}>{EFFECTS.map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className="vml-sel"><span>Colour</span><input type="color" value={l.color} onChange={(e) => u({ color: e.target.value })} /></label>
            <Num label="Intensity" value={l.intensity} min={0} max={1} step={0.01} onChange={(v) => u({ intensity: v })} />
          </>)}
          {(l.kind === "image" || l.kind === "video") && (<>
            <MediaPicker studio={studio} layerId={l.id} kind={l.kind} assetId={l.assetId ?? null} assets={assets} />
            <label className="vml-sel"><span>Fit</span><select value={l.fit} onChange={(e) => u({ fit: e.target.value })}>{FITS.map((f) => <option key={f}>{f}</option>)}</select></label>
            {(["l", "t", "r", "b"] as const).map((k) => <Num key={k} label={`Crop ${k.toUpperCase()}`} value={l.crop[k]} min={0} max={0.9} step={0.01} onChange={(v) => u({ crop: { ...l.crop, [k]: v } })} />)}
          </>)}
          {l.kind === "slideshow" && (
            <div className="vml-video" data-testid="vml-slideshow">
              <p className="vml-hint">{l.items.length} item(s). Edit the list in the Playlists tab and use “Show as layer” to refresh.</p>
              <div className="row">
                <button onClick={() => studio.slideCommand(l.id, "prev")} aria-label="Previous slide">⏮</button>
                <button onClick={() => studio.slideCommand(l.id, l.playing ? "pause" : "play")}>{l.playing ? "Pause" : "Play"}</button>
                <button onClick={() => studio.slideCommand(l.id, "next")} aria-label="Next slide" data-testid="vml-slide-next">⏭</button>
                <button onClick={() => studio.slideCommand(l.id, "restart")}>Restart</button>
                <label className="vml-chk"><input type="checkbox" checked={l.repeat} onChange={(e) => u({ repeat: e.target.checked })} /> Repeat</label>
              </div>
              <Num label="Default time" value={l.defaultMs / 1000} min={1} max={120} step={1} onChange={(v) => u({ defaultMs: v * 1000 })} unit="s" />
              <Num label="Crossfade" value={l.crossMs} min={0} max={3000} step={100} onChange={(v) => u({ crossMs: v })} unit="ms" />
              <Num label="Gentle zoom" value={l.zoom} min={0} max={0.3} step={0.01} onChange={(v) => u({ zoom: v })} />
              <label className="vml-sel"><span>Fit</span><select value={l.fit} onChange={(e) => u({ fit: e.target.value })}>{FITS.map((f) => <option key={f}>{f}</option>)}</select></label>
            </div>
          )}
          {l.kind === "video" && (
            <div className="vml-video" data-testid="vml-video">
              <div className="row">
                <button onClick={() => studio.videoCommand(l.id, l.playing ? "pause" : "play")} data-testid="vml-vplay">{l.playing ? "Pause" : "Play"}</button>
                <button onClick={() => studio.videoCommand(l.id, "stop")}>Stop</button>
                <button onClick={() => studio.videoCommand(l.id, "restart")}>Restart</button>
                <label className="vml-chk"><input type="checkbox" checked={l.loop} onChange={(e) => u({ loop: e.target.checked })} /> Loop</label>
              </div>
              <VideoScrub studio={studio} l={l} u={u} />
              <Num label="Speed" value={l.speed} min={0.25} max={2} step={0.05} onChange={(v) => u({ speed: v })} unit="×" />
              <Num label="In" value={l.inPoint} min={0} max={600} step={0.5} onChange={(v) => u({ inPoint: v })} unit="s" />
              <label className="vml-sel"><span>Out (s)</span><input type="number" min={0} step={0.5} value={l.outPoint ?? ""} placeholder="end" onChange={(e) => u({ outPoint: e.target.value === "" ? null : Number(e.target.value) })} /></label>
              <p className="vml-hint">Video is always muted and never enters the DJ audio path.</p>
            </div>
          )}
        </Sec>
      )}

      {l.kind !== "visualiser" && (
        <Sec id="insp-pos" icon="⤢" title="Position & size" defaultOpen={l.kind !== "group"}>
          <div className="vml-place">{PLACE_LIST.map((p) => <button key={p.id} onClick={() => studio.placeLayer(l.id, p.id)} data-testid={`vml-place-${p.id}`}>{p.label}</button>)}</div>
          <Num label="X" value={l.transform.x} min={-0.5} max={1.5} step={0.01} onChange={(v) => t({ x: v })} />
          <Num label="Y" value={l.transform.y} min={-0.5} max={1.5} step={0.01} onChange={(v) => t({ y: v })} />
          <Num label="Scale" value={l.transform.scale} min={0.02} max={6} step={0.01} onChange={(v) => t({ scale: v })} unit="×" />
          <Num label="Rotate" value={l.transform.rotation} min={-360} max={360} step={1} onChange={(v) => t({ rotation: v })} unit="°" />
          <Num label="Stretch X" value={l.transform.sx ?? 1} min={0.1} max={4} step={0.01} onChange={(v) => t({ sx: v })} unit="×" />
          <Num label="Stretch Y" value={l.transform.sy ?? 1} min={0.1} max={4} step={0.01} onChange={(v) => t({ sy: v })} unit="×" />
          <label className="vml-sel"><span>Anchor</span><select value={l.transform.anchor} onChange={(e) => t({ anchor: e.target.value })}>{ANCHORS.map((a) => <option key={a}>{a}</option>)}</select></label>
          <div className="row vml-align" data-testid="vml-align">
            {([["left", "⇤"], ["hcenter", "↔"], ["right", "⇥"], ["top", "⤒"], ["vmiddle", "↕"], ["bottom", "⤓"]] as const).map(([k, g]) => <button key={k} onClick={() => studio.alignLayer(l.id, k)} title={`Align ${k}`} aria-label={`Align ${k}`}>{g}</button>)}
            <button onClick={() => studio.snapLayer(l.id)} title="Snap position to the grid / centre lines">Snap</button>
            <button onClick={() => studio.resetTransform(l.id)} title="Reset position, scale and rotation">Reset</button>
          </div>
        </Sec>
      )}

      <Sec id="insp-look" icon="◐" title="Look" hint="opacity · filter · blend">
        <Num label="Opacity" value={l.opacity} min={0} max={1} step={0.01} onChange={(v) => u({ opacity: v })} />
        <label className="vml-sel"><span>Filter</span><select value={l.filter.id} onChange={(e) => u({ filter: { ...l.filter, id: e.target.value } })} data-testid="vml-filter" aria-label="Filter">{FILTERS.map((f) => <option key={f} value={f}>{FILTER_LABELS[f]}</option>)}</select></label>
        {l.filter.id !== "none" && <Num label="Strength" value={l.filter.amount} min={0} max={1} step={0.05} onChange={(v) => u({ filter: { ...l.filter, amount: v } })} />}
        <label className="vml-sel"><span>Blend</span><select value={l.blend} onChange={(e) => u({ blend: e.target.value })}>{BLEND_MODES.map((b) => <option key={b} value={b}>{BLEND_LABELS[b]}</option>)}</select></label>
      </Sec>

      {l.kind !== "group" && (
        <Sec id="insp-fx" icon="✦" title="Effects & mask" defaultOpen={false} testid="vml-fx">
          <Num label="Brightness" value={l.fx.brightness} min={0.4} max={1.2} step={0.01} onChange={(v) => u({ fx: { ...l.fx, brightness: v } })} />
          <Num label="Contrast" value={l.fx.contrast} min={0.5} max={1.6} step={0.01} onChange={(v) => u({ fx: { ...l.fx, contrast: v } })} />
          <Num label="Saturation" value={l.fx.saturation} min={0} max={2} step={0.01} onChange={(v) => u({ fx: { ...l.fx, saturation: v } })} />
          <Num label="Blur" value={l.fx.blur} min={0} max={0.05} step={0.002} onChange={(v) => u({ fx: { ...l.fx, blur: v } })} />
          <label className="vml-sel"><span>Tint</span><input type="color" value={l.fx.tint} onChange={(e) => u({ fx: { ...l.fx, tint: e.target.value } })} aria-label="Tint colour" /></label>
          <Num label="Tint amount" value={l.fx.tintAmount} min={0} max={1} step={0.01} onChange={(v) => u({ fx: { ...l.fx, tintAmount: v } })} />
          <Num label="Vignette" value={l.fx.vignette} min={0} max={1} step={0.01} onChange={(v) => u({ fx: { ...l.fx, vignette: v } })} />
          <label className="vml-sel"><span>Mask</span><select value={l.fx.mask.shape} onChange={(e) => u({ fx: { ...l.fx, mask: { ...l.fx.mask, shape: e.target.value } } })} data-testid="vml-mask" aria-label="Mask shape"><option value="none">None</option><option value="rect">Rectangle</option><option value="ellipse">Ellipse</option></select></label>
          {l.fx.mask.shape !== "none" && <><Num label="Corner radius" value={l.fx.mask.radius} min={0} max={0.5} step={0.01} onChange={(v) => u({ fx: { ...l.fx, mask: { ...l.fx.mask, radius: v } } })} /><Num label="Feather" value={l.fx.mask.feather} min={0} max={0.3} step={0.01} onChange={(v) => u({ fx: { ...l.fx, mask: { ...l.fx.mask, feather: v } } })} /></>}
          <button onClick={() => studio.resetFx(l.id)}>Reset effects</button>
        </Sec>
      )}
      {hasContent && <ImgMaskInspector studio={studio} l={l} u={u} />}
      {(l.kind === "image" || l.kind === "video" || l.kind === "slideshow") && <ChromaInspector l={l} u={u} />}

      <Sec id="insp-react" icon="♫" title="Audio reactive" count={l.reactive.length} defaultOpen={false} className="vml-react">
        {l.reactive.map((m, i) => (
          <div key={i} className="vml-map" data-testid="vml-map">
            <div className="row">
              <select value={m.source} onChange={(e) => setMap(i, { source: e.target.value as never })}>{REACT_SOURCES.map((s) => <option key={s}>{s}</option>)}</select>
              <span>→</span>
              <select value={m.target} onChange={(e) => { const tg = e.target.value as keyof typeof TARGET_RANGE; setMap(i, { target: tg, min: TARGET_RANGE[tg].min, max: TARGET_RANGE[tg].max }); }}>{REACT_TARGETS.map((s) => <option key={s}>{s}</option>)}</select>
              <button onClick={() => u({ reactive: l.reactive.filter((_, j) => j !== i) })} title="Remove">×</button>
            </div>
            <Num label="Amount" value={m.amount} min={-1} max={1} step={0.05} onChange={(v) => setMap(i, { amount: v })} />
            <Num label="Smoothing" value={m.smoothing} min={0} max={0.98} step={0.02} onChange={(v) => setMap(i, { smoothing: v })} />
            <Num label="Sensitivity" value={m.sensitivity} min={0.25} max={4} step={0.05} onChange={(v) => setMap(i, { sensitivity: v })} />
          </div>
        ))}
        {l.reactive.length < 4 && <button onClick={() => u({ reactive: [...l.reactive, { source: "bass", target: "scale", amount: 0.5, smoothing: 0.6, sensitivity: 1, min: TARGET_RANGE.scale.min, max: TARGET_RANGE.scale.max }] })} data-testid="vml-add-map">+ Add mapping</button>}
        <p className="vml-hint">Opacity changes are rate-limited by the flash/brightness safety limits.</p>
      </Sec>
    </div>
  );
}

/** Where an image / video layer gets its picture: shows the chosen file (thumbnail + name), a list of files already in the Media library, and an Import button that adds a file to the library and uses it. */
function MediaPicker({ studio, layerId, kind, assetId, assets }: { studio: LayerStudio; layerId: string; kind: "image" | "video"; assetId: string | null; assets: MediaAsset[] }) {
  const lib = useLib(studio);
  const cur = assets.find((a) => a.id === assetId) ?? null;
  const word = kind === "image" ? "image" : "video";
  const importIt = async () => {
    const r = await studio.media.import("files", false);
    const hit = r?.added.find((a) => a.kind === kind) ?? r?.duplicates.find((a) => a.kind === kind);
    if (hit) studio.assignAsset(layerId, hit.id);
  };
  return (
    <div className="vml-picker" data-testid="vml-picker">
      <div className="vml-picker-head"><b>{kind === "image" ? "Image" : "Video"} file</b><span>Choose one from your Media library, or import a new one.</span></div>
      <div className={`vml-picker-prev ${cur ? "" : "empty"}`}>
        <div className="vml-picker-thumb">{cur ? (cur.hasThumb ? <img src={thumbUrl(cur.id)} alt="" draggable={false} /> : <span className="ph">{kind === "video" ? "▶" : "▣"}</span>) : <span className="ph">{kind === "video" ? "▶" : "▣"}</span>}</div>
        <div className="vml-picker-info">
          {cur ? (<><div className="vml-picker-name" title={cur.name}>{cur.name}</div><div className="vml-hint">{cur.missing ? "File is missing — relink it in the Media tab." : `Using this ${word}.`}</div></>) : (<><div className="vml-picker-name">No {word} chosen</div><div className="vml-hint">This layer is empty until you pick a {word}.</div></>)}
        </div>
      </div>
      <label className="vml-sel"><span>Choose</span>
        <select value={assetId ?? ""} onChange={(e) => studio.assignAsset(layerId, e.target.value || null)} data-testid="vml-asset" aria-label={`Choose ${word} from the Media library`}>
          <option value="">{assets.length ? `— pick a ${word} from the library —` : `— no ${word}s in the library yet —`}</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.name}{a.missing ? " (missing)" : ""}</option>)}
        </select></label>
      <div className="row">
        <button onClick={() => void importIt()} disabled={!lib.available || !!lib.busy} data-testid="vml-pick-import" title={`Add a ${word} file from your computer to the Media library and use it on this layer. The original file is not changed.`}>⤓ Import a {word} file…</button>
        {lib.busy && <span className="vml-hint">{lib.busy}</span>}
      </div>
      {!lib.available && <p className="vml-msg warn">The media library needs the desktop app.</p>}
      {lib.message && <p className="vml-msg" role="status">{lib.message}</p>}
    </div>
  );
}

function Thumb({ a }: { a: MediaAsset }) {
  return a.hasThumb ? <img src={thumbUrl(a.id)} alt="" draggable={false} /> : <span className="ph">{a.kind === "video" ? "▶" : "▣"}</span>;
}

function MediaPanel({ studio }: { studio: LayerStudio }) {
  const lib = useLib(studio);
  const [managed, setManaged] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [newCol, setNewCol] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulkTag, setBulkTag] = useState("");
  const [view, setView] = useState<"grid" | "list">(() => { try { return localStorage.getItem("dbdj.vml.mediaview") === "list" ? "list" : "grid"; } catch { return "grid"; } });
  const [size, setSize] = useState<number>(() => { try { const n = Number(localStorage.getItem("dbdj.vml.mediasize")); return n >= 64 && n <= 220 ? n : 110; } catch { return 110; } });
  const setV = (v: "grid" | "list") => { setView(v); try { localStorage.setItem("dbdj.vml.mediaview", v); } catch { /* ok */ } };
  const setS = (n: number) => { setSize(n); try { localStorage.setItem("dbdj.vml.mediasize", String(n)); } catch { /* ok */ } };
  const [dropOver, setDropOver] = useState(false);
  const shown = studio.media.visible();
  const picked = shown.filter((a) => sel.has(a.id));
  const toggle = (id: string) => setSel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const bulk = async (patchOf: (a: MediaAsset) => Record<string, unknown>) => { for (const a of picked) await studio.media.update(a.id, patchOf(a)); };
  const q = lib.query;
  const cur = studio.media.byId(openId);
  return (
    <div className={`vml-media ${dropOver ? "drop" : ""}`} data-testid="vml-media"
      onDragOver={(e) => { if (lib.available && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropOver(true); } }} onDragLeave={() => setDropOver(false)}
      onDrop={(e) => { setDropOver(false); if (!lib.available || !e.dataTransfer.files.length) return; e.preventDefault(); const get = (globalThis as unknown as { dbdjDesktop?: { getPathForFile?: (f: File) => string } }).dbdjDesktop?.getPathForFile; if (!get) return; const paths = [...e.dataTransfer.files].map((f) => { try { return get(f); } catch { return ""; } }).filter(Boolean); void studio.media.importDropped(paths, managed); }}>
      {!lib.available && <p className="vml-msg warn">The media library needs the desktop app.</p>}
      <Sec id="m-import" icon="⤓" title="Import" hint="files · folders · drag & drop">
      <div className="row">
        <button onClick={() => void studio.media.import("files", managed)} disabled={!lib.available || !!lib.busy} data-testid="vml-import-files">Import files…</button>
        {window.dbdjDesktop && <button onClick={openOnlineMedia} title="Find and import video or images through Online Media Studio. Video downloads are added to this Media library.">☁ Get from Online Media…</button>}
        <button onClick={() => void studio.media.import("folder", managed)} disabled={!lib.available || !!lib.busy}>Import folder…</button>
        <button onClick={() => void studio.media.relinkFolder()} disabled={!lib.available || !!lib.busy || !lib.assets.some((a) => a.missing)} title="Choose the folder your files were moved to: every missing file found there by name is relinked." data-testid="vml-relink-folder">Relink missing from folder…</button>
        <label className="vml-chk" title="Off: the library refers to your original files. On: copies are stored in the app's data folder."><input type="checkbox" checked={managed} onChange={(e) => setManaged(e.target.checked)} /> Copy into app</label>
      </div>
      {lib.message && <p className="vml-msg" role="status">{lib.message}</p>}
      </Sec>
      <Sec id="m-find" icon="⌕" title="Find & view" defaultOpen={lib.assets.length > 8}>
      <div className="row">
        <input placeholder="Search name, tag, format…" value={q.text} onChange={(e) => studio.media.setQuery({ text: e.target.value })} aria-label="Search media" />
        <select value={q.kind} onChange={(e) => studio.media.setQuery({ kind: e.target.value as never })} aria-label="Type"><option value="all">All</option><option value="image">Images</option><option value="video">Videos</option></select>
        <select value={q.collection} onChange={(e) => studio.media.setQuery({ collection: e.target.value })} aria-label="Collection"><option value="all">All collections</option><option value="none">No collection</option>{lib.collections.map((c) => <option key={c}>{c}</option>)}</select>
        <select value={q.sort} onChange={(e) => studio.media.setQuery({ sort: e.target.value as never })} aria-label="Sort"><option value="newest">Newest</option><option value="name">Name</option><option value="kind">Type</option><option value="size">Size</option></select>
        <label className="vml-chk"><input type="checkbox" checked={q.favouritesOnly} onChange={(e) => studio.media.setQuery({ favouritesOnly: e.target.checked })} /> ★</label>
        <label className="vml-chk"><input type="checkbox" checked={q.showMissingOnly} onChange={(e) => studio.media.setQuery({ showMissingOnly: e.target.checked })} /> Missing</label>
      </div>
      <div className="row vml-viewbar" data-testid="vml-viewbar">
        <button className={view === "grid" ? "on" : ""} onClick={() => setV("grid")} aria-pressed={view === "grid"}>Grid</button>
        <button className={view === "list" ? "on" : ""} onClick={() => setV("list")} aria-pressed={view === "list"} data-testid="vml-view-list">List</button>
        <label className="vml-chk">Size <input type="range" min={64} max={220} step={4} value={size} onChange={(e) => setS(Number(e.target.value))} aria-label="Thumbnail size" data-testid="vml-thumbsize" /></label>
        <button onClick={() => setSel(new Set(shown.map((a) => a.id)))} disabled={!shown.length}>Select all</button>
        <small>{shown.length} shown · {picked.length} selected</small>
      </div>
      <div className="row">
        <input placeholder="New collection" value={newCol} onChange={(e) => setNewCol(e.target.value)} aria-label="New collection name" />
        <button disabled={!newCol.trim()} onClick={() => { void studio.media.collection("create", newCol.trim()); setNewCol(""); }}>Create</button>
      </div>
      </Sec>
      <Sec id="m-lib" icon="▣" title="Library" count={shown.length}>
      {picked.length > 0 && (
        <div className="row vml-bulk" data-testid="vml-bulk">
          <input placeholder="Tag for selected" value={bulkTag} onChange={(e) => setBulkTag(e.target.value)} aria-label="Bulk tag" />
          <button disabled={!bulkTag.trim()} onClick={() => { const t = bulkTag.trim().toLowerCase(); void bulk((a) => ({ tags: [...new Set([...a.tags, t])] })); setBulkTag(""); }} data-testid="vml-bulk-tag">Add tag</button>
          <select value="" onChange={(e) => { if (e.target.value !== "") void bulk(() => ({ collection: e.target.value === "__none" ? null : e.target.value })); }} aria-label="Move selected to collection"><option value="">Move to…</option><option value="__none">No collection</option>{lib.collections.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <button onClick={() => void bulk(() => ({ favourite: true }))}>★</button>
          <button onClick={() => { const items = picked.filter((a) => !a.missing && a.kind).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map((a) => ({ assetId: a.id, kind: a.kind, durationMs: null })); const p = { ...newPlaylist(`Playlist ${studio.getState().playlists.length + 1}`), items }; studio.savePlaylist(p); }} data-testid="vml-bulk-playlist">Make playlist</button>
          <button onClick={() => setSel(new Set())}>Clear</button>
        </div>
      )}
      <ul className={`vml-grid ${view === "list" ? "list" : ""}`} data-testid="vml-grid" style={{ ["--vml-thumb" as never]: `${size}px` }}>
        {shown.map((a) => (
          <li key={a.id} className={`${a.missing ? "miss" : ""} ${a.id === openId ? "sel" : ""}`} onClick={() => setOpenId(a.id)} draggable onDragStart={(e) => e.dataTransfer.setData("text/x-vml-asset", a.id)} data-testid="vml-asset-tile" data-kind={a.kind}>
            <input type="checkbox" className="pick" checked={sel.has(a.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(a.id)} aria-label={`Select ${a.name}`} />
            <Thumb a={a} />
            <span className="nm">{a.name}</span>
            <span className="meta">{a.status === "unsupported" ? "unsupported" : a.status === "pending" ? "reading…" : a.missing ? "missing" : `${a.width ?? "?"}×${a.height ?? "?"}${a.duration ? ` · ${a.duration.toFixed(1)}s` : ""} · ${a.format}${a.managed ? " · ⎘ copy" : " · ↗ original"}`}</span>
            {a.favourite && <span className="fav">★</span>}
            <button onClick={(e) => { e.stopPropagation(); studio.addAsset(a.id); }} disabled={a.missing || a.status === "unsupported"} data-testid="vml-use">Add to composition</button>
          </li>
        ))}
        {shown.length === 0 && <li className="empty">{lib.assets.length ? "Nothing matches." : "Import images, logos or videos (PNG, JPEG, WebP, SVG, MP4, WebM, MOV)."}</li>}
      </ul>
      </Sec>
      {cur && (
        <Sec id="m-detail" icon="ⓘ" title={cur.name} className="vml-detail-sec" testid="vml-asset-detail">
        <div className="vml-detail">
          <small>{cur.format} · {(cur.size / 1048576).toFixed(1)} MB · {cur.managed ? "copied into app" : `original file: ${cur.fileName}`}</small>
          {cur.statusNote && <p className="vml-msg warn">{cur.statusNote}</p>}
          <div className="row">
            <input defaultValue={cur.name} key={cur.id + "n"} onBlur={(e) => { if (e.target.value !== cur.name) void studio.media.update(cur.id, { name: e.target.value }); }} aria-label="Asset name" />
            <button onClick={() => void studio.media.update(cur.id, { favourite: !cur.favourite })}>{cur.favourite ? "★ Unfavourite" : "☆ Favourite"}</button>
            {cur.missing && <button onClick={() => void studio.media.relink(cur.id)} data-testid="vml-relink">Relink…</button>}
          </div>
          <div className="row">
            <input defaultValue={cur.tags.join(", ")} key={cur.id + "t"} placeholder="tags, comma separated" onBlur={(e) => void studio.media.update(cur.id, { tags: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} aria-label="Tags" />
            <select value={cur.collection ?? ""} onChange={(e) => void studio.media.update(cur.id, { collection: e.target.value || null })} aria-label="Move to collection"><option value="">No collection</option>{lib.collections.map((c) => <option key={c}>{c}</option>)}</select>
          </div>
          <p className="vml-hint">{cur.usedBy.length ? `Used by ${cur.usedBy.length} saved scene(s).` : "Not used by any saved scene."}</p>
          <div className="row">
            <button onClick={async () => { const r = await studio.media.remove(cur.id, false); if (!r.ok && r.usedBy?.length && confirm(`“${cur.name}” is used by ${r.usedBy.length} scene(s). Remove it from the library anyway? Your original file is not deleted.`)) await studio.media.remove(cur.id, true); setOpenId(null); }} data-testid="vml-remove">Remove from library</button>
          </div>
        </div>
        </Sec>
      )}
    </div>
  );
}

function ScenesPanel({ studio }: { studio: LayerStudio }) {
  const st = useLS(studio);
  const [name, setName] = useState("");
  const [q, setQ] = useState("");
  const [favOnly, setFav] = useState(false);
  const nextRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => { studio.bindNext(nextRef.current); return () => studio.bindNext(null); }, [studio, st.next]);
  const shown = st.scenes.filter((s) => (!favOnly || s.favourite) && (!q.trim() || s.name.toLowerCase().includes(q.toLowerCase()) || s.tags.some((t) => t.includes(q.toLowerCase())) || (s.collection ?? "").toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="vml-scenes" data-testid="vml-scenes">
      <Sec id="s-save" icon="⊕" title="Save current look" hint="as a reusable scene">
      <div className="row">
        <input placeholder="Scene name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Scene name" data-testid="vml-scene-name" />
        <button onClick={() => { void studio.saveScene(name || st.comp.name); setName(""); }} data-testid="vml-scene-save">Save current as scene</button>
        <button onClick={() => void studio.importScene()}>Import…</button>
      </div>
      </Sec>
      <Sec id="s-next" icon="⇄" title="Next → Take" hint={st.next ? st.next.name : "nothing prepared"}>
      <section className="vml-next" data-testid="vml-next">
        {st.next ? (
          <>
            <canvas ref={nextRef} width={320} height={180} className="vml-next-cv" aria-label={`Preview of ${st.next.name}`} />
            <div className="row"><b>{st.next.name}</b>
              <select value={st.transition.kind} onChange={(e) => studio.setTransition({ kind: e.target.value as never })} aria-label="Transition">{TRANSITIONS.map((k) => <option key={k} value={k}>{TRANSITION_LABELS[k]}</option>)}</select>
              <button className="take" onClick={() => studio.take()} data-testid="vml-take">TAKE</button>
              <button onClick={() => studio.clearNext()}>Clear</button></div>
          </>
        ) : <p className="vml-hint">Prepare a scene or template to look at it here before it goes to the audience.</p>}
      </section>
      </Sec>
      <Sec id="s-tpl" icon="▤" title="Templates" count={studio.templates.length} defaultOpen={false}>
      <ul className="vml-tpl" data-testid="vml-templates">
        {studio.templates.map((t) => (
          <li key={t.id}><span className="nm">{t.name}</span><small>{t.description}</small>
            <button onClick={() => studio.newFromTemplate(t.id)} data-testid={`vml-tpl-${t.id}`}>Use</button><button onClick={() => studio.prepareTemplate(t.id)}>Prepare</button></li>
        ))}
      </ul>
      </Sec>
      <Sec id="s-saved" icon="★" title="Saved scenes" count={st.scenes.length}>
      <div className="row"><input placeholder="Search scenes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search scenes" /><label className="vml-chk"><input type="checkbox" checked={favOnly} onChange={(e) => setFav(e.target.checked)} /> ★</label></div>
      <ul className="vml-scenelist">
        {shown.map((s) => (
          <li key={s.id} data-testid="vml-scene" draggable onDragStart={(e) => e.dataTransfer.setData("text/x-vml-scene", s.id)}>
            {s.hasThumb ? <img src={`dbdj-media://s/${s.id}`} alt="" /> : <span className="ph">▤</span>}
            <span className="nm">{s.name}{s.missingAssets.length > 0 && <em className="warn" title="Some media is missing"> ⚠ {s.missingAssets.length} missing</em>}</span>
            <button onClick={() => studio.recall(s.id)} data-testid="vml-scene-recall">Load</button>
            <button onClick={() => studio.prepare(s.id)}>Prepare</button>
            <button onClick={() => void studio.patchScene(s.id, { favourite: !s.favourite })} aria-pressed={s.favourite}>{s.favourite ? "★" : "☆"}</button>
            <button onClick={() => { const n = prompt("Rename scene", s.name); if (n) void studio.renameScene(s.id, n.slice(0, 60)); }}>Rename</button>
            <button onClick={() => void studio.duplicateScene(s.id)}>Duplicate</button>
            <button onClick={() => void studio.exportScene(s.id)}>Export</button>
            <button onClick={() => { if (confirm(`Delete scene “${s.name}”? Media files are not deleted.`)) void studio.deleteScene(s.id); }}>Delete</button>
          </li>
        ))}
        {shown.length === 0 && <li className="empty">No saved scenes yet.</li>}
      </ul>
      </Sec>
    </div>
  );
}
void mediaUrl;
