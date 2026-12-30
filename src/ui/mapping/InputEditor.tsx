/** Input mode: the selected surface's source picture, with the region it takes from that picture. */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { bounds, fullInput, pointInPolygon, rectPoints, translate, type Pt, type Surface } from "../../mapping/model";
import { drawSource } from "../../mapping/renderer";
import { mappingStore } from "../../mapping/store";

export interface Picture { el: CanvasImageSource | null; w: number; h: number }
const clamp01 = (p: Pt): Pt => ({ x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) });
const isRect = (q: Pt[]) => Math.abs(q[0]!.y - q[1]!.y) < 1e-6 && Math.abs(q[2]!.y - q[3]!.y) < 1e-6 && Math.abs(q[0]!.x - q[3]!.x) < 1e-6 && Math.abs(q[1]!.x - q[2]!.x) < 1e-6;

export function InputEditor({ surface, others, picture }: { surface: Surface; others: Surface[]; picture: (s: Surface) => Picture }) {
  const store = mappingStore();
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 700, h: 400 });
  const [dims, setDims] = useState({ w: 512, h: 512 });
  const [free, setFree] = useState(false);
  const drag = useRef<{ index: number | null; start: Pt; orig: Pt[] } | null>(null);
  const latest = useRef({ surface, picture }); latest.current = { surface, picture };
  const input = surface.source.input;
  const real = surface.source.type === "media" || surface.source.type === "vdj";

  useEffect(() => {
    const el = boxRef.current!; const fit = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, []);
  // The picture is redrawn about 15 times a second so moving sources can be followed.
  useEffect(() => {
    const generated = document.createElement("canvas"); generated.width = generated.height = 512;
    const draw = () => {
      const c = canvasRef.current; if (!c) return; const { surface: s, picture: p } = latest.current;
      let src = p(s);
      if (!src.el) { drawSource(generated.getContext("2d")!, s, (performance.now() / 1000) * s.source.speed, performance.now() / 500); src = { el: generated, w: 512, h: 512 }; }
      const k = Math.min(1, 1280 / src.w); const w = Math.max(1, Math.round(src.w * k)), h = Math.max(1, Math.round(src.h * k));
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const x = c.getContext("2d")!; x.clearRect(0, 0, w, h); x.drawImage(src.el!, 0, 0, w, h);
      setDims((d) => (d.w === src.w && d.h === src.h ? d : { w: src.w, h: src.h }));
    };
    draw(); const t = setInterval(draw, 66); return () => clearInterval(t);
  }, []);

  const aspect = dims.w / dims.h;
  const w = Math.max(160, Math.min(box.w - 40, (box.h - 40) * aspect)), h = w / aspect, ox = (box.w - w) / 2, oy = (box.h - h) / 2;
  const toNorm = (e: ReactPointerEvent): Pt => { const r = boxRef.current!.getBoundingClientRect(); return { x: (e.clientX - r.left - ox) / w, y: (e.clientY - r.top - oy) / h }; };
  const path = (q: Pt[]) => q.map((p) => `${ox + p.x * w},${oy + p.y * h}`).join(" ");
  const set = (next: Pt[]) => store.update([surface.id], (s) => ({ ...s, source: { ...s.source, input: next } }));

  const down = (e: ReactPointerEvent, index: number | null) => {
    e.stopPropagation(); const p = toNorm(e);
    if (surface.locked || (index === null && !pointInPolygon(p, input))) return;
    drag.current = { index, start: p, orig: input }; store.begin(); boxRef.current!.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current; if (!d) return; const p = toNorm(e);
    if (d.index === null) {
      const bb = bounds(d.orig); const dx = Math.min(1 - bb.x - bb.w, Math.max(-bb.x, p.x - d.start.x)), dy = Math.min(1 - bb.y - bb.h, Math.max(-bb.y, p.y - d.start.y));
      set(translate(d.orig, dx, dy));
    } else if (!free && isRect(d.orig)) {
      // Keep it a rectangle: the opposite corner stays put.
      const o = d.orig[(d.index + 2) % 4]!, q = clamp01(p);
      const xs = d.index === 0 || d.index === 3 ? [Math.min(q.x, o.x - 0.02), o.x] : [o.x, Math.max(q.x, o.x + 0.02)];
      const ys = d.index < 2 ? [Math.min(q.y, o.y - 0.02), o.y] : [o.y, Math.max(q.y, o.y + 0.02)];
      set(rectPoints(xs[0]!, ys[0]!, xs[1]! - xs[0]!, ys[1]! - ys[0]!));
    } else set(d.orig.map((v, i) => (i === d.index ? clamp01(p) : v)));
  };
  const up = () => { if (drag.current) { drag.current = null; store.end(); } };

  const preset = (label: string, q: Pt[]) => <button type="button" disabled={surface.locked} onClick={() => set(q)}>{label}</button>;
  return (
    <div className="pm-input">
      <div className="pm-tools">
        <strong className="pm-mode-tag">INPUT</strong><span>which part of the picture <b>{surface.name}</b> shows</span>
        <span className="pm-grow" />
        <label><input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} /> Free corners</label>
        {preset("Whole picture", fullInput())}
        {preset("Left half", rectPoints(0, 0, 0.5, 1))}
        {preset("Right half", rectPoints(0.5, 0, 0.5, 1))}
        {preset("Top half", rectPoints(0, 0, 1, 0.5))}
        {preset("Bottom half", rectPoints(0, 0.5, 1, 0.5))}
        <button type="button" disabled={surface.locked} title="Turn the picture a quarter turn" onClick={() => set([input[3]!, input[0]!, input[1]!, input[2]!])}>Turn 90°</button>
      </div>
      <div ref={boxRef} className="pm-stage input" onPointerDown={(e) => down(e, null)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <canvas ref={canvasRef} className="pm-source" style={{ left: ox, top: oy, width: w, height: h }} />
        <svg className="pm-overlay" width={box.w} height={box.h} aria-label="Input region" role="application">
          {others.map((o) => <polygon key={o.id} className="pm-outline" points={path(o.source.input)} />)}
          <path className="pm-shade" fillRule="evenodd" d={`M${ox},${oy}h${w}v${h}h${-w}Z M${path(input).split(" ").join(" L")}Z`} />
          <polygon className="pm-region" points={path(input)} />
          {input.map((p, i) => <g key={i}><circle className="pm-vertex in" cx={ox + p.x * w} cy={oy + p.y * h} r={8} onPointerDown={(e) => down(e, i)} /><text x={ox + p.x * w + 11} y={oy + p.y * h - 9}>{["TL", "TR", "BR", "BL"][i]}</text></g>)}
        </svg>
      </div>
      <footer className="pm-status"><span>Drag inside the region to move it, or drag a corner. Picture: {dims.w} × {dims.h}{real ? "" : " (generated)"}.</span></footer>
    </div>
  );
}
