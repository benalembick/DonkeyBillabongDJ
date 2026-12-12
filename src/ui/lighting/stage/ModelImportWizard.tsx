/** Import a 3D model or externally captured venue scan: choose → validate → calibrate → place. */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { discardStageAsset, saveStageImage } from "../../../lighting/stage/assets";
import { modelKey, releaseModel, retainModel } from "../../../lighting/stage/modelLoader";
import { inspectModel, packModel, referenceScale, type ModelFile, type ModelInspection } from "../../../lighting/stage/modelImport";
import { stageTemplate } from "../../../lighting/stage/templates";
import type { StageModelRef, StageModelUnit, StageModelUsage, StageObject, StagePoint, VenueLayout } from "../../../lighting/stage/types";
import { useApp } from "../../context";
import { NumberField, StageDialog } from "./common";

const StageViewport3D = lazy(() => import("../StageViewport3D").then((m) => ({ default: m.StageViewport3D })));

export const USAGES: [StageModelUsage, string][] = [["complete-venue", "Complete venue"], ["environment", "Stage environment"], ["equipment", "Individual equipment item"], ["dj-booth", "DJ booth"], ["speaker", "Speaker"], ["lighting-stand", "Lighting stand"], ["truss", "Truss"], ["furniture", "Furniture"], ["decoration", "Decorative object"], ["custom", "Custom object"]];
const UNITS: [StageModelUnit, string][] = [["m", "Metres"], ["cm", "Centimetres"], ["mm", "Millimetres"], ["in", "Inches"], ["ft", "Feet"]];
const isSurroundings = (u: StageModelUsage) => u === "complete-venue" || u === "environment";
const ACCEPT = ".glb,.gltf,.bin,.obj,.mtl,.stl,.ply,.png,.jpg,.jpeg,.webp";

/** Read with byte progress so a large selection shows movement and can be cancelled. */
async function readFiles(files: File[], signal: AbortSignal, progress: (fraction: number) => void): Promise<ModelFile[]> {
  const total = files.reduce((s, f) => s + f.size, 0) || 1; let read = 0;
  const out: ModelFile[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(file.size); let offset = 0;
    const reader = file.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) { await reader.cancel(); throw new DOMException("Import cancelled", "AbortError"); }
      if (done) break;
      bytes.set(value, offset); offset += value.length; read += value.length; progress(read / total);
    }
    out.push({ name: file.webkitRelativePath || file.name, bytes });
  }
  return out;
}

interface Loaded { assetId: string; hash: string; fresh: boolean; bundle: boolean; entry: string; name: string; inspection: ModelInspection }

