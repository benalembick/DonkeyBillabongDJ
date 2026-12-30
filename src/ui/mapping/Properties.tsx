/** Properties of the selected surfaces. Changes apply to all of them. */
import { useState } from "react";
import {
  bend, BLEND_MODES, bounds, corners, fitTo, fromMesh, fullInput, MAX_MESH, pinPoints, rectPoints, rotate, selfIntersects, SOURCE_LABELS, SOURCE_TYPES, toMesh,
  type Bend, type BlendMode, type FitMode, type MaskShape, type Surface, type SourceType,
} from "../../mapping/model";
import { mappingStore, type Align } from "../../mapping/store";
import type { PlayerInfo } from "../../mapping/media";
import type { MediaAsset } from "../../vdj/layers/mediaTypes";
import { NameField, NumberField, Slider } from "./fields";
import { MaskEditor, starterMask } from "./MaskEditor";
import { ColourControls, EffectControls, ReactControls } from "./Music";
import { VisualSelect, withVisual } from "./VisualPicker";

interface Props { surfaces: Surface[]; output: { width: number; height: number }; assets: MediaAsset[]; player: PlayerInfo | null }

export function Properties({ surfaces, output, assets, player }: Props) {
  const store = mappingStore();
  const [amount, setAmount] = useState(0.2);
  const s = surfaces[0]!; const ids = surfaces.map((x) => x.id); const many = surfaces.length > 1;
  /** Locked surfaces keep their shape; their picture can still be changed. */
  const set = (change: (v: Surface) => Surface) => store.update(ids, change);
  const shape = (change: (v: Surface) => Surface) => set((v) => (v.locked ? v : change(v)));
  const src = (patch: Partial<Surface["source"]>) => set((v) => ({ ...v, source: { ...v.source, ...patch } }));
  const bb = bounds(s.points);
  const geometry = (key: "x" | "y" | "w" | "h", value: number) => {
    const size = key === "x" || key === "w" ? output.width : output.height;
    shape((v) => ({ ...v, points: fitTo(v.points, { ...bounds(v.points), [key]: value / size }) }));
  };
  const turn = (deg: number) => shape((v) => ({ ...v, points: rotate(v.points, (deg * Math.PI) / 180, output) }));
  const type = s.source.type;
  const moving = !["solid", "grid", "checker", "bars", "number", "vdj", "cutout", "media", "effect"].includes(type);
  const colour = !["bars", "vdj", "cutout", "media", "effect"].includes(type);
  const picture = type === "vdj" || type === "media";
  const asset = assets.find((a) => a.id === s.source.assetId) ?? null;
  const spread = () => {
    const all = bounds(surfaces.flatMap((v) => v.points));
    set((v) => { const b = bounds(v.points); return { ...v, source: { ...v.source, type: s.source.type, assetId: s.source.assetId, fit: "stretch", input: rectPoints((b.x - all.x) / all.w, (b.y - all.y) / all.h, b.w / all.w, b.h / all.h) } }; });
  };
  const alignButton = (how: Align, label: string, title: string) => <button type="button" title={title} onClick={() => store.align(how)}>{label}</button>;

  return (
    <section>
      <h3>{many ? `${surfaces.length} surfaces` : s.mesh ? "Surface · warp grid" : "Surface"}</h3>
      {!many && <>
        <label className="pm-field">Name<NameField value={s.name} onCommit={(name) => set((v) => ({ ...v, name }))} /></label>
        <div className="pm-geo">
          {(["x", "y", "w", "h"] as const).map((k) => <label key={k}>{k.toUpperCase()}<NumberField value={Math.round(bb[k] * (k === "x" || k === "w" ? output.width : output.height))} onCommit={(v) => geometry(k, v)} disabled={s.locked} /></label>)}
        </div>
      </>}
      {many && <>
        <div className="pm-row">{alignButton("left", "⇤", "Align left edges")}{alignButton("centre", "↔", "Align centres across")}{alignButton("right", "⇥", "Align right edges")}{alignButton("top", "⤒", "Align top edges")}{alignButton("middle", "↕", "Align centres down")}{alignButton("bottom", "⤓", "Align bottom edges")}</div>
        <div className="pm-row">{alignButton("spread-x", "Space across", "Even spacing left to right")}{alignButton("spread-y", "Space down", "Even spacing top to bottom")}</div>
        <div className="pm-row">
          <button type="button" title="Ctrl+G" onClick={() => store.group()}>Group</button>
          <button type="button" title="Ctrl+Shift+G" disabled={!surfaces.some((v) => v.group)} onClick={() => store.ungroup()}>Ungroup</button>
          <button type="button" title="Each surface shows its own slice of the first surface's picture, according to where it sits" onClick={spread}>One picture across all</button>
        </div>
      </>}
      {!many && s.group && <div className="pm-row"><span className="pm-note">Part of a group. Alt-click selects one member.</span><button type="button" onClick={() => store.ungroup()}>Ungroup</button></div>}
      <div className="pm-row">
        <button type="button" onClick={() => turn(-15)} title="Rotate 15° left">⟲ 15°</button>
        <button type="button" onClick={() => turn(15)} title="Rotate 15° right">⟳ 15°</button>
        <button type="button" onClick={() => turn(90)}>⟳ 90°</button>
      </div>

      <label className="pm-field">Picture
        <select value={type} onChange={(e) => { const next = e.target.value as SourceType; src({ type: next, fit: next === "media" || next === "vdj" ? "fill" : "stretch" }); }}>{SOURCE_TYPES.map((t) => <option key={t} value={t}>{SOURCE_LABELS[t]}</option>)}</select>
      </label>
      {type === "vdj" && <VisualSelect value={s.source.visual ?? ""} onChange={(id) => set((v) => withVisual(v, id))} />}
      <EffectControls s={s} set={set} />
      {type === "effect" && <p className="pm-note">Choose a different effect in the Effects tab on the left.</p>}
      {type === "media" && <>
        <label className="pm-field">File
          <select value={s.source.assetId ?? ""} onChange={(e) => src({ assetId: e.target.value || null, start: 0, end: 0, input: fullInput() })}>
            <option value="">Choose from the media library…</option>
            {assets.map((a) => <option key={a.id} value={a.id}>{a.missing ? "⚠ " : ""}{a.name}</option>)}
          </select>
        </label>
        {s.source.assetId && !asset && <p className="pm-callout">That file is not in this profile's media library. Import it, or choose another.</p>}
        {asset?.missing && <p className="pm-callout">The file has moved or been deleted. Relink it in VDJ Studio's Media Library.</p>}
        {player?.state === "failed" && <p className="pm-callout">This file cannot be played here (try MP4/H.264 or WebM).</p>}
        {player?.state === "over-limit" && <p className="pm-callout">Too many different clips at once: up to 4 videos and 6 animations decode together.</p>}
        {asset && (asset.kind === "video" || asset.ext === ".gif" || asset.ext === ".webp") && <>
          <div className="pm-row">
            <button type="button" onClick={() => src({ paused: !s.source.paused })}>{s.source.paused ? "▶ Play" : "❚❚ Pause"}</button>
            <button type="button" onClick={() => src({ restart: s.source.restart + 1 })}>⏮ Restart</button>
            <label><input type="checkbox" checked={s.source.loop} onChange={(e) => src({ loop: e.target.checked })} /> Loop</label>
          </div>
          <Slider label="Playback speed" value={Math.max(0.25, s.source.speed)} min={0.25} max={4} step={0.25} show={`${s.source.speed}×`} onChange={(v) => src({ speed: v })} />
          {asset.kind === "video" && <div className="pm-geo">
            <label>In<NumberField value={s.source.start} onCommit={(v) => src({ start: Math.max(0, v) })} /></label>
            <label>Out<NumberField value={s.source.end} onCommit={(v) => src({ end: Math.max(0, v) })} /></label>
          </div>}
          {asset.kind === "video" && <p className="pm-note">Seconds. Out 0 plays to the end. Video sound is never played.</p>}
        </>}
      </>}
      {picture && <>
        <label className="pm-field">Scaling
          <select value={s.source.fit} onChange={(e) => src({ fit: e.target.value as FitMode })}><option value="fill">Fill (crop edges)</option><option value="fit">Fit (show all)</option><option value="stretch">Stretch</option></select>
        </label>
        <Slider label="Zoom picture" value={s.source.scale} min={0.25} max={4} step={0.05} show={`${Math.round(s.source.scale * 100)}%`} onChange={(v) => src({ scale: v })} />
      </>}
      {colour && <div className="pm-row">
        <label>Colour <input type="color" value={s.source.color} onChange={(e) => src({ color: e.target.value })} /></label>
        {type !== "solid" && type !== "grid" && <label>Second <input type="color" value={s.source.color2} onChange={(e) => src({ color2: e.target.value })} /></label>}
      </div>}
      {moving && <Slider label="Speed" value={s.source.speed} min={0} max={4} step={0.25} show={`${s.source.speed}×`} onChange={(v) => src({ speed: v })} />}
      {type === "beat" && <p className="pm-note">Follows the master deck's tempo (120 BPM when nothing is playing). A soft swell, not a strobe.</p>}
      <div className="pm-row">
        <button type="button" title="Choose which part of the picture is shown" onClick={() => { store.select([s.id]); store.setMode("input"); }}>Edit input region…</button>
        <label><input type="checkbox" checked={s.source.flipX} onChange={(e) => src({ flipX: e.target.checked })} /> Flip ↔</label>
        <label><input type="checkbox" checked={s.source.flipY} onChange={(e) => src({ flipY: e.target.checked })} /> Flip ↕</label>
      </div>

      <details open>
        <summary>Warping</summary>
        {!s.mesh && <div className="pm-row">
          <button type="button" disabled={surfaces.every((v) => v.locked)} onClick={() => { shape((v) => toMesh(v, 3, 3)); store.setTool("points"); }}>Add warp grid</button>
          {s.points.length === 4 && <button type="button" title="Back to a straight rectangle" onClick={() => shape((v) => { const b = bounds(v.points); return { ...v, kind: "rect", points: rectPoints(b.x, b.y, b.w, b.h) }; })}>Reset warp</button>}
        </div>}
        {!s.mesh && s.points.length !== 4 && <label><input type="checkbox" checked={!!s.pins} onChange={(e) => shape((v) => ({ ...v, pins: e.target.checked ? pinPoints(v.points) : null }))} /> Picture follows the corners</label>}
        {!s.mesh && s.points.length === 4 && <p className="pm-note">Drag corners in Warp points for perspective. A warp grid adds curves.</p>}
        {!s.mesh && selfIntersects(s.points) && <p className="pm-callout">The outline crosses itself; parts of it will not be filled.</p>}
        {s.mesh && <>
          <div className="pm-geo">
            {(["cols", "rows"] as const).map((k) => <label key={k}>{k === "cols" ? "Across" : "Down"}
              <select value={s.mesh![k]} onChange={(e) => shape((v) => (v.mesh ? toMesh(v, k === "cols" ? Number(e.target.value) : v.mesh.cols, k === "rows" ? Number(e.target.value) : v.mesh.rows) : v))}>
                {Array.from({ length: MAX_MESH }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
              </select></label>)}
          </div>
          <label><input type="checkbox" checked={s.mesh.smooth} onChange={(e) => shape((v) => (v.mesh ? { ...v, mesh: { ...v.mesh, smooth: e.target.checked } } : v))} /> Smooth curves</label>
          <Slider label="Bend strength" value={amount} min={-0.5} max={0.5} step={0.05} show={`${Math.round(amount * 100)}%`} onChange={setAmount} />
          <div className="pm-row">
            {([["bulge-y", "Arch"], ["bulge-x", "Pinch"], ["dome", "Dome"], ["wave", "Wave"]] as [Bend, string][]).map(([how, label]) => <button key={how} type="button" onClick={() => shape((v) => bend(v.mesh && (v.mesh.cols < 4 || v.mesh.rows < 4) ? toMesh(v, Math.max(4, v.mesh.cols), Math.max(4, v.mesh.rows)) : v, how, amount))}>{label}</button>)}
          </div>
          <div className="pm-row">
            <button type="button" onClick={() => shape((v) => { if (!v.mesh) return v; const c = corners(v); return toMesh({ ...v, mesh: null, points: c }, v.mesh.cols, v.mesh.rows, v.mesh.smooth); })}>Flatten grid</button>
            <button type="button" onClick={() => shape(fromMesh)}>Remove grid</button>
          </div>
        </>}
      </details>

      <Slider label="Opacity" value={s.opacity} min={0} max={1} step={0.01} show={`${Math.round(s.opacity * 100)}%`} onChange={(v) => set((x) => ({ ...x, opacity: v }))} />
      <label className="pm-field">Blend
        <select value={s.blend} onChange={(e) => set((v) => ({ ...v, blend: e.target.value as BlendMode }))}>{BLEND_MODES.map((b) => <option key={b} value={b}>{b[0]!.toUpperCase() + b.slice(1)}</option>)}</select>
      </label>
      <label className="pm-field">Mask
        <select value={s.mask.shape} onChange={(e) => set((v) => ({ ...v, mask: { ...v.mask, shape: e.target.value as MaskShape, points: e.target.value === "custom" && v.mask.points.length < 3 ? starterMask() : v.mask.points } }))}>
          <option value="none">None</option><option value="ellipse">Ellipse</option><option value="diamond">Diamond</option><option value="rounded">Rounded</option><option value="star">Star</option><option value="custom">Custom polygon</option>
        </select>
      </label>
      {s.mask.shape === "custom" && !many && <><MaskEditor points={s.mask.points} onChange={(points) => set((v) => ({ ...v, mask: { ...v.mask, points } }))} /><p className="pm-note">Click to add a point, drag to move, double-click to delete.</p></>}
      <Slider label="Soft edge" value={s.mask.feather} min={0} max={0.5} step={0.01} show={`${Math.round(s.mask.feather * 200)}%`} onChange={(v) => set((x) => ({ ...x, mask: { ...x.mask, feather: v } }))} />
      {s.mask.shape !== "none" && <label><input type="checkbox" checked={s.mask.invert} onChange={(e) => set((v) => ({ ...v, mask: { ...v.mask, invert: e.target.checked } }))} /> Invert mask</label>}
      <details><summary>Music response</summary><div className="pm-stack"><ReactControls s={s} set={set} /></div></details>
      <details><summary>Colour correction</summary><div className="pm-stack"><ColourControls s={s} set={set} /></div></details>
    </section>
  );
}
