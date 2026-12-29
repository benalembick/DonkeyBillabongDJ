/** Creative Studio: inspector sections for shapes, rich text, chroma key, image masks and video scrubbing. Every control writes through LayerStudio (undo/redo, audience sync). */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { LayerStudio } from "../../vdj/layers/LayerStudio";
import { FONTS, NO_CHROMA, REVEAL_MODES, SHAPES, SHAPE_LABELS, type Layer, type ShapeLayer, type TextLayer, type VideoLayer } from "../../vdj/layers/types";
import { NO_IMGMASK } from "../../vdj/layers/fx";
import { TITLE_TEMPLATES, TOKENS, TOKEN_HELP } from "../../vdj/layers/textTemplate";

export function Num({ label, value, min, max, step, onChange, unit }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; unit?: string }) {
  return (
    <label className="vml-num"><span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
      <output>{Number.isInteger(step) ? value : value.toFixed(2)}{unit ?? ""}</output>
    </label>
  );
}
type U = (p: Record<string, unknown>) => void;
const Colour = ({ label, value, on }: { label: string; value: string; on: (v: string) => void }) => <label className="vml-sel"><span>{label}</span><input type="color" value={value} onChange={(e) => on(e.target.value)} aria-label={label} /></label>;
const Sel = ({ label, value, opts, on, names }: { label: string; value: string; opts: readonly string[]; on: (v: string) => void; names?: Record<string, string> }) => <label className="vml-sel"><span>{label}</span><select value={value} onChange={(e) => on(e.target.value)} aria-label={label}>{opts.map((o) => <option key={o} value={o}>{names?.[o] ?? o}</option>)}</select></label>;

export function ShapeInspector({ l, u }: { l: ShapeLayer; u: U }) {
  return (
    <div className="cs-insp" data-testid="cs-shape-insp">
      <Sel label="Shape" value={l.shape} opts={SHAPES} on={(v) => u({ shape: v })} names={SHAPE_LABELS} />
      <Num label="Width" value={l.w} min={0.01} max={2} step={0.01} onChange={(v) => u({ w: v })} />
      <Num label="Height" value={l.h} min={0.01} max={2} step={0.01} onChange={(v) => u({ h: v })} />
      <label className="vml-chk"><input type="checkbox" checked={l.fill !== null} onChange={(e) => u({ fill: e.target.checked ? "#ff3d9a" : null })} /> Fill</label>
      {l.fill !== null && <Colour label="Fill colour" value={l.fill} on={(v) => u({ fill: v })} />}
      {l.fill !== null && <label className="vml-chk"><input type="checkbox" checked={l.fill2 !== null} onChange={(e) => u({ fill2: e.target.checked ? "#3d6bff" : null })} /> Gradient</label>}
      {l.fill2 !== null && <><Colour label="Gradient end" value={l.fill2} on={(v) => u({ fill2: v })} /><Num label="Gradient angle" value={l.gradAngle} min={0} max={360} step={1} onChange={(v) => u({ gradAngle: v })} unit="°" /></>}
      <Colour label="Stroke colour" value={l.stroke} on={(v) => u({ stroke: v })} />
      <Num label="Stroke width" value={l.strokeW} min={0} max={0.1} step={0.002} onChange={(v) => u({ strokeW: v })} />
      {l.shape === "rrect" && <Num label="Corner radius" value={l.radius} min={0} max={0.5} step={0.01} onChange={(v) => u({ radius: v })} />}
      {(l.shape === "polygon" || l.shape === "star") && <Num label="Points" value={l.sides} min={3} max={12} step={1} onChange={(v) => u({ sides: v })} />}
      {l.shape === "star" && <Num label="Inner radius" value={l.inner} min={0.1} max={0.9} step={0.01} onChange={(v) => u({ inner: v })} />}
    </div>
  );
}