export function ModelImportWizard({ scan, initialFiles, close, done }: { scan: boolean; initialFiles?: File[]; close: () => void; done: (objectId: string) => void }) {
  const { virtualStage: stage } = useApp();
  const current = stage.active();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState<{ label: string; fraction?: number } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const abort = useRef<AbortController | null>(null);
  const committed = useRef(false);

  const [target, setTarget] = useState<"current" | "new">("current");
  const [usage, setUsage] = useState<StageModelUsage>(scan ? "complete-venue" : "equipment");
  const [isScan, setIsScan] = useState(scan);
  const [unit, setUnit] = useState<StageModelUnit>("m");
  const [upAxis, setUpAxis] = useState<"y" | "z">("y");
  const [heading, setHeading] = useState(0);
  const [refAxis, setRefAxis] = useState<"x" | "y" | "z">("x");
  const [refMetres, setRefMetres] = useState(2);
  const [scale, setScale] = useState(1);
  const [referenced, setReferenced] = useState(false);
  const [onFloor, setOnFloor] = useState(true);
  const [centred, setCentred] = useState(true);
  const [offset, setOffset] = useState<StagePoint>({ x: 0, y: 0, z: 0 });
  const [defineArea, setDefineArea] = useState(false);
  const [area, setArea] = useState({ width: 6, depth: 3, height: .4 });
  const [confirmed, setConfirmed] = useState(false);
  const [relight, setRelight] = useState(false);
  const [maxTexture, setMaxTexture] = useState(0);
  const [simplify, setSimplify] = useState(0);
  const [native, setNative] = useState<StagePoint | null>(null);
  const [view, setView] = useState<"perspective" | "top" | "front">("perspective");

  const ref: StageModelRef | null = useMemo(() => loaded ? {
    assetId: loaded.assetId, hash: loaded.hash, name: loaded.name, format: loaded.inspection.format!, bundle: loaded.bundle, entry: loaded.entry,
    usage, scan: isScan, unit, upAxis, heading, scale: 1, nativeSize: { x: 1, y: 1, z: 1 }, stats: loaded.inspection.stats,
    relight: relight || undefined, maxTextureSize: maxTexture || undefined, simplify: simplify || undefined,
  } : null, [loaded, usage, isScan, unit, upAxis, heading, relight, maxTexture, simplify]);

  // Build (or reuse) the model with the current orientation/units to learn its real size.
  useEffect(() => {
    if (!ref) return;
    let live = true;
    const key = modelKey(ref); const entry = retainModel(ref);
    setNative(null); setBusy({ label: "Preparing model…" });
    void entry.promise.then(() => {
      if (!live) return;
      setBusy(null);
      if (entry.built) { setNative(entry.built.size); setErrors([]); }
      else setErrors([entry.error ?? "The model could not be loaded."]);
    });
    return () => { live = false; releaseModel(key); };
  }, [ref && modelKey(ref)]);

  const cancel = () => {
    abort.current?.abort();
    if (loaded?.fresh && !committed.current) void discardStageAsset(loaded.assetId);
    close();
  };

  const load = async (files: File[]) => {
    if (!files.length) return;
    abort.current?.abort();
    const controller = new AbortController(); abort.current = controller;
    if (loaded?.fresh) void discardStageAsset(loaded.assetId);
    setLoaded(null); setNative(null); setErrors([]);
    try {
      setBusy({ label: "Reading files…", fraction: 0 });
      const contents = await readFiles(files, controller.signal, (fraction) => setBusy({ label: "Reading files…", fraction }));
      setBusy({ label: "Validating model…" });
      await new Promise((r) => setTimeout(r));
      const inspection = inspectModel(contents);
      if (inspection.errors.length) { setErrors(inspection.errors); setBusy(null); return; }
      setBusy({ label: "Storing a local copy…" });
      const packed = packModel(contents, inspection);
      const name = inspection.entry.split("/").pop()!;
      const stored = await saveStageImage(new Blob([packed.bytes.slice().buffer], { type: "application/octet-stream" }), name);
      if (controller.signal.aborted) { if (!stored.deduplicated) void discardStageAsset(stored.assetId); return; }
      setUpAxis(inspection.format === "stl" ? "z" : "y");
      setUnit(inspection.format === "stl" ? "mm" : "m");
      setRelight(inspection.unlit && !scan);
      setScale(1); setReferenced(false); setConfirmed(false);
      setLoaded({ assetId: stored.assetId, hash: stored.hash, fresh: !stored.deduplicated, bundle: packed.bundle, entry: packed.entry, name, inspection });
      setBusy(null);
    } catch (error) {
      setBusy(null);
      if ((error as Error).name !== "AbortError") setErrors([error instanceof Error ? error.message : String(error)]);
    }
  };
  useEffect(() => { if (initialFiles?.length) void load(initialFiles); }, []);

  const size = native ? { x: native.x * scale, y: native.y * scale, z: native.z * scale } : null;
  const position: StagePoint | null = size ? {
    x: (centred ? 0 : offset.x),
    y: (centred ? 0 : offset.y),
    z: (onFloor ? 0 : offset.z) + size.z / 2,
  } : null;

  const preview = useMemo((): VenueLayout | null => {
    if (!ref || !size || !position) return null;
    const base = target === "current" ? structuredClone(current) : { ...stageTemplate("Empty custom venue"), name: "Import preview" };
    const surroundings = isSurroundings(usage);
    base.id = "model-preview";
    base.room = { width: Math.max(base.room.width, size.x, surroundings ? 0 : 6), depth: Math.max(base.room.depth, size.y), height: Math.max(base.room.height, Math.min(50, size.z)) };
    if (surroundings) base.shell = { walls: false, stage: false };
    if (defineArea) base.stage = { ...area };
    const object: StageObject = { id: "preview-model", type: "model", name: ref.name, position, size, rotation: { x: 0, y: 0, z: 0 }, visible: true, aimable: false, model: ref };
    base.objects.push(object);
    return base;
  }, [ref, size?.x, size?.y, size?.z, position?.x, position?.y, position?.z, target, usage, defineArea, area]);

  const commit = () => {
    if (!ref || !size || !position) return;
    committed.current = true;
    if (target === "new") stage.create("Empty custom venue");
    if (target === "new") stage.rename(loaded!.name.replace(/\.[^.]+$/, ""));
    const object = stage.addModel({ ...ref, scale, nativeSize: size }, ref.name.replace(/\.[^.]+$/, ""), size, { position, dimensionSource: confirmed || referenced ? "user" : "source-file" });
    if (defineArea) stage.setPerformanceArea(area);
    done(object.id);
  };

  const stats = loaded?.inspection.stats;
  return (
    <StageDialog title={scan ? "Import venue scan" : "Import 3D model"} subtitle="Local files only · virtual only" close={cancel} closeLabel="Cancel" wide>
      <div className="l9-split" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void load([...e.dataTransfer.files]); }}>
        <aside className="l9-side">
          <label className="capture-drop l9-drop">
            <strong>{loaded ? "Replace file" : "Drop a model here"}</strong>
            <span>.glb preferred · also .gltf, .obj, .stl, .ply with their textures — select all files together</span>
            <input hidden type="file" multiple accept={ACCEPT} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void load(files); }} />
            <em>Choose files</em>
          </label>
          {scan && !loaded && (
            <details open className="l9-guide"><summary>Capturing a venue scan</summary>
              <ul>
                <li>Use any phone scanning or photogrammetry app that can export <b>GLB</b> (or glTF). No app is integrated or required.</li>
                <li>Walk the whole performance area: all walls you care about, the floor, the stage, and the ceiling or truss. Overlap your passes.</li>
                <li>Export a reduced or “medium” quality mesh: under about 750,000 triangles and 4096 px textures. Disable Draco/KTX2 compression.</li>
                <li>Note one real distance (door width, stage width) so you can calibrate the scale here.</li>
                <li>After importing, add <b>proxy</b> surfaces (floor, walls, truss) to mount, aim and light fixtures reliably.</li>
              </ul>
            </details>
          )}
          {busy && <div className="l9-progress" role="status"><span>{busy.label}</span><progress {...(busy.fraction === undefined ? {} : { value: busy.fraction, max: 1 })} /></div>}
          {errors.map((e) => <p className="l9-error" role="alert" key={e}>{e}</p>)}
          {loaded && stats && (
            <>
              <div className="l9-stats">
                <b>{loaded.name}</b>
                <span>{loaded.inspection.format!.toUpperCase()} · {(stats.bytes / 1048576).toFixed(1)} MB{loaded.fresh ? "" : " · already stored (reused)"}</span>
                <span>{stats.meshes} mesh{stats.meshes === 1 ? "" : "es"} · {stats.triangles.toLocaleString()} triangles · {stats.textures} texture{stats.textures === 1 ? "" : "s"}{stats.maxTextureSize ? ` (up to ${stats.maxTextureSize} px)` : ""}</span>
              </div>
              {loaded.inspection.warnings.map((w) => <p className="l9-warn" key={w}>{w}</p>)}
              <h4>Use as</h4>
              <label>Model type<select value={usage} onChange={(e) => setUsage(e.target.value as StageModelUsage)}>{USAGES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
              <label><input type="checkbox" checked={isScan} onChange={(e) => setIsScan(e.target.checked)} /> Venue scan (visual reference; use proxies for placement)</label>
              <label>Add to<select value={target} onChange={(e) => setTarget(e.target.value as "current" | "new")}><option value="current">Current stage: {current.name}</option><option value="new">A new stage</option></select></label>
              <h4>Calibrate</h4>
              <label>File units<select value={unit} onChange={(e) => setUnit(e.target.value as StageModelUnit)}>{UNITS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
              <label>Up axis<select value={upAxis} onChange={(e) => setUpAxis(e.target.value as "y" | "z")}><option value="y">Y up (glTF standard)</option><option value="z">Z up (CAD / STL)</option></select></label>
              <div className="capture-button-row"><button onClick={() => setHeading((heading + 270) % 360)}>Rotate −90°</button><button onClick={() => setHeading((heading + 90) % 360)}>Rotate +90°</button></div>
              <NumberField label="Rotation (°)" value={heading} step={1} onChange={setHeading} />
              <label>Known dimension<select value={refAxis} onChange={(e) => setRefAxis(e.target.value as "x" | "y" | "z")}><option value="x">Overall width</option><option value="y">Overall depth</option><option value="z">Overall height</option></select></label>
              <NumberField label="Real length (m)" value={refMetres} min={.01} onChange={setRefMetres} />
              <div className="capture-button-row">
                <button disabled={!native} onClick={() => { setScale(referenceScale(native![refAxis], refMetres)); setReferenced(true); }}>Scale to this</button>
                <button disabled={scale === 1} onClick={() => { setScale(1); setReferenced(false); }}>Reset scale</button>
              </div>
              <h4>Position</h4>
              <label><input type="checkbox" checked={onFloor} onChange={(e) => setOnFloor(e.target.checked)} /> Align to floor</label>
              <label><input type="checkbox" checked={centred} onChange={(e) => setCentred(e.target.checked)} /> Centre in stage</label>
              {!centred && <><NumberField label="X (m)" value={offset.x} onChange={(x) => setOffset({ ...offset, x })} /><NumberField label="Y (m)" value={offset.y} onChange={(y) => setOffset({ ...offset, y })} /></>}
              {!onFloor && <NumberField label="Height above floor (m)" value={offset.z} onChange={(z) => setOffset({ ...offset, z })} />}
              <label><input type="checkbox" checked={defineArea} onChange={(e) => setDefineArea(e.target.checked)} /> Define the performance area</label>
              {defineArea && <><NumberField label="Area width (m)" value={area.width} min={.5} onChange={(width) => setArea({ ...area, width })} /><NumberField label="Area depth (m)" value={area.depth} min={.5} onChange={(depth) => setArea({ ...area, depth })} /><NumberField label="Area height (m)" value={area.height} min={0} onChange={(height) => setArea({ ...area, height })} /></>}
              <details><summary>Optimisation (does not change the stored file)</summary>
                <label>Texture limit<select value={maxTexture} onChange={(e) => setMaxTexture(Number(e.target.value))}><option value={0}>Original</option><option value={2048}>2048 px</option><option value={1024}>1024 px</option><option value={512}>512 px</option></select></label>
                <label>Mesh simplification<select value={simplify} onChange={(e) => setSimplify(Number(e.target.value))}><option value={0}>Off</option><option value={512}>Light</option><option value={256}>Medium</option><option value={128}>Strong</option></select></label>
                <label><input type="checkbox" checked={relight} onChange={(e) => setRelight(e.target.checked)} /> Respond to stage lights (replace unlit materials)</label>
              </details>
            </>
          )}
        </aside>
        <main className="l9-main">
          <div className="capture-view-switch">{(["perspective", "top", "front"] as const).map((v) => <button key={v} className={view === v ? "active" : ""} onClick={() => setView(v)}>{v}</button>)}</div>
          <div className="l9-preview">
            {preview ? <Suspense fallback={<div>Loading preview…</div>}><StageViewport3D layout={preview} fixtures={[]} view={view} quality="low" selected={null} selectedObject={null} editable={false} transformTool="translate" onSelect={() => undefined} onMove={() => undefined} /></Suspense>
              : <p className="hint">Choose a model to preview it. Nothing is uploaded.</p>}
          </div>
          {size && (
            <div className="l9-dimensions">
              <b>Overall size: {size.x.toFixed(2)} × {size.y.toFixed(2)} × {size.z.toFixed(2)} m (width × depth × height)</b>
              <span className={referenced || confirmed ? "capture-success" : "l9-warn"}>{referenced ? "Scaled to your measurement (user-confirmed)." : confirmed ? "Confirmed by you." : `From the file, assuming ${UNITS.find((u) => u[0] === unit)![1].toLowerCase()} — not verified.`}</span>
              {!referenced && <label><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> I have checked these dimensions</label>}
            </div>
          )}
        </main>
      </div>
      <footer><button onClick={cancel}>Cancel</button><span /><button className="success" disabled={!preview || !!busy} onClick={commit}>{target === "new" ? "Create stage with model" : "Add to stage"}</button></footer>
    </StageDialog>
  );
}
