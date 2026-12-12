/**
 * Multi-photo stage builder. Every photograph refers to the one shared scene: outlines are linked to
 * existing objects and fixtures (never merged automatically), and each photo keeps its own camera.
 */
import { useEffect, useState } from "react";
import { annotationBounds, annotationToObject, imagePointToStage, isValidPolygon, metresPerNormalisedUnit } from "../../../lighting/stage/capture";
import { importStagePhoto } from "../../../lighting/stage/assets";
import { controlCandidates, pixelRay, PRIMARY_REFERENCE_ID, projectPoint, referencePhotos, solveCamera, suggestAssociations, triangulate, type CameraSolution } from "../../../lighting/stage/multiPhoto";
import { formatLength } from "../../../lighting/stage/tools";
import type { StageAnnotationType, StageImagePoint, StageObject, StagePhotoMatch, StagePoint, StageReferenceAnnotation, StageReferencePhoto, StageViewpoint, VenueLayout } from "../../../lighting/stage/types";
import { useApp } from "../../context";
import { NumberField, PhotoCanvas, StageDialog, svgPoints, uid } from "./common";

const VIEWPOINTS: [StageViewpoint, string][] = [["front", "Front view"], ["rear", "Rear view"], ["left", "Left view"], ["right", "Right view"], ["front-left", "Front-left perspective"], ["front-right", "Front-right perspective"], ["elevated", "Elevated view"], ["close-up", "Close-up equipment"], ["custom", "Custom viewpoint"]];
const MARKS: [StageAnnotationType, string, "point" | "rectangle" | "polygon"][] = [["dj-booth", "DJ booth", "rectangle"], ["truss", "Lighting truss", "rectangle"], ["speaker", "Speaker", "rectangle"], ["lighting-stand", "Lighting stand", "rectangle"], ["raised-platform", "Platform", "polygon"], ["back-wall", "Wall", "polygon"], ["led-screen", "Screen", "rectangle"], ["custom-object", "Custom object", "rectangle"], ["fixture", "Light", "point"]];
type Mode = "view" | "align" | "mark" | "measure";

/** A starting camera for a viewpoint, framing the stage. Only a starting point for alignment. */
export function viewpointCamera(layout: VenueLayout, viewpoint: StageViewpoint): StagePhotoMatch {
  const { room } = layout; const span = Math.max(room.width, room.depth);
  const target: StagePoint = { x: 0, y: room.depth * .2, z: Math.min(1.4, room.height / 2) };
  const x = viewpoint === "left" ? -span * .8 : viewpoint === "right" ? span * .8 : viewpoint === "front-left" ? -span * .5 : viewpoint === "front-right" ? span * .5 : 0;
  const y = viewpoint === "rear" ? room.depth * .5 + span * .4 : viewpoint === "left" || viewpoint === "right" ? target.y : viewpoint === "close-up" ? -room.depth * .1 : -span * .75;
  const z = viewpoint === "elevated" ? room.height * 1.1 : 1.7;
  const position = { x, y, z };
  return { position, target, fieldOfView: 55, cameraHeight: z, approximate: true, overlayOpacity: .5, original: { position, target, fieldOfView: 55, cameraHeight: z } };
}