export function TextInspector({ studio, l, u }: { studio: LayerStudio; l: TextLayer; u: U }) {
  void studio;
  return (
    <div className="cs-insp" data-testid="cs-text-insp">
      <textarea value={l.text} rows={3} maxLength={240} onChange={(e) => u({ text: e.target.value })} aria-label="Text" data-testid="vml-text" placeholder="Text. Tokens like {track} or {event|My event} fill in live." />
      <details><summary>Dynamic text tokens</summary><p className="vml-hint">{TOKENS.map((t) => `{${t}} ${TOKEN_HELP[t]}`).join(" · ")}. A missing value shows its fallback (written as {"{token|fallback}"}) or nothing. Tokens are plain substitutions; nothing is executed.</p></details>
      <Sel label="Font" value={l.font ?? "sans"} opts={FONTS} on={(v) => u({ font: v })} names={{ sans: "Sans", serif: "Serif", mono: "Monospace", display: "Display", rounded: "Rounded" }} />
      <Colour label="Colour" value={l.color} on={(v) => u({ color: v })} />
      <label className="vml-chk"><input type="checkbox" checked={!!l.fill2} onChange={(e) => u({ fill2: e.target.checked ? "#ffd479" : null })} /> Gradient fill</label>
      {l.fill2 && <><Colour label="Gradient end" value={l.fill2} on={(v) => u({ fill2: v })} /><Num label="Gradient angle" value={l.gradAngle ?? 90} min={0} max={360} step={1} onChange={(v) => u({ gradAngle: v })} unit="°" /></>}
      <Num label="Size" value={l.size} min={0.02} max={0.5} step={0.005} onChange={(v) => u({ size: v })} />
      <Sel label="Weight" value={l.weight} opts={["normal", "bold"]} on={(v) => u({ weight: v })} />
      <Sel label="Align" value={l.align} opts={["left", "center", "right"]} on={(v) => u({ align: v })} />
      <Num label="Line spacing" value={l.lineH ?? 1.15} min={0.8} max={2.2} step={0.05} onChange={(v) => u({ lineH: v })} />
      <Num label="Letter spacing" value={l.spacing ?? 0} min={-0.1} max={0.5} step={0.01} onChange={(v) => u({ spacing: v })} />
      <label className="vml-chk"><input type="checkbox" checked={!!l.wrap} onChange={(e) => u({ wrap: e.target.checked })} /> Wrap text</label>
      <label className="vml-chk"><input type="checkbox" checked={l.shadow} onChange={(e) => u({ shadow: e.target.checked })} /> Shadow</label>
      <label className="vml-chk"><input type="checkbox" checked={!!l.outline} onChange={(e) => u({ outline: e.target.checked ? "#000000" : null })} /> Outline</label>
      {l.outline && <><Colour label="Outline colour" value={l.outline} on={(v) => u({ outline: v })} /><Num label="Outline width" value={l.outlineW ?? 0.06} min={0} max={0.3} step={0.01} onChange={(v) => u({ outlineW: v })} /></>}
      <label className="vml-chk"><input type="checkbox" checked={!!l.bg} onChange={(e) => u({ bg: e.target.checked ? "#000000" : null })} /> Background panel</label>
      {l.bg && <><Colour label="Panel colour" value={l.bg} on={(v) => u({ bg: v })} /><Num label="Panel opacity" value={l.bgAlpha ?? 0.6} min={0} max={1} step={0.05} onChange={(v) => u({ bgAlpha: v })} /><Num label="Padding" value={l.pad ?? 0.3} min={0} max={1} step={0.05} onChange={(v) => u({ pad: v })} /><Num label="Corner radius" value={l.bgRadius ?? 0.2} min={0} max={0.5} step={0.05} onChange={(v) => u({ bgRadius: v })} /></>}
      <Num label="Ticker speed (0 = off)" value={l.ticker ?? 0} min={0} max={0.6} step={0.01} onChange={(v) => u({ ticker: v })} />
      <Sel label="Reveal style" value={l.revealMode ?? "fade"} opts={REVEAL_MODES} on={(v) => u({ revealMode: v })} names={{ fade: "Fade", chars: "Letter by letter", words: "Word by word" }} />
      <p className="vml-hint">Reveal is driven by an animation on “Text reveal” — try the “Title reveal” preset.</p>
    </div>
  );
}

