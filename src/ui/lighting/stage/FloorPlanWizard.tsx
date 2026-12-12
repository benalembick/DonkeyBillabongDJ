/** Floor plan → editable 3D: import, calibrate, trace, then generate ordinary stage objects. */
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { isValidPolygon, moveAnnotationVertex } from "../../../lighting/stage/capture";
import { importStagePhoto } from "../../../lighting/stage/assets";
import { generatePlanObjects, newFloorPlan, planDistance, planElementValid, planOrigin, planScale, PLAN_KINDS, setSegmentLength, snapPlanPoint } from "../../../lighting/stage/floorPlan";
import { formatLength } from "../../../lighting/stage/tools";
import { stageTemplate } from "../../../lighting/stage/templates";
import type { StageFloorPlan, StageImagePoint, StagePlanDefaults, StagePlanElement, StagePlanElementKind, VenueLayout } from "../../../lighting/stage/types";
import { useApp } from "../../context";
import { NumberField, PhotoCanvas, StageDialog, svgPoints, uid } from "./common";

const StageViewport3D = lazy(() => import("../StageViewport3D").then((m) => ({ default: m.StageViewport3D })));
const DRAFT_KEY = "dbdj.virtual-stage.floorplan-draft.v1";
type Mode = "select" | "calibrate" | "origin" | "trace";

const DEFAULT_FIELDS: [keyof StagePlanDefaults, string][] = [["wallHeight", "Wall height"], ["wallThickness", "Wall thickness"], ["ceilingHeight", "Ceiling height"], ["stageHeight", "Stage height"], ["platformHeight", "Platform height"], ["doorHeight", "Door height"], ["windowHeight", "Window height"], ["windowSill", "Window sill height"], ["trussHeight", "Truss height"], ["mountHeight", "Stand mounting height"]];

const readDraft = (): StageFloorPlan | null => {
  try { const plan = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as StageFloorPlan | null; return plan?.schemaVersion === 1 ? plan : null; } catch { return null; }
};

