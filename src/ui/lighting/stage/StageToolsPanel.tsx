/** Docked tools: asset manager, snapping & display, mirroring, measurements and stage packages. */
import { useState } from "react";
import { loadStageImage, saveStageImage } from "../../../lighting/stage/assets";
import { referencePhotos } from "../../../lighting/stage/multiPhoto";
import { buildStagePackage, readStagePackage, remapAssets } from "../../../lighting/stage/stagePackage";
import { CENTRELINE, DEFAULT_SNAP, distance3, formatLength, measurementText, quickMeasures, type MirrorAxis, type MirrorResult } from "../../../lighting/stage/tools";
import type { StagePoint, StageRenderFixture, StageSnapSettings, VenueLayout } from "../../../lighting/stage/types";
import { useApp } from "../../context";
import { NumberField } from "./common";

declare const __APP_VERSION__: string;

export type ToolTab = "assets" | "snap" | "mirror" | "measure" | "package";
export interface DraftMeasurement { a: StagePoint; b: StagePoint; source: "calibrated" | "estimated" }

const SNAPS: [keyof StageSnapSettings, string][] = [["grid", "Grid"], ["floor", "Floor"], ["wall", "Wall"], ["truss", "Truss"], ["stand", "Lighting stand"], ["endpoints", "Object ends"], ["centres", "Object centres"], ["guides", "Alignment guides"]];

interface Props {
  tab: ToolTab;
  setTab: (tab: ToolTab) => void;
  close: () => void;
  layout: VenueLayout;
  fixtureIds: string[];
  objectIds: string[];
  chooseObject: (id: string | null) => void;
  chooseFixture: (id: string | null) => void;
  snapOff: boolean;
  setSnapOff: (off: boolean) => void;
  measuring: boolean;
  setMeasuring: (on: boolean) => void;
  draft: DraftMeasurement | null;
  setDraft: (draft: DraftMeasurement | null) => void;
  setGhosts: (ghosts: MirrorResult | null) => void;
  openPhotos: () => void;
  openPlan: () => void;
}

export function StageToolsPanel(props: Props) {
  const { tab, setTab } = props;
  return (
    <section className="l9-tools" aria-label="Stage tools">
      <nav>
        {([["assets", "Assets"], ["snap", "Snap & display"], ["mirror", "Mirror"], ["measure", "Measure"], ["package", "Package"]] as [ToolTab, string][]).map(([id, label]) => <button key={id} className={tab === id ? "active" : ""} onClick={() => { setTab(id); props.setGhosts(null); props.setMeasuring(false); }}>{label}</button>)}
        <span />
        <button onClick={props.close} aria-label="Close stage tools">Close</button>
      </nav>
      <div className="l9-tools-body">
        {tab === "assets" && <Assets {...props} />}
        {tab === "snap" && <Snap {...props} />}
        {tab === "mirror" && <Mirror {...props} />}
        {tab === "measure" && <Measure {...props} />}
        {tab === "package" && <Package layout={props.layout} />}
      </div>
    </section>
  );
}

