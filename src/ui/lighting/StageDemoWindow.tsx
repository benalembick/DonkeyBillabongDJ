/**
 * Floating virtual-stage demo window. Opened from Performance → Rig ("New virtual stage from selection" /
 * "Add selection to stage") or the Virtual Stage tab; available on every Lighting tab, so you can play the rig on one
 * tab and watch colour, movement, gobos, brightness and strobe change here. Read-only previs: it never writes DMX.
 */
import { lazy, Suspense, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useApp } from "../context";
import { useLightingPerformance } from "./LightingPerformanceTab";
import type { StageView } from "../../lighting/stage/types";

const StageViewport3D = lazy(() => import("./StageViewport3D").then((m) => ({ default: m.StageViewport3D })));
const VIEWS: StageView[] = ["perspective", "top", "front"];

export function StageDemoWindow() {
  const { virtualStage: stage, lighting } = useApp();
  const lx = useLightingPerformance(); // re-renders when the Rig selection changes
  const [, redraw] = useState(0);
  const [pos, setPos] = useState({ x: 90, y: 120 });
  const [view, setView] = useState<StageView>("perspective");
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; id: number } | null>(null);
  useEffect(() => stage.on("change", () => redraw((x) => x + 1)), [stage]);
  // Follow the lighting engine (~25 fps) so colour, movement, gobo, brightness and strobe update live.
  useEffect(() => {
    let last = 0;
    const repaint = () => redraw((x) => x + 1);
    const offTick = lighting.on("tick", (now: number) => { if (now - last >= 40) { last = now; repaint(); } });
    const offConfig = lighting.on("config", repaint);
    return () => { offTick(); offConfig(); };
  }, [lighting]);
  const layout = stage.active();
  const fixtures = stage.renderState();
  /** Stage fixture linked to a patched fixture id. */
  const stageIdOf = (patchedId: string | null) => (patchedId ? layout.fixtures.find((f) => f.fixtureId === patchedId)?.id ?? null : null);
  const pick = (stageId: string | null) => {
    setPicked(stageId);
    const patched = stageId ? layout.fixtures.find((f) => f.id === stageId)?.fixtureId : null;
    if (patched) lx.selectFixture(patched, "only"); // selecting here selects the light in Performance too
  };
  const rigSel = lx.selection().fixtures;
  // Highlight: what the pointer is over in the Rig, else the single light selected there, else the last one clicked here.
  const highlighted = stageIdOf(stage.hoverFixtureId) ?? (rigSel.length === 1 ? stageIdOf(rigSel[0]) : null) ?? picked;
  const rigIds = () => {
    const ids = new Set<string>(lx.selection().fixtures);
    for (const f of lx.targets()) ids.add(f.id);
    return [...ids];
  };
  const addSelection = () => {
    const ids = rigIds();
    if (!ids.length) return setNote("Select lights in the Rig first.");
    const n = stage.addPatchedToActive(ids);
    setNote(n ? `${n} light${n === 1 ? "" : "s"} added.` : "Those lights are already on this stage.");
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button,select")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, left: pos.x, top: pos.y, id: e.pointerId };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setPos({ x: Math.max(0, d.left + e.clientX - d.x), y: Math.max(0, d.top + e.clientY - d.y) });
  };
  return (
    <div className="l8-demo" style={{ left: pos.x, top: pos.y }} role="dialog" aria-label="Virtual stage demo">
      <div className="l8-demo-title" onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <strong>Virtual stage · {layout.name}</strong>
        <select aria-label="Stage" value={layout.id} onChange={(e) => stage.select(e.target.value)}>
          {stage.list().map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <span className="l8-demo-views">
          {VIEWS.map((v) => <button key={v} className={view === v ? "active" : ""} onClick={() => { setView(v); stage.setView(v); }}>{v}</button>)}
        </span>
        <button onClick={addSelection} title="Add the lights selected in Performance → Rig to this stage">＋ Add rig selection</button>
        <span className="l8-demo-note">{note}</span>
        <button aria-label="Close stage window" onClick={() => stage.setDemoOpen(false)}>Close</button>
      </div>
      <Suspense fallback={<div className="l7-stage-loading">Starting 3D renderer…</div>}>
        <StageViewport3D popup layout={layout} fixtures={fixtures} view={view} quality={stage.quality} selected={highlighted} editable={false} transformTool="translate" onSelect={pick} onMove={() => undefined} />
      </Suspense>
      <ul className="l8-demo-values" aria-label="Live fixture values">
        {fixtures.length === 0 && <li className="hint">No lights on this stage yet — use “Add rig selection”.</li>}
        {fixtures.map((f) => (
          <li key={f.id} title={`${f.name} — click to select`} className={f.id === highlighted ? "hl" : ""} onClick={() => pick(f.id)} onMouseEnter={() => stage.setHover(f.fixtureId)} onMouseLeave={() => stage.setHover(null)}>
            <i style={{ background: f.colour, opacity: Math.max(.15, f.brightness) }} />
            <b>{f.name}</b>
            <span>{Math.round(f.brightness * 100)}%</span>
            {(f.kind === "moving-head" || f.kind === "multibeam") && <span>pan {Math.round(f.pan * 100)} · tilt {Math.round(f.tilt * 100)}</span>}
            {f.gobo > 0.01 && <span>gobo {Math.round(f.gobo * 8)}</span>}
            {f.strobe > 0.04 && <span className="l8-demo-strobe">strobe {(1 + f.strobe * 11).toFixed(0)} Hz</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