export function ChromaInspector({ l, u }: { l: Layer; u: U }) {
  const c = l.chroma ?? NO_CHROMA;
  const set = (p: Partial<typeof NO_CHROMA>) => u({ chroma: { ...c, ...p, on: p.on ?? true } });
  const pick = async () => { try { const ED = (window as unknown as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper; if (ED) { const r = await new ED().open(); set({ key: r.sRGBHex }); } } catch { /* cancelled */ } };
  return (
    <details className="vdj-group vdj-tabsec" data-testid="cs-chroma" open={!!l.chroma?.on}><summary><span className="vdj-ico" aria-hidden>◩</span><span className="vdj-sum-t">Chroma key</span>{l.chroma?.on && <span className="vdj-count">on</span>}</summary><div className="vdj-secbody">
      <label className="vml-chk"><input type="checkbox" checked={!!l.chroma?.on} onChange={(e) => u({ chroma: e.target.checked ? { ...c, on: true } : { ...c, on: false } })} data-testid="cs-chroma-on" /> Enable chroma key</label>
      <div className="row"><Colour label="Key colour" value={c.key} on={(v) => set({ key: v })} /><button onClick={() => set({ key: "#00ff00" })}>Green</button><button onClick={() => set({ key: "#0000ff" })}>Blue</button>{typeof (window as unknown as { EyeDropper?: unknown }).EyeDropper === "function" && <button onClick={() => void pick()} title="Pick the key colour from anywhere on screen">Pick…</button>}</div>
      <Num label="Tolerance" value={c.tolerance} min={0} max={1} step={0.01} onChange={(v) => set({ tolerance: v })} />
      <Num label="Softness / edge feather" value={c.softness} min={0} max={0.5} step={0.01} onChange={(v) => set({ softness: v })} />
      <Num label="Spill suppression" value={c.spill} min={0} max={1} step={0.05} onChange={(v) => set({ spill: v })} />
      <label className="vml-chk"><input type="checkbox" checked={c.invert} onChange={(e) => set({ invert: e.target.checked })} /> Invert key</label>
      <button onClick={() => u({ chroma: { ...NO_CHROMA, on: false } })}>Reset chroma key</button>
    </div></details>
  );
}

export function ImgMaskInspector({ studio, l, u }: { studio: LayerStudio; l: Layer; u: U }) {
  const lib = useSyncExternalStore(studio.media.subscribe, studio.media.getState);
  const m = l.fx.imgMask; const images = lib.assets.filter((a) => a.kind === "image");
  const set = (p: Partial<typeof NO_IMGMASK>) => u({ fx: { ...l.fx, imgMask: { ...(m ?? NO_IMGMASK), ...p } } });
  const miss = m?.assetId ? images.find((a) => a.id === m.assetId)?.missing !== false && !images.some((a) => a.id === m.assetId && !a.missing) : false;
  return (
    <details className="vdj-group vdj-tabsec" data-testid="cs-imgmask" open={!!m}><summary><span className="vdj-ico" aria-hidden>◐</span><span className="vdj-sum-t">Image mask</span>{m && <span className="vdj-count">on</span>}</summary><div className="vdj-secbody">
      <label className="vml-sel"><span>Mask image</span><select value={m?.assetId ?? ""} onChange={(e) => { if (!e.target.value) u({ fx: { ...l.fx, imgMask: undefined } }); else set({ assetId: e.target.value }); }} data-testid="cs-mask-asset" aria-label="Mask image"><option value="">— none —</option>{images.map((a) => <option key={a.id} value={a.id}>{a.name}{a.missing ? " (missing)" : ""}</option>)}</select></label>
      {m && <>
        {miss && <p className="vml-msg warn">The mask image is missing — this layer is hidden until it is relinked (it is never shown unmasked).</p>}
        <Sel label="Mode" value={m.mode} opts={["luma", "alpha"]} on={(v) => set({ mode: v as "luma" | "alpha" })} names={{ luma: "Luminance (white shows)", alpha: "Alpha channel" }} />
        <label className="vml-chk"><input type="checkbox" checked={m.invert} onChange={(e) => set({ invert: e.target.checked })} /> Invert</label>
        <Num label="Mask opacity" value={m.opacity} min={0} max={1} step={0.05} onChange={(v) => set({ opacity: v })} />
        <Num label="Position X" value={m.x} min={-0.5} max={1.5} step={0.01} onChange={(v) => set({ x: v })} /><Num label="Position Y" value={m.y} min={-0.5} max={1.5} step={0.01} onChange={(v) => set({ y: v })} />
        <Num label="Scale" value={m.scale} min={0.1} max={4} step={0.05} onChange={(v) => set({ scale: v })} /><Num label="Rotation" value={m.rotation} min={-360} max={360} step={1} onChange={(v) => set({ rotation: v })} unit="°" />
        <Num label="Feather" value={m.feather} min={0} max={0.2} step={0.005} onChange={(v) => set({ feather: v })} />
        <Sel label="Fit" value={m.fit} opts={["fit", "fill"]} on={(v) => set({ fit: v as "fit" | "fill" })} />
      </>}
    </div></details>
  );
}

/** Seekable video timeline: current time, duration, In/Out markers, loop region, restart, speed. Uses the shared transport (muted video only). */
export function VideoScrub({ studio, l, u }: { studio: LayerStudio; l: VideoLayer; u: U }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => (n + 1) % 1e6), 100); return () => clearInterval(t); }, []);
  const v = studio.videoState(l.id);
  const dur = v.durationSec ?? Math.max(l.outPoint ?? 0, l.inPoint + 1, 10); const cur = v.currentSec ?? l.inPoint;
  const pct = (s: number) => `${Math.max(0, Math.min(100, (s / dur) * 100))}%`;
  const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;
  return (
    <div className="cs-vscrub" data-testid="cs-vscrub">
      <div className="cs-vbar" onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); const seek = (x: number) => studio.videoSeek(l.id, Math.max(0, Math.min(dur, ((x - r.left) / r.width) * dur))); seek(e.clientX); const mv = (ev: PointerEvent) => seek(ev.clientX); const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); }; window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up); }} role="slider" aria-label="Video position" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(cur)}>
        <i className="reg" style={{ left: pct(l.inPoint), width: `${Math.max(0, parseFloat(pct(l.outPoint ?? dur)) - parseFloat(pct(l.inPoint)))}%` }} />
        <i className="mk in" style={{ left: pct(l.inPoint) }} title="In point" /><i className="mk out" style={{ left: pct(l.outPoint ?? dur) }} title="Out point" /><i className="ph" style={{ left: pct(cur) }} data-testid="cs-vplayhead" />
      </div>
      <div className="row"><span data-testid="cs-vtime">{fmt(cur)} / {v.durationSec ? fmt(v.durationSec) : "—"}</span>
        <button onClick={() => u({ inPoint: Math.min(cur, (l.outPoint ?? dur) - 0.1) })} title="Set the In marker to the current time">Set In</button><button onClick={() => u({ outPoint: Math.max(cur, l.inPoint + 0.1) })} title="Set the Out marker to the current time">Set Out</button><button onClick={() => u({ inPoint: 0, outPoint: null })}>Clear markers</button>
        <button onClick={() => studio.videoSeek(l.id, Math.max(0, cur - 1 / 30))} title="Back one frame (30 fps step)">◂ frame</button><button onClick={() => studio.videoSeek(l.id, cur + 1 / 30)} title="Forward one frame (30 fps step)">frame ▸</button></div>
      <p className="vml-hint">Preview thumbnails while scrubbing are not generated; the layer shows the exact frame as you drag.</p>
    </div>
  );
}

export function TitleTemplates({ studio }: { studio: LayerStudio }) {
  return (
    <select aria-label="Add title template" value="" onChange={(e) => { if (e.target.value) studio.addTitle(e.target.value); e.target.value = ""; }} data-testid="cs-add-title"><option value="">+ Title template…</option>
      {[...new Set(TITLE_TEMPLATES.map((t) => t.category))].map((c) => <optgroup key={c} label={c}>{TITLE_TEMPLATES.filter((t) => t.category === c).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}</select>
  );
}
export function SvgImport({ studio }: { studio: LayerStudio }) {
  const [msg, setMsg] = useState("");
  return (<label className="cs-svgimp" title="Import a simple SVG as an editable vector shape. Scripts, images and external references are rejected."><button onClick={(e) => (e.currentTarget.nextElementSibling as HTMLInputElement).click()}>Import SVG shape…</button><input type="file" accept=".svg,image/svg+xml" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setMsg(studio.importSvgShape(await f.text(), f.name.replace(/\.svg$/i, ""))); e.target.value = ""; }} />{msg && <small role="status">{msg}</small>}</label>);
}