function Assets({ layout, chooseObject, chooseFixture, openPhotos, openPlan }: Props) {
  const { virtualStage: stage } = useApp();
  const photos = referencePhotos(layout);
  const models = layout.objects.filter((o) => o.model);
  const textured = layout.objects.filter((o) => o.material?.sourceImageId);
  const generated = (["photo", "floor-plan", "template", "manual", "rig", "model"] as const).map((p) => [p, layout.objects.filter((o) => (o.provenance ?? "manual") === p).length] as const).filter(([, n]) => n);
  const rigs = [...new Map([...layout.objects, ...layout.fixtures].filter((x) => x.rigInstance).map((x) => [x.rigInstance!.id, x.rigInstance!])).values()];
  const library = stage.listLibrary();
  const rename = (current: string, apply: (name: string) => void) => { const name = window.prompt("Rename", current); if (name?.trim()) apply(name.trim()); };
  return (
    <div className="l9-columns">
      <div>
        <h4>Reference photographs ({photos.length})</h4>
        {photos.map((r) => <p key={r.id}><span>{r.name} <small>{r.viewpoint} · camera {r.calibration}</small></span><button onClick={() => { stage.selectReference(r.id); openPhotos(); }}>Manage</button></p>)}
        <h4>Floor plan</h4>
        {layout.floorPlan ? <p><span>{layout.floorPlan.photo.name} <small>{layout.floorPlan.calibration ? "calibrated" : "not calibrated"} · {layout.floorPlan.elements.length} items</small></span><button onClick={openPlan}>Edit</button><button className="danger" onClick={() => { if (!window.confirm("Remove the floor plan from this stage?")) return; stage.removeFloorPlan(window.confirm("Also delete the geometry generated from it?\n\nOK deletes it; Cancel keeps it as ordinary objects.")); }}>Remove</button></p> : <small>None.</small>}
        <h4>Surface textures ({textured.length})</h4>
        {textured.map((o) => <p key={o.id}><span>{o.name} <small>{o.material!.face ?? "front"} face{o.material!.quad ? " · perspective-corrected" : ""}</small></span><button onClick={() => chooseObject(o.id)}>Select</button><button className="danger" onClick={() => stage.setSurfaceMaterial(o.id, undefined)}>Remove</button></p>)}
      </div>
      <div>
        <h4>Imported models ({models.length})</h4>
        {models.map((o) => <p key={o.id}><span>{o.name} <small>{o.model!.format.toUpperCase()} · {o.model!.usage}{o.visible === false ? " · hidden" : ""}</small></span><button onClick={() => chooseObject(o.id)}>Select</button><button onClick={() => stage.setHidden([o.id], o.visible !== false)}>{o.visible === false ? "Show" : "Hide"}</button><button onClick={() => rename(o.name, (name) => stage.updateObject(o.id, { name }))}>Rename</button><button className="danger" onClick={() => { const targets = layout.fixtures.filter((f) => f.targetObjectId === o.id || f.mountedToId === o.id).length; if (window.confirm(`Remove ${o.name}?${targets ? ` ${targets} fixture(s) mount to or aim at it.` : ""} The stored model file is kept for other scenes.`)) stage.removeObjects([o.id]); }}>Remove</button></p>)}
        <h4>Equipment library ({library.length})</h4>
        {library.map((i) => <p key={i.id}><span>{i.name} <small>{i.model.usage}</small></span><button onClick={() => { const added = stage.insertLibraryItem(i.id); if (added) chooseObject(added.id); }}>Insert</button><button className="danger" onClick={() => { if (window.confirm(`Remove ${i.name} from the library? Scenes already using it are unaffected.`)) stage.removeLibraryItem(i.id); }}>Remove</button></p>)}
        {!library.length && <small>Select an imported model and choose “Save to library”.</small>}
      </div>
      <div>
        <h4>Geometry by origin</h4>
        {generated.map(([origin, count]) => <p key={origin}><span>{origin} <small>{count} object(s)</small></span><button onClick={() => stage.setHidden(layout.objects.filter((o) => (o.provenance ?? "manual") === origin).map((o) => o.id), layout.objects.some((o) => (o.provenance ?? "manual") === origin && o.visible !== false))}>Show/hide</button></p>)}
        <h4>Saved rig instances ({rigs.length})</h4>
        {rigs.map((r) => <p key={r.id}><span>{r.name}</span><button onClick={() => { const f = layout.fixtures.find((x) => x.rigInstance?.id === r.id); if (f) chooseFixture(f.id); else chooseObject(layout.objects.find((o) => o.rigInstance?.id === r.id)?.id ?? null); }}>Select</button><button className="danger" onClick={() => { if (window.confirm(`Remove this ${r.name} instance? The saved rig is kept.`)) stage.removeRigInstance(r.id); }}>Remove</button></p>)}
        <h4>Lighting fixtures</h4>
        <p><span>{layout.fixtures.length} <small>{layout.fixtures.filter((f) => f.fixtureId).length} linked to patch</small></span></p>
        <h4>Named cameras ({layout.cameras.length})</h4>
        {layout.cameras.map((c) => <p key={c.id}><span>{c.name}</span>{c.name !== "Photo Match" && <><button onClick={() => rename(c.name, (name) => stage.renameCamera(c.id, name))}>Rename</button><button className="danger" onClick={() => stage.removeCamera(c.id)}>Remove</button></>}</p>)}
      </div>
    </div>
  );
}

function Snap({ layout, snapOff, setSnapOff }: Props) {
  const { virtualStage: stage } = useApp();
  const snap = layout.snap ?? DEFAULT_SNAP;
  return (
    <div className="l9-columns">
      <div>
        <h4>Snap while moving</h4>
        <div className="l9-checks">{SNAPS.map(([key, label]) => <label key={key}><input type="checkbox" checked={snap[key]} onChange={(e) => stage.setSnap({ [key]: e.target.checked })} /> {label}</label>)}</div>
        <label><input type="checkbox" checked={snapOff} onChange={(e) => setSnapOff(e.target.checked)} /> Temporarily disable all snapping (or hold Alt while dragging)</label>
      </div>
      <div>
        <h4>Display</h4>
        <label>Units<select value={layout.units ?? "metric"} onChange={(e) => stage.setDisplay({ units: e.target.value as "metric" | "imperial" })}><option value="metric">Metric</option><option value="imperial">Imperial</option></select></label>
        <label><input type="checkbox" checked={layout.statusBadges !== false} onChange={(e) => stage.setDisplay({ statusBadges: e.target.checked })} /> Fixture status badges</label>
        <label><input type="checkbox" checked={layout.shell?.walls !== false} onChange={(e) => stage.setDisplay({ shell: { ...layout.shell, walls: e.target.checked } })} /> Default room walls</label>
        <label><input type="checkbox" checked={layout.shell?.stage !== false} onChange={(e) => stage.setDisplay({ shell: { ...layout.shell, stage: e.target.checked } })} /> Default stage block</label>
      </div>
    </div>
  );
}