export function ReferencePhotoPanel({ close, view3d }: { close: () => void; view3d: () => void }) {
  const { virtualStage: stage, lighting } = useApp();
  const [, redraw] = useState(0);
  useEffect(() => stage.on("change", () => redraw((x) => x + 1)), [stage]);
  const layout = stage.active();
  const photos = referencePhotos(layout);
  const reference = photos.find((r) => r.id === layout.activeReferenceId) ?? photos[0];
  const [mode, setMode] = useState<Mode>("view");
  const [markType, setMarkType] = useState<StageAnnotationType>("dj-booth");
  const [drawing, setDrawing] = useState<StageImagePoint[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [anchor, setAnchor] = useState("");
  const [custom, setCustom] = useState<StagePoint>({ x: 0, y: 0, z: 0 });
  const [solution, setSolution] = useState<CameraSolution | null>(null);
  const [measureLength, setMeasureLength] = useState(2);
  const [showScene, setShowScene] = useState(true);
  const [message, setMessage] = useState("");
  const aspect = reference ? reference.photo.width / reference.photo.height : 1.5;
  const camera = reference?.camera;
  const annotation = reference?.annotations.find((a) => a.id === selected) as StageReferenceAnnotation | undefined;
  const candidates = controlCandidates(layout);

  const patch = (change: Partial<Omit<StageReferencePhoto, "id">>) => reference && stage.updateReference(reference.id, change);
  const patchAnnotation = (id: string, change: Partial<StageReferenceAnnotation>) => patch({ annotations: reference!.annotations.map((a) => (a.id === id ? { ...a, ...change } : a)) });
  const patchCamera = (change: Partial<StagePhotoMatch>) => patch({ camera: { ...camera!, ...change, approximate: true }, ...(reference!.id === PRIMARY_REFERENCE_ID ? {} : { calibration: "manual", solveError: undefined }) });
  const choose = (id: string) => { stage.selectReference(id); setSelected(null); setDrawing([]); setSolution(null); setMessage(""); };

  const addPhotos = async (files: File[]) => {
    for (const file of files) {
      try {
        setMessage(`Storing ${file.name}…`);
        const photo = await importStagePhoto(file);
        stage.addReference({ id: uid("reference"), name: photo.name, viewpoint: "front", photo, camera: viewpointCamera(stage.active(), "front"), calibration: "default", annotations: [], measurements: [], controlPoints: [], visible: true });
        setMessage("Choose its viewpoint, then align the camera.");
      } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    }
  };
  const replace = async (file: File | undefined) => {
    if (!file || !reference) return;
    try {
      const photo = await importStagePhoto(file);
      // Same photo id, so textures keep pointing at this reference.
      patch({ photo: { ...photo, id: reference.photo.id }, name: photo.name });
      setMessage("Photograph replaced. Check its camera alignment and outlines.");
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const remove = () => {
    if (!reference) return;
    const used = stage.texturedBy(reference.photo.id);
    const warning = used.length ? `\n\n${used.length} surface texture(s) use it (${used.map((o) => o.name).join(", ")}); they will show neutral material.` : "";
    if (window.confirm(`Remove "${reference.name}" from this stage? Scene objects are kept.${warning}`)) { stage.removeReference(reference.id); setSelected(null); }
  };

  const markShape = MARKS.find((m) => m[0] === markType)![2];
  const addAnnotation = (points: StageImagePoint[]) => {
    const label = MARKS.find((m) => m[0] === markType)![1];
    const item: StageReferenceAnnotation = { id: uid("annotation"), type: markType, shape: points.length === 1 ? "point" : "polygon", label, points, visible: true, labelVisible: true, outlineVisible: true };
    patch({ annotations: [...reference!.annotations, item] }); setSelected(item.id); setDrawing([]);
  };

  const down = (p: StageImagePoint) => {
    if (!reference) return;
    if (mode === "align") {
      const picked = anchor === "custom" ? { label: `Point (${custom.x}, ${custom.y}, ${custom.z})`, world: custom } : candidates.find((c) => c.label === anchor);
      if (!picked) { setMessage("First choose which scene point you are about to click."); return; }
      patch({ controlPoints: [...reference.controlPoints.filter((c) => c.label !== picked.label), { id: uid("control"), label: picked.label, world: picked.world, image: p }] });
      setSolution(null); setAnchor(""); setMessage(`Placed ${picked.label}.`);
    } else if (mode === "measure") {
      const next = [...drawing, p];
      if (next.length < 2) { setDrawing(next); return; }
      patch({ measurements: [...reference.measurements, { id: uid("measure"), label: `Reference ${reference.measurements.length + 1}`, a: next[0], b: next[1], distance: measureLength, unit: "m" }] });
      setDrawing([]);
    } else if (mode === "mark") {
      if (markShape === "point") return addAnnotation([p]);
      const next = [...drawing, p];
      if (markShape === "rectangle") {
        if (next.length < 2) return setDrawing(next);
        const [a, b] = next; return addAnnotation([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }]);
      }
      if (drawing.length >= 3 && Math.hypot(p.x - drawing[0].x, p.y - drawing[0].y) < .025) { if (isValidPolygon(drawing)) addAnnotation(drawing); else setMessage("The outline crosses itself."); return; }
      setDrawing(next);
    } else setSelected(null);
  };

  /** A new object from an outline: placed where the view ray meets the floor or stage, sized from distance. Estimated. */
  const createObject = (a: StageReferenceAnnotation) => {
    const bounds = annotationBounds(a);
    const base = { x: bounds.centre.x, y: bounds.y + bounds.height };
    const ray = pixelRay(base, camera!, aspect);
    const level = layout.shell?.stage === false ? 0 : layout.stage.height;
    const t = ray.direction.z < -.01 ? (level - ray.origin.z) / ray.direction.z : -1;
    const measurement = reference!.measurements[0];
    const object = annotationToObject(a, { ...layout, capture: undefined }, measurement);
    if (!object) return;
    const distance = t > 0 ? t : Math.hypot(camera!.target.x - camera!.position.x, camera!.target.y - camera!.position.y, camera!.target.z - camera!.position.z);
    const perUnit = 2 * distance * Math.tan(camera!.fieldOfView * Math.PI / 360);
    const scale = metresPerNormalisedUnit(measurement);
    const width = Math.max(.1, Math.min(layout.room.width, bounds.width * (scale ?? perUnit * aspect)));
    const height = Math.max(.05, Math.min(layout.room.height, bounds.height * (scale ?? perUnit)));
    const floorPoint = t > 0 ? { x: ray.origin.x + ray.direction.x * t, y: ray.origin.y + ray.direction.y * t } : imagePointToStage(bounds.centre, layout, 0);
    const created = stage.addObject(object.type, a.label);
    stage.snapSuspended = true;
    stage.updateObject(created.id, { size: { x: width, y: object.size.y > width ? .5 : Math.max(.1, width * .35), z: height }, position: { x: floorPoint.x, y: floorPoint.y, z: object.type === "truss" ? Math.min(layout.room.height - .3, 3) : level + height / 2 } });
    stage.snapSuspended = false;
    patchAnnotation(a.id, { objectId: created.id });
    setMessage(`Created ${a.label} (size and position are estimates). Refine it in the editor.`);
  };

  const createFixture = (a: StageReferenceAnnotation, nearby: string[]) => {
    if (nearby.length && !window.confirm(`There is already a light near this point (${nearby.join(", ")}). Create another one anyway?\n\nCancel, then use "Same as existing light" to link instead.`)) return;
    const ray = pixelRay(a.points[0], camera!, aspect);
    const height = Math.min(layout.room.height - .3, 2.8);
    const t = Math.abs(ray.direction.z) > .01 ? (height - ray.origin.z) / ray.direction.z : -1;
    const position = t > 0 && t < 60 ? { x: ray.origin.x + ray.direction.x * t, y: ray.origin.y + ray.direction.y * t, z: height } : imagePointToStage(a.points[0], layout, height);
    const fixture = stage.addFixture(null, `Light from ${reference!.name}`.slice(0, 60), "moving-head", { kind: "moving-head", mount: "custom", position, unassigned: true });
    patchAnnotation(a.id, { fixtureId: fixture.id });
  };

  /** Refine a linked object using the same object outlined in a second photo. */
  const triangulation = (() => {
    if (!annotation?.objectId || !camera) return null;
    const other = photos.filter((r) => r.id !== reference!.id).map((r) => ({ r, a: (r.annotations as StageReferenceAnnotation[]).find((x) => x.objectId === annotation.objectId) })).find((x) => x.a);
    if (!other) return null;
    const result = triangulate(pixelRay(annotationBounds(annotation).centre, camera, aspect), pixelRay(annotationBounds(other.a!).centre, other.r.camera, other.r.photo.width / other.r.photo.height));
    return result ? { ...result, other: other.r.name, calibrated: reference!.calibration !== "default" && other.r.calibration !== "default" } : null;
  })();

  const suggestions = annotation && camera ? suggestAssociations(annotationBounds(annotation).centre, layout, camera, aspect, annotation.type === "fixture" ? "fixture" : "object") : [];
  const entities: { id: string; name: string }[] = annotation?.type === "fixture" ? layout.fixtures : layout.objects;
  const linkedId = annotation?.type === "fixture" ? annotation.fixtureId : annotation?.objectId;

  /** Wireframe of the shared scene seen through this photo's camera. */
  const wireframe = (object: StageObject) => {
    const a = object.rotation.z * Math.PI / 180;
    const corner = (x: number, y: number, z: number) => projectPoint({ x: object.position.x + x * Math.cos(a) * object.size.x / 2 - y * Math.sin(a) * object.size.y / 2, y: object.position.y + x * Math.sin(a) * object.size.x / 2 + y * Math.cos(a) * object.size.y / 2, z: object.position.z + z * object.size.z / 2 }, camera!, aspect);
    const corners = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map(([x, y, z]) => corner(x, y, z));
    if (corners.some((c) => !c)) return null;
    const c = corners as StageImagePoint[];
    return [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]].map(([i, j]) => `M${c[i].x * 1000} ${c[i].y * 1000}L${c[j].x * 1000} ${c[j].y * 1000}`).join("");
  };

  return (
    <StageDialog title="Multi-Photo Stage" subtitle={`${layout.name} · all photos share one stage`} close={close} wide>
      <div className="l9-split triple">
        <aside className="l9-side">
          <label className="capture-file">Add photographs<input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void addPhotos(files); }} /></label>
          <ul className="l9-thumbs">
            {photos.map((r) => (
              <li key={r.id} className={r.id === reference?.id ? "active" : ""}>
                <button onClick={() => choose(r.id)}>
                  <img src={r.photo.previewDataUrl ?? r.photo.dataUrl} alt="" />
                  <span><b>{r.name}</b><small>{VIEWPOINTS.find((v) => v[0] === r.viewpoint)?.[1]} · camera {r.calibration} · {r.annotations.length} outline{r.annotations.length === 1 ? "" : "s"}{r.visible ? "" : " · hidden"}</small></span>
                </button>
              </li>
            ))}
          </ul>
          {!photos.length && <p className="hint">One photo is enough to start; add more viewpoints whenever you like. None is required.</p>}
        </aside>
        <main className="l9-main">
          {reference && (
            <>
              <div className="capture-view-switch">
                {(["view", "align", "mark", "measure"] as Mode[]).map((m) => <button key={m} className={mode === m ? "active" : ""} onClick={() => { setMode(m); setDrawing([]); }}>{m === "view" ? "Review" : m === "align" ? "Align camera" : m === "mark" ? "Mark objects" : "Measure"}</button>)}
                <label><input type="checkbox" checked={showScene} onChange={(e) => setShowScene(e.target.checked)} /> Show scene outline</label>
              </div>
              <PhotoCanvas src={reference.photo.previewDataUrl ?? reference.photo.dataUrl} aspect={aspect} onDown={down}>
                {showScene && layout.objects.filter((o) => o.visible !== false && o.type !== "zone" && o.type !== "ceiling" && !o.model?.scan).slice(0, 80).map((o) => <path key={o.id} d={wireframe(o) ?? ""} fill="none" stroke={o.id === linkedId ? "#39dca0" : "#6bd8ff"} strokeWidth={o.id === linkedId ? 4 : 1.5} opacity=".7" pointerEvents="none" />)}
                {showScene && layout.fixtures.map((f) => { const p = projectPoint(f.position, camera!, aspect); return p ? <circle key={f.id} cx={p.x * 1000} cy={p.y * 1000} r="7" fill="none" stroke={f.id === linkedId ? "#39dca0" : "#ff3fbd"} strokeWidth="3" pointerEvents="none" /> : null; })}
                {reference.annotations.filter((a) => a.visible).map((a) => (
                  <g key={a.id} onPointerDown={(e) => { if (mode === "view") { e.stopPropagation(); setSelected(a.id); } }}>
                    {a.points.length === 1 ? <circle cx={a.points[0].x * 1000} cy={a.points[0].y * 1000} r="12" fill="#ff3fbd" /> : <polygon points={svgPoints(a.points)} fill={a.id === selected ? "#ffb34740" : "#ffb3471c"} stroke="#ffb347" strokeWidth={a.id === selected ? 6 : 3} />}
                    <text x={a.points[0].x * 1000 + 12} y={a.points[0].y * 1000 - 10} fill="#fff" fontSize="24">{a.label}</text>
                  </g>
                ))}
                {mode === "align" && reference.controlPoints.map((c, i) => {
                  const p = projectPoint(c.world, camera!, aspect);
                  return <g key={c.id} pointerEvents="none"><circle cx={c.image.x * 1000} cy={c.image.y * 1000} r="9" fill="#ffe06b" /><text x={c.image.x * 1000 + 12} y={c.image.y * 1000} fill="#ffe06b" fontSize="24">{i + 1}</text>{p && <line x1={c.image.x * 1000} y1={c.image.y * 1000} x2={p.x * 1000} y2={p.y * 1000} stroke="#ff5d6c" strokeWidth="2" />}</g>;
                })}
                {reference.measurements.map((m) => <line key={m.id} x1={m.a.x * 1000} y1={m.a.y * 1000} x2={m.b.x * 1000} y2={m.b.y * 1000} stroke="#ffe06b" strokeWidth="4" strokeDasharray="14 9" />)}
                {drawing.length > 0 && <polyline points={svgPoints(drawing)} fill="none" stroke="#6be5d0" strokeWidth="4" strokeDasharray="12 8" />}
                {drawing.map((p, i) => <circle key={i} cx={p.x * 1000} cy={p.y * 1000} r="8" fill="#6be5d0" />)}
              </PhotoCanvas>
              {mode === "align" && (
                <div className="l9-align">
                  <label>Scene point to click<select value={anchor} onChange={(e) => setAnchor(e.target.value)}><option value="">Choose…</option>{candidates.map((c) => <option key={c.label}>{c.label}</option>)}<option value="custom">Custom coordinates…</option></select></label>
                  {anchor === "custom" && <div className="l7-point">{(["x", "y", "z"] as const).map((k) => <NumberField key={k} label={k.toUpperCase()} value={custom[k]} onChange={(v) => setCustom({ ...custom, [k]: v })} />)}</div>}
                  <ol>{reference.controlPoints.map((c) => <li key={c.id}>{c.label} <button className="danger" aria-label={`Remove ${c.label}`} onClick={() => { patch({ controlPoints: reference.controlPoints.filter((x) => x.id !== c.id) }); setSolution(null); }}>×</button></li>)}</ol>
                  <div className="capture-button-row">
                    <button className="primary" disabled={reference.controlPoints.length < 4} onClick={() => { const result = solveCamera(reference.controlPoints, camera!, aspect); setSolution(result); if (!result) setMessage("Those points are too close to a single line to solve a camera."); }}>Solve camera ({reference.controlPoints.length}/4+)</button>
                    {solution?.reliable && <button className="success" onClick={() => { patch({ camera: { ...camera!, ...solution.camera, cameraHeight: solution.camera.position.z, approximate: false }, ...(reference.id === PRIMARY_REFERENCE_ID ? {} : { calibration: "solved", solveError: solution.rms }) }); setSolution(null); setMessage("Camera aligned."); }}>Apply solved camera</button>}
                  </div>
                  {solution && <p className={solution.reliable ? "capture-success" : "l9-warn"}>{solution.message} Error {(solution.rms * 100).toFixed(1)}% of image width.</p>}
                </div>
              )}
              {mode === "mark" && (
                <div className="l9-align">
                  <label>Outline<select value={markType} onChange={(e) => { setMarkType(e.target.value as StageAnnotationType); setDrawing([]); }}>{MARKS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
                  <p className="hint">{markShape === "point" ? "Click the light." : markShape === "rectangle" ? "Click two opposite corners." : "Click each corner, then the first point again."}</p>
                </div>
              )}
              {mode === "measure" && <div className="l9-align"><NumberField label="Real length of the next line (m)" value={measureLength} min={.05} onChange={setMeasureLength} /><p className="hint">Click both ends. Used to size objects created from this photo.</p>{reference.measurements.map((m) => <p key={m.id}>{m.label}: {formatLength(m.distance * (m.unit === "ft" ? .3048 : 1), layout.units)} <button className="danger" onClick={() => patch({ measurements: reference.measurements.filter((x) => x.id !== m.id) })}>×</button></p>)}</div>}
            </>
          )}
        </main>
        <aside className="l9-side">
          {reference && camera && (
            <>
              {reference.id !== PRIMARY_REFERENCE_ID ? (
                <>
                  <label>Name<input value={reference.name} onChange={(e) => patch({ name: e.target.value.slice(0, 80) })} /></label>
                  <label>Viewpoint<select value={reference.viewpoint} onChange={(e) => { const viewpoint = e.target.value as StageViewpoint; patch({ viewpoint, ...(reference.calibration === "default" ? { camera: viewpointCamera(layout, viewpoint) } : {}) }); }}>{VIEWPOINTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
                  <label><input type="checkbox" checked={reference.visible} onChange={(e) => patch({ visible: e.target.checked })} /> Offer as a 3D reference view</label>
                </>
              ) : <p className="hint">The original capture photo. Its outlines are edited in the capture workflow.</p>}
              <div className="capture-button-row">
                <label className="capture-file">Replace<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { void replace(e.target.files?.[0]); e.target.value = ""; }} /></label>
                <button className="danger" onClick={remove}>Remove</button>
              </div>
              <button className="primary" disabled={!reference.visible} onClick={() => { stage.selectReference(reference.id); view3d(); }}>View in 3D with overlay</button>
              <details><summary>Camera (manual)</summary>
                <NumberField label="Field of view (°)" value={camera.fieldOfView} step={1} min={15} max={110} onChange={(fieldOfView) => patchCamera({ fieldOfView: Math.max(15, Math.min(110, fieldOfView)) })} />
                <b>Camera position</b>
                <div className="l7-point">{(["x", "y", "z"] as const).map((k) => <NumberField key={k} label={k.toUpperCase()} value={camera.position[k]} onChange={(v) => patchCamera({ position: { ...camera.position, [k]: v }, ...(k === "z" ? { cameraHeight: v } : {}) })} />)}</div>
                <b>Looks at</b>
                <div className="l7-point">{(["x", "y", "z"] as const).map((k) => <NumberField key={k} label={k.toUpperCase()} value={camera.target[k]} onChange={(v) => patchCamera({ target: { ...camera.target, [k]: v } })} />)}</div>
              </details>
              {annotation && (
                <section>
                  <h4>{annotation.label}</h4>
                  <label>{annotation.type === "fixture" ? "Same as existing light" : "Same as existing object"}
                    <select value={linkedId ?? ""} onChange={(e) => patchAnnotation(annotation.id, annotation.type === "fixture" ? { fixtureId: e.target.value || null } : { objectId: e.target.value || null })}>
                      <option value="">Not linked</option>
                      {entities.map((o) => <option key={o.id} value={o.id}>{o.name}{suggestions.some((s) => s.id === o.id) ? "  ★ nearby" : ""}</option>)}
                    </select>
                  </label>
                  {!linkedId && suggestions.length > 0 && <div className="l9-suggestions"><small>Possible matches (confirm to link):</small>{suggestions.map((s) => <button key={s.id} onClick={() => patchAnnotation(annotation.id, s.kind === "fixture" ? { fixtureId: s.id } : { objectId: s.id })}>{s.name}</button>)}</div>}
                  {!linkedId && (annotation.type === "fixture"
                    ? <button onClick={() => createFixture(annotation, suggestions.map((s) => s.name))}>Create new virtual light</button>
                    : <button onClick={() => createObject(annotation)}>Create new object from outline</button>)}
                  {triangulation && (
                    <div className="l9-triangulation">
                      <p>Also outlined in “{triangulation.other}”. Estimated position {triangulation.point.x.toFixed(2)}, {triangulation.point.y.toFixed(2)}, {triangulation.point.z.toFixed(2)} (rays miss by {triangulation.gap.toFixed(2)} m).</p>
                      {!triangulation.calibrated && <p className="l9-warn">Align both cameras first for a trustworthy estimate.</p>}
                      <button disabled={triangulation.gap > .75} onClick={() => { stage.snapSuspended = true; stage.updateObject(annotation.objectId!, { position: triangulation.point }); stage.snapSuspended = false; setMessage("Object moved. Undo in the editor reverses it."); }}>Move object here</button>
                    </div>
                  )}
                  <button className="danger" onClick={() => { patch({ annotations: reference.annotations.filter((a) => a.id !== annotation.id) }); setSelected(null); }}>Delete outline</button>
                </section>
              )}
              <p className="hint">{lighting.getConfig().fixtures.length ? "Link lights to the patch in the main editor's inspector; photos never patch fixtures." : "Photos never create patch entries."}</p>
            </>
          )}
        </aside>
      </div>
      {message && <p className="capture-message" role="status">{message}</p>}
      <footer><span /><button className="success" onClick={close}>Done</button></footer>
    </StageDialog>
  );
}