export function FloorPlanWizard({ target, close, done }: { target: "current" | "new"; close: () => void; done: () => void }) {
  const { virtualStage: stage } = useApp();
  const current = stage.active();
  const [plan, setPlan] = useState<StageFloorPlan | null>(() => (target === "current" ? current.floorPlan : null) ?? readDraft());
  const [history, setHistory] = useState<StagePlanElement[][]>([]);
  const [future, setFuture] = useState<StagePlanElement[][]>([]);
  const [mode, setMode] = useState<Mode>("calibrate");
  const [kind, setKind] = useState<StagePlanElementKind>("external-wall");
  const [rectangle, setRectangle] = useState(false);
  const [drawing, setDrawing] = useState<StageImagePoint[]>([]);
  const [hover, setHover] = useState<StageImagePoint | null>(null);
  const [calibration, setCalibration] = useState<StageImagePoint[]>([]);
  const [distance, setDistance] = useState(5);
  const [unit, setUnit] = useState<"m" | "ft">("m");
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; vertex: number; before: StagePlanElement[] } | null>(null);
  const [snap, setSnap] = useState({ endpoint: true, angle: true, grid: false });
  const [view, setView] = useState<"perspective" | "top" | "front" | "left">("perspective");
  const [overwrite, setOverwrite] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    try { if (plan) localStorage.setItem(DRAFT_KEY, JSON.stringify(plan)); } catch { setMessage("The draft is too large to auto-save; finish or keep this window open."); }
  }, [plan]);

  const update = (patch: Partial<StageFloorPlan>) => setPlan((p) => (p ? { ...p, ...patch } : p));
  const commit = (elements: StagePlanElement[], before = plan!.elements) => { setHistory((h) => [...h.slice(-49), before]); setFuture([]); update({ elements }); };
  const undo = () => { const prior = history.at(-1); if (!prior || !plan) return; setFuture((f) => [plan.elements, ...f]); setHistory((h) => h.slice(0, -1)); update({ elements: prior }); };
  const redo = () => { const next = future[0]; if (!next || !plan) return; setHistory((h) => [...h, plan.elements]); setFuture((f) => f.slice(1)); update({ elements: next }); };

  const load = async (file: File | undefined) => {
    if (!file) return;
    try {
      setMessage("Storing floor plan locally…");
      const photo = await importStagePhoto(file, 1600);
      setPlan((p) => (p ? { ...p, photo } : newFloorPlan(photo)));
      setMode("calibrate"); setMessage("Click two points a known distance apart, enter the length, then Set scale.");
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };

  const shape = PLAN_KINDS[kind].shape;
  const finishDrawing = (points = drawing, closed = false) => {
    // Double-clicking to finish records the same point twice; drop consecutive duplicates.
    const clean = points.filter((p, i) => i === 0 || Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) > .004);
    const element: StagePlanElement = { id: uid("plan"), kind, label: PLAN_KINDS[kind].label, points: clean, ...(closed ? { closed: true } : {}) };
    if (!planElementValid(element)) { setMessage(shape === "area" ? "An area needs at least three points and cannot cross itself." : "Add at least two points."); return; }
    commit([...plan!.elements, element]); setSelected(element.id); setDrawing([]); setMessage("");
  };

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).matches?.("input, select, textarea")) return;
      if (event.key === "Enter" && drawing.length) finishDrawing();
      else if (event.key === "Escape") { setDrawing([]); setCalibration([]); }
      else if (event.key === "Backspace" && drawing.length) setDrawing((d) => d.slice(0, -1));
      else if ((event.key === "Delete" || event.key === "Backspace") && selected && plan) { commit(plan.elements.filter((e) => e.id !== selected)); setSelected(null); }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.shiftKey ? redo() : undo(); }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") redo();
      else return;
      event.preventDefault(); event.stopPropagation();
    };
    // Capture phase, so the stage's own undo shortcut underneath does not also fire.
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });

  const snapped = (p: StageImagePoint, free: boolean, previous = drawing.at(-1), ignore?: { element: string; vertex: number }) =>
    !plan || free ? p : snapPlanPoint(p, plan, snap, previous, ignore);

  const down = (raw: StageImagePoint, free: boolean) => {
    if (!plan) return;
    if (mode === "calibrate") { setCalibration((c) => (c.length >= 2 ? [raw] : [...c, raw])); return; }
    if (mode === "origin") { update({ origin: raw }); setMode("trace"); return; }
    if (mode !== "trace") { setSelected(null); return; }
    const p = snapped(raw, free);
    if (shape === "point") { commit([...plan.elements, { id: uid("plan"), kind, label: PLAN_KINDS[kind].label, points: [p] }]); return; }
    const first = drawing[0];
    const nearFirst = first && drawing.length >= 3 && Math.hypot(raw.x - first.x, raw.y - first.y) < .02;
    if (nearFirst && shape !== "segment") { finishDrawing(drawing, shape === "polyline"); return; }
    if (shape === "area" && rectangle && first) { finishDrawing([first, { x: p.x, y: first.y }, p, { x: first.x, y: p.y }]); return; }
    const next = [...drawing, p];
    if (shape === "segment" && next.length === 2) { finishDrawing(next); return; }
    setDrawing(next);
  };

  const move = (raw: StageImagePoint, free: boolean) => {
    if (!plan) return;
    if (drag) {
      const element = plan.elements.find((e) => e.id === drag.id);
      if (!element) return;
      const p = snapped(raw, free, undefined, { element: drag.id, vertex: drag.vertex });
      const moved = moveAnnotationVertex({ id: element.id, type: "custom-surface", shape: "polygon", label: "", points: element.points, visible: true }, drag.vertex, p);
      if (PLAN_KINDS[element.kind].shape === "area" && !isValidPolygon(moved.points)) return;
      update({ elements: plan.elements.map((e) => (e.id === element.id ? { ...e, points: moved.points } : e)) });
    } else if (drawing.length) setHover(snapped(raw, free));
  };

  const geometry = useMemo(() => (plan ? generatePlanObjects(plan) : null), [plan]);
  const preview = useMemo((): VenueLayout | null => {
    if (!geometry) return null;
    const base = stageTemplate("Empty custom venue");
    base.id = "plan-preview"; base.name = "Floor plan preview"; base.room = geometry.room; base.shell = { walls: false, stage: false };
    base.objects = geometry.objects;
    return base;
  }, [geometry]);
  const regeneration = useMemo(() => (plan && target === "current" && current.floorPlan ? stage.previewFloorPlan(plan) : null), [plan, target]);

  const scale = plan ? planScale(plan) : null;
  const element = plan?.elements.find((e) => e.id === selected) ?? null;
  const patchElement = (patch: Partial<StagePlanElement>) => commit(plan!.elements.map((e) => (e.id === selected ? { ...e, ...patch } : e)));
  const origin = plan ? planOrigin(plan) : null;
  const aspect = plan ? plan.photo.width / plan.photo.height : 1.5;
  const gridPixels = plan && scale ? plan.gridSize / scale.metresPerPixel : 0;

  const apply = () => {
    if (!plan) return;
    if (target === "new") stage.createFromFloorPlan(plan); else stage.applyFloorPlan(plan, overwrite);
    localStorage.removeItem(DRAFT_KEY);
    done();
  };

  return (
    <StageDialog title="Floor Plan to 3D" subtitle="Draft saves automatically · virtual only" close={close} closeLabel="Save draft & exit" wide>
      <div className="l9-split triple">
        <aside className="l9-side">
          <label className="capture-file">{plan ? "Replace floor plan image" : "Choose floor plan (JPEG, PNG, WebP)"}<input type="file" accept="image/jpeg,image/png,image/webp,.pdf" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} /></label>
          {plan && (
            <>
              <button onClick={() => { localStorage.removeItem(DRAFT_KEY); setPlan(null); setHistory([]); setSelected(null); setDrawing([]); }}>Discard plan</button>
              <p className={scale!.calibrated ? "capture-success" : "l9-warn"}>{scale!.calibrated ? "Calibrated." : "NOT CALIBRATED — all dimensions are placeholders."}</p>
              <div className="capture-button-row">
                {(["calibrate", "origin", "trace", "select"] as Mode[]).map((m) => <button key={m} className={mode === m ? "active" : ""} onClick={() => { setMode(m); setDrawing([]); }}>{m === "calibrate" ? "Scale" : m === "origin" ? "Origin" : m === "trace" ? "Trace" : "Edit"}</button>)}
              </div>
              {mode === "calibrate" && (
                <section>
                  <p className="hint">Click both ends of a known length ({calibration.length}/2).</p>
                  <NumberField label="Real distance" value={distance} min={.01} onChange={setDistance} />
                  <label>Units<select value={unit} onChange={(e) => setUnit(e.target.value as "m" | "ft")}><option value="m">metres</option><option value="ft">feet</option></select></label>
                  <button className="primary" disabled={calibration.length !== 2} onClick={() => { update({ calibration: { a: calibration[0], b: calibration[1], distance, unit } }); setCalibration([]); setMode("trace"); setMessage("Scale set. Trace walls and areas."); }}>Set scale</button>
                </section>
              )}
              {mode === "origin" && <p className="hint">Click the point that should be the centre of the stage coordinates. By default it is the centre of what you trace.</p>}
              {mode === "trace" && (
                <section>
                  <div className="capture-tool-grid">
                    {(Object.keys(PLAN_KINDS) as StagePlanElementKind[]).map((k) => <button key={k} className={kind === k ? "active" : ""} onClick={() => { setKind(k); setDrawing([]); }}><i style={{ background: PLAN_KINDS[k].colour }} />{PLAN_KINDS[k].label}</button>)}
                  </div>
                  {shape === "area" && <label><input type="checkbox" checked={rectangle} onChange={(e) => { setRectangle(e.target.checked); setDrawing([]); }} /> Draw as rectangle (two opposite corners)</label>}
                  <p className="capture-instruction">{shape === "point" ? "Click each position." : shape === "segment" ? "Click both ends." : shape === "polyline" ? "Click each corner. Enter or double-click ends the run; click the first point to close the room." : rectangle ? "Click two opposite corners." : "Click each corner, then click the first point or press Enter."}</p>
                </section>
              )}
              <div className="capture-button-row"><button disabled={!history.length} onClick={undo}>Undo</button><button disabled={!future.length} onClick={redo}>Redo</button></div>
              <details open><summary>Snapping &amp; plan</summary>
                <label><input type="checkbox" checked={snap.endpoint} onChange={(e) => setSnap({ ...snap, endpoint: e.target.checked })} /> Snap to endpoints</label>
                <label><input type="checkbox" checked={snap.angle} onChange={(e) => setSnap({ ...snap, angle: e.target.checked })} /> Snap to 45° angles</label>
                <label><input type="checkbox" checked={snap.grid} onChange={(e) => setSnap({ ...snap, grid: e.target.checked })} /> Snap to grid</label>
                <NumberField label="Grid (m)" value={plan.gridSize} min={.1} onChange={(gridSize) => update({ gridSize: Math.max(.1, gridSize) })} />
                <NumberField label="Rotate plan (°)" value={plan.rotation} step={1} onChange={(rotation) => update({ rotation })} />
                <label>Plan opacity<input type="range" min=".1" max="1" step=".05" value={plan.opacity} onChange={(e) => update({ opacity: Number(e.target.value) })} /></label>
                <small>Hold Shift while clicking or dragging to ignore snapping.</small>
              </details>
              <details><summary>Heights &amp; thickness (m)</summary>
                {DEFAULT_FIELDS.map(([k, label]) => <NumberField key={k} label={label} value={plan.defaults[k] as number} min={0} onChange={(v) => update({ defaults: { ...plan.defaults, [k]: v } })} />)}
                <label><input type="checkbox" checked={plan.defaults.ceiling} onChange={(e) => update({ defaults: { ...plan.defaults, ceiling: e.target.checked } })} /> Add a ceiling</label>
              </details>
            </>
          )}
        </aside>
        <main className="l9-main">
          {!plan ? (
            <label className="capture-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void load(e.dataTransfer.files[0]); }}>
              <strong>Drop a floor plan image</strong><span>A scan, export or photo of a drawing taken straight on.</span>
              <input hidden type="file" accept="image/jpeg,image/png,image/webp,.pdf" onChange={(e) => void load(e.target.files?.[0])} /><em>Choose image</em>
            </label>
          ) : (
            <PhotoCanvas src={plan.photo.previewDataUrl} aspect={aspect} opacity={plan.opacity}
              onDown={(p, e) => down(p, e.shiftKey)} onMove={(p, e) => move(p, e.shiftKey)}
              onUp={() => { if (drag) { setHistory((h) => [...h, drag.before]); setFuture([]); setDrag(null); } }}
              onDoubleClick={() => { if (mode === "trace" && drawing.length >= 2 && shape !== "point") finishDrawing(); }}>
              {gridPixels > 8 && origin && (
                <g stroke="#6aa6ff" strokeWidth="1" opacity=".28">
                  {Array.from({ length: Math.ceil(plan.photo.width / gridPixels) + 1 }, (_, i) => { const x = (((origin.x * plan.photo.width) % gridPixels) + i * gridPixels) / plan.photo.width * 1000; return <line key={`x${i}`} x1={x} x2={x} y1="0" y2="1000" />; })}
                  {Array.from({ length: Math.ceil(plan.photo.height / gridPixels) + 1 }, (_, i) => { const y = (((origin.y * plan.photo.height) % gridPixels) + i * gridPixels) / plan.photo.height * 1000; return <line key={`y${i}`} x1="0" x2="1000" y1={y} y2={y} />; })}
                </g>
              )}
              {plan.elements.map((e) => {
                const info = PLAN_KINDS[e.kind]; const active = e.id === selected;
                return (
                  <g key={e.id} onPointerDown={(event) => { if (mode !== "select") return; event.stopPropagation(); setSelected(e.id); }}>
                    {info.shape === "point" ? <circle cx={e.points[0].x * 1000} cy={e.points[0].y * 1000} r={active ? 16 : 11} fill={info.colour} />
                      : info.shape === "area" ? <polygon points={svgPoints(e.points)} fill={`${info.colour}30`} stroke={info.colour} strokeWidth={active ? 7 : 4} />
                      : <polyline points={svgPoints(e.closed ? [...e.points, e.points[0]] : e.points)} fill="none" stroke={info.colour} strokeWidth={active ? 11 : 7} />}
                    {active && e.points.map((p, i) => <circle key={i} cx={p.x * 1000} cy={p.y * 1000} r="10" fill="#fff" stroke={info.colour} strokeWidth="5" onPointerDown={(event) => { event.stopPropagation(); setMode("select"); setDrag({ id: e.id, vertex: i, before: plan.elements }); }} />)}
                  </g>
                );
              })}
              {drawing.length > 0 && <polyline points={svgPoints(hover ? [...drawing, hover] : drawing)} fill="none" stroke={PLAN_KINDS[kind].colour} strokeWidth="4" strokeDasharray="12 8" />}
              {drawing.map((p, i) => <circle key={i} cx={p.x * 1000} cy={p.y * 1000} r="8" fill={PLAN_KINDS[kind].colour} />)}
              {calibration.map((p, i) => <circle key={`c${i}`} cx={p.x * 1000} cy={p.y * 1000} r="10" fill="#ffe06b" />)}
              {plan.calibration && <line x1={plan.calibration.a.x * 1000} y1={plan.calibration.a.y * 1000} x2={plan.calibration.b.x * 1000} y2={plan.calibration.b.y * 1000} stroke="#ffe06b" strokeWidth="4" strokeDasharray="10 8" />}
              {origin && <g stroke="#ff5d6c" strokeWidth="4"><line x1={origin.x * 1000 - 18} x2={origin.x * 1000 + 18} y1={origin.y * 1000} y2={origin.y * 1000} /><line y1={origin.y * 1000 - 24} y2={origin.y * 1000 + 24} x1={origin.x * 1000} x2={origin.x * 1000} /></g>}
            </PhotoCanvas>
          )}
          {drawing.length > 0 && plan && hover && <p className="hint">Current segment: {formatLength(planDistance(drawing.at(-1)!, hover, plan), current.units)}{scale!.calibrated ? "" : " (uncalibrated)"}</p>}
          {preview && (
            <>
              <div className="capture-view-switch">{(["perspective", "top", "front", "left"] as const).map((v) => <button key={v} className={view === v ? "active" : ""} onClick={() => setView(v)}>{v}</button>)}</div>
              <div className="l9-preview short">
                <Suspense fallback={<div>Updating 3D…</div>}>
                  <StageViewport3D layout={preview} fixtures={[]} view={view} quality="low" selected={null} selectedObject={preview.objects.find((o) => o.planElementId === selected)?.id ?? null} editable={false} transformTool="translate" onSelect={() => undefined} onMove={() => undefined}
                    onSelectObject={(id) => { const o = preview.objects.find((x) => x.id === id); if (o?.planElementId) { setSelected(o.planElementId); setMode("select"); } }} />
                </Suspense>
              </div>
            </>
          )}
        </main>
        <aside className="l9-side">
          {plan && (
            <>
              <h4>Traced items ({plan.elements.length})</h4>
              <ul className="l9-list">
                {plan.elements.map((e) => <li key={e.id} className={e.id === selected ? "active" : ""}><button onClick={() => { setSelected(e.id); setMode("select"); }}>{e.label}</button><button className="danger" aria-label={`Delete ${e.label}`} onClick={() => commit(plan.elements.filter((x) => x.id !== e.id))}>×</button></li>)}
              </ul>
              {element && (
                <section>
                  <h4>{PLAN_KINDS[element.kind].label}</h4>
                  <label>Name<input value={element.label} onChange={(e) => patchElement({ label: e.target.value })} /></label>
                  {element.kind !== "performance-area" && element.kind !== "audience-area" && element.kind !== "zone" && <NumberField label={element.kind === "truss" ? "Height above floor (m)" : "Height (m)"} value={element.height ?? (element.kind === "truss" ? plan.defaults.trussHeight : generatePlanObjects({ ...plan, elements: [element] }).objects[0]?.size.z ?? 0)} min={.02} onChange={(height) => patchElement({ height })} />}
                  {element.kind === "truss" && <small>Height is the truss centre above the floor.</small>}
                  {(element.kind === "external-wall" || element.kind === "internal-wall" || element.kind === "door" || element.kind === "window") && <NumberField label="Thickness (m)" value={element.thickness ?? plan.defaults.wallThickness} min={.02} onChange={(thickness) => patchElement({ thickness })} />}
                  {(element.kind === "door" || element.kind === "window") && <NumberField label="Width (m)" value={element.width ?? planDistance(element.points[0], element.points[1], plan)} min={.1} onChange={(width) => patchElement({ width })} />}
                  {(element.kind === "column" || element.kind === "speaker" || element.kind === "stand") && <><NumberField label="Width (m)" value={element.width ?? (element.kind === "stand" ? 1.4 : element.kind === "column" ? .35 : .65)} min={.05} onChange={(width) => patchElement({ width })} /><NumberField label="Depth (m)" value={element.depth ?? (element.kind === "stand" ? .9 : element.kind === "column" ? element.width ?? .35 : .6)} min={.05} onChange={(depth) => patchElement({ depth })} /></>}
                  {PLAN_KINDS[element.kind].shape !== "point" && element.points.slice(1).map((p, i) => (
                    <NumberField key={i} label={`Segment ${i + 1} length (m)`} value={planDistance(element.points[i], p, plan)} min={.05} onChange={(m) => commit(plan.elements.map((x) => (x.id === element.id ? setSegmentLength(x, i, m, plan) : x)))} />
                  ))}
                  {element.kind === "door" && <small>Doors and windows are shown on the wall surface; openings are not cut through the wall.</small>}
                </section>
              )}
              {geometry?.unresolved.map((u) => <p className="l9-warn" key={u}>{u}</p>)}
              {regeneration && (
                <section className="l9-regeneration">
                  <h4>Changes to the current stage</h4>
                  <p>{regeneration.add.length} new · {regeneration.update.length} updated · {regeneration.remove.length} removed · {regeneration.unchanged} unchanged</p>
                  {(regeneration.edited.length > 0 || regeneration.deletedByUser.length > 0) && (
                    <>
                      <p className="l9-warn">{regeneration.edited.length} object(s) you edited and {regeneration.deletedByUser.length} you deleted will be left as they are.</p>
                      <label><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> Replace my manual changes with the plan</label>
                    </>
                  )}
                </section>
              )}
              <p className="hint">To add photos to walls, stage front or booth: generate, select the object, then use <b>Photo surface</b> in the inspector.</p>
            </>
          )}
        </aside>
      </div>
      {message && <p className="capture-message" role="status">{message}</p>}
      <footer><button onClick={close}>Save draft &amp; exit</button><span /><button className="success" disabled={!plan?.elements.length} onClick={apply}>{target === "new" ? "Create venue from plan" : `Apply to ${current.name}`}</button></footer>
    </StageDialog>
  );
}