function Mirror({ layout, fixtureIds, objectIds, setGhosts }: Props) {
  const { virtualStage: stage } = useApp();
  const [mode, setMode] = useState<"centre" | "object" | "axis">("centre");
  const [around, setAround] = useState("");
  const [axis, setAxis] = useState<MirrorAxis>({ point: { x: 0, y: 0 }, angle: 0 });
  const [result, setResult] = useState<MirrorResult | null>(null);
  const object = layout.objects.find((o) => o.id === around);
  const chosen: MirrorAxis | null = mode === "centre" ? CENTRELINE : mode === "object" ? object ? { point: { x: object.position.x, y: object.position.y }, angle: 0 } : null : axis;
  const mirrored = objectIds.filter((id) => !(mode === "object" && id === around));
  const show = (next: MirrorResult | null) => { setResult(next); setGhosts(next); };
  return (
    <div className="l9-columns">
      <div>
        <h4>Mirror {fixtureIds.length} fixture(s), {mirrored.length} object(s)</h4>
        <p className="hint">Tick fixtures in Scene Objects &amp; Fixtures, or select one item.</p>
        <label>Around<select value={mode} onChange={(e) => { setMode(e.target.value as typeof mode); show(null); }}><option value="centre">Stage centreline</option><option value="object">Selected object</option><option value="axis">Custom axis</option></select></label>
        {mode === "object" && <label>Object<select value={around} onChange={(e) => { setAround(e.target.value); show(null); }}><option value="">Choose…</option>{layout.objects.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
        {mode === "axis" && <><NumberField label="Axis passes through X" value={axis.point.x} onChange={(x) => { setAxis({ ...axis, point: { ...axis.point, x } }); show(null); }} /><NumberField label="Axis passes through Y" value={axis.point.y} onChange={(y) => { setAxis({ ...axis, point: { ...axis.point, y } }); show(null); }} /><NumberField label="Axis angle from depth (°)" value={axis.angle} step={5} onChange={(angle) => { setAxis({ ...axis, angle }); show(null); }} /></>}
        <div className="capture-button-row">
          <button disabled={!chosen || (!fixtureIds.length && !mirrored.length)} onClick={() => show(stage.previewMirror(fixtureIds, mirrored, chosen!))}>Preview</button>
          <button className="success" disabled={!result} onClick={() => { stage.applyMirror(result!); show(null); }}>Apply</button>
          <button disabled={!result} onClick={() => show(null)}>Cancel</button>
        </div>
      </div>
      <div>
        {result && <><h4>Preview</h4>{[...result.fixtures, ...result.objects].map((x) => <p key={x.id}><span>{x.name} <small>x {x.position.x.toFixed(2)}, y {x.position.y.toFixed(2)}, z {x.position.z.toFixed(2)}</small></span></p>)}{result.warnings.map((w) => <p className="l9-warn" key={w}>{w}</p>)}<p className="hint">Copies are virtual: DMX patch links are never duplicated.</p></>}
      </div>
    </div>
  );
}

function Measure({ layout, fixtureIds, objectIds, measuring, setMeasuring, draft, setDraft }: Props) {
  const { virtualStage: stage } = useApp();
  const [label, setLabel] = useState("");
  const units = layout.units ?? "metric";
  return (
    <div className="l9-columns">
      <div>
        <h4>Point to point</h4>
        <button className={measuring ? "success" : "primary"} onClick={() => { setMeasuring(!measuring); setDraft(null); }}>{measuring ? "Stop measuring" : "Measure two points"}</button>
        {draft && <><p><b>{measurementText(draft, units)}</b> <small>{draft.source === "calibrated" ? "from calibrated geometry" : "estimated geometry"}</small></p><label>Label<input value={label} placeholder="Optional" onChange={(e) => setLabel(e.target.value)} /></label><button onClick={() => { stage.addMeasurement({ ...draft, label: label.trim() || "Measurement", visible: true }); setDraft(null); setLabel(""); }}>Keep as annotation</button><button onClick={() => setDraft(null)}>Discard</button></>}
        <h4>Saved ({layout.measurements?.length ?? 0})</h4>
        {(layout.measurements ?? []).map((m) => <p key={m.id}><span>{m.label}: <b>{measurementText(m, units)}</b></span><button onClick={() => stage.updateMeasurement(m.id, { visible: !m.visible })}>{m.visible ? "Hide" : "Show"}</button><button className="danger" onClick={() => stage.removeMeasurement(m.id)}>Remove</button></p>)}
      </div>
      <div>
        <h4>Stage and selection</h4>
        {quickMeasures(layout, fixtureIds, objectIds).map((m, i) => <p key={`${m.label}${i}`}><span>{m.label}: <b>{m.source === "estimated" ? "≈ " : ""}{formatLength(distance3(m.a, m.b), units)}</b></span><button onClick={() => stage.addMeasurement({ a: m.a, b: m.b, source: m.source, label: m.label, visible: true })}>Keep</button></p>)}
        <p className="hint">≈ marks values from estimated geometry. These are planning figures, not survey measurements.</p>
      </div>
    </div>
  );
}

function download(bytes: Uint8Array, name: string) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: "application/zip" })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function Package({ layout }: { layout: VenueLayout }) {
  const { virtualStage: stage, lighting } = useApp();
  const [originals, setOriginals] = useState(true);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string[]>([]);
  const exportPackage = async () => {
    setBusy(true); setReport(["Building package…"]);
    try {
      const result = await buildStagePackage({
        layout: stage.active(), rigs: stage.listRigs(), patch: lighting.getConfig().fixtures.map((f) => ({ id: f.id, name: f.name })), includeOriginals: originals, appVersion: __APP_VERSION__,
        load: async (id) => { const blob = await loadStageImage(id); return blob ? new Uint8Array(await blob.arrayBuffer()) : null; },
      });
      download(result.bytes, `${layout.name.replace(/[^\w -]+/g, "").trim() || "stage"}.dbdjstage`);
      setReport([`Exported ${result.manifest.assets.filter((a) => a.included).length} asset(s), ${(result.bytes.length / 1048576).toFixed(1)} MB.`, ...result.missing.map((m) => `Missing on this machine, not included: ${m}`)]);
    } catch (error) { setReport([error instanceof Error ? error.message : String(error)]); }
    setBusy(false);
  };
  const importPackage = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setReport(["Validating package…"]);
    try {
      if (file.size > 2 * 1024 * 1024 * 1024) throw new Error("Package is too large to import safely.");
      const read = await readStagePackage(new Uint8Array(await file.arrayBuffer()));
      const ids = new Map<string, string>(); let reused = 0;
      for (const { asset, bytes } of read.assets) {
        const stored = await saveStageImage(new Blob([bytes.slice().buffer], { type: asset.mimeType }), asset.name);
        ids.set(asset.id, stored.assetId); if (stored.deduplicated) reused++;
      }
      const scene = remapAssets(read.scene, ids);
      const added = stage.importPackage(scene.layout, scene.rigs);
      const unresolved = added.fixtures.filter((f) => f.unresolvedPatch).length;
      setReport([`Imported “${added.name}” as a new venue: ${read.assets.length} asset(s)${reused ? `, ${reused} already stored` : ""}.`, ...read.missing.map((m) => `Missing asset: ${m}`), ...read.corrupted.map((m) => `Corrupted asset skipped: ${m}`), ...(unresolved ? [`${unresolved} fixture(s) referred to patch entries that do not exist here; they are virtual and marked “!”. The DMX patch was not changed.`] : [])]);
    } catch (error) { setReport([error instanceof Error ? error.message : String(error)]); }
    setBusy(false);
  };
  return (
    <div className="l9-columns">
      <div>
        <h4>Export this stage</h4>
        <label><input type="checkbox" checked={originals} onChange={(e) => setOriginals(e.target.checked)} /> Include original high-resolution photographs and floor plan</label>
        <p className="hint">Imported models are always included. Previews, outlines, cameras, measurements, fixtures and used rigs travel with the scene. No library, DMX patch or settings data is included.</p>
        <button className="primary" disabled={busy} onClick={() => void exportPackage()}>Export Stage Package</button>
      </div>
      <div>
        <h4>Import</h4>
        <label className="capture-file">Import Stage Package<input type="file" accept=".dbdjstage,.zip" disabled={busy} onChange={(e) => { void importPackage(e.target.files?.[0]); e.target.value = ""; }} /></label>
        {report.map((line) => <p key={line} role="status">{line}</p>)}
      </div>
    </div>
  );
}

/** Mirrored copies drawn alongside the live fixtures while previewing. */
export const ghostRender = (ghosts: MirrorResult | null): StageRenderFixture[] => (ghosts?.fixtures ?? []).map((f) => ({ ...f, brightness: .5, colour: "#39dca0", pan: .5, tilt: .5, strobe: 0, gobo: 0, zoom: .45, status: "virtual" }));
