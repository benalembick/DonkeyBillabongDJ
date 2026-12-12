/** Put part of a reference photograph on an object's face, with perspective correction and preview. */
import { useEffect, useState } from "react";
import { extractSurface } from "../../../lighting/stage/photoTextures";
import { isValidQuad, orderQuad } from "../../../lighting/stage/homography";
import { referencePhotos } from "../../../lighting/stage/multiPhoto";
import { importStagePhoto } from "../../../lighting/stage/assets";
import type { StageImagePoint, StageObject, StageTextureFace } from "../../../lighting/stage/types";
import { useApp } from "../../context";
import { PhotoCanvas, StageDialog, svgPoints, uid } from "./common";

const FACES: [StageTextureFace, string][] = [["front", "Front"], ["back", "Back"], ["left", "Left side"], ["right", "Right side"], ["top", "Top"]];

export function SurfaceTextureEditor({ object, close }: { object: StageObject; close: () => void }) {
  const { virtualStage: stage } = useApp();
  const [, redraw] = useState(0);
  const photos = referencePhotos(stage.active());
  const [photoId, setPhotoId] = useState(() => photos.find((r) => r.photo.id === object.material?.sourceImageId)?.id ?? photos[0]?.id ?? "");
  const [points, setPoints] = useState<StageImagePoint[]>(object.material?.quad ?? []);
  const [face, setFace] = useState<StageTextureFace>(object.material?.face ?? (object.type === "platform" ? "top" : "front"));
  const [drag, setDrag] = useState<number | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const reference = photos.find((r) => r.id === photoId);
  const url = reference?.photo.previewDataUrl ?? reference?.photo.dataUrl;
  const valid = points.length === 4 && isValidQuad(points);

  useEffect(() => {
    let live = true;
    setPreview(null);
    if (valid && url) void extractSurface(url, { quad: points }, 400).then((canvas) => { if (live) setPreview(canvas?.toDataURL("image/jpeg", .85) ?? null); });
    return () => { live = false; };
  }, [url, valid, JSON.stringify(points)]);

  const add = async (file: File | undefined) => {
    if (!file) return;
    try {
      const photo = await importStagePhoto(file);
      const current = stage.active();
      const id = uid("reference");
      stage.addReference({ id, name: photo.name, viewpoint: "close-up", photo, camera: current.capture?.photoMatch ?? { position: { x: 0, y: -current.room.depth * .8, z: 1.7 }, target: { x: 0, y: 0, z: 1.4 }, fieldOfView: 55, cameraHeight: 1.7, approximate: true, overlayOpacity: .5 }, calibration: "default", annotations: [], measurements: [], controlPoints: [], visible: true });
      setPhotoId(id); setPoints([]); redraw((x) => x + 1);
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };

  const apply = () => {
    if (!reference || !valid) return;
    if (object.material?.sourceImageId && !window.confirm(`Replace the photo texture already on "${object.name}"?`)) return;
    const quad = orderQuad(points);
    const xs = quad.map((p) => p.x); const ys = quad.map((p) => p.y);
    stage.setSurfaceMaterial(object.id, { sourceImageId: reference.photo.id, quad, face, crop: { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }, opacity: 1, brightness: 1, scale: 1, rotation: 0, tint: "#ffffff", visible: true });
    close();
  };

  return (
    <StageDialog title={`Photo surface · ${object.name}`} subtitle="Select the four corners of a flat surface" close={close} closeLabel="Cancel" wide>
      <div className="l9-split">
        <aside className="l9-side">
          <label>Photograph<select value={photoId} onChange={(e) => { setPhotoId(e.target.value); setPoints([]); }}>{photos.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.viewpoint})</option>)}</select></label>
          <label className="capture-file">Add a photograph<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { void add(e.target.files?.[0]); e.target.value = ""; }} /></label>
          <label>Object face<select value={face} onChange={(e) => setFace(e.target.value as StageTextureFace)}>{FACES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <p className="hint">Click the surface's four corners in any order, then drag to refine. Only what the photo shows can be used — hidden or blocked areas are not reconstructed.</p>
          <button onClick={() => setPoints([])} disabled={!points.length}>Clear corners</button>
          <h4>Preview</h4>
          {preview ? <img className="l9-rectified" src={preview} alt="Perspective-corrected surface preview" /> : <p className={points.length === 4 && !valid ? "l9-error" : "hint"}>{points.length === 4 && !valid ? "These corners do not form a usable surface. The neutral material will be kept." : `${points.length}/4 corners`}</p>}
          {object.material?.sourceImageId && <button className="danger" onClick={() => { stage.setSurfaceMaterial(object.id, undefined); close(); }}>Remove current texture</button>}
          {message && <p className="l9-error">{message}</p>}
        </aside>
        <main className="l9-main">
          {reference ? (
            <PhotoCanvas src={url} aspect={reference.photo.width / reference.photo.height}
              onDown={(p) => { const hit = points.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < .025); if (hit >= 0) setDrag(hit); else if (points.length < 4) setPoints([...points, p]); }}
              onMove={(p) => { if (drag !== null) setPoints((all) => all.map((q, i) => (i === drag ? p : q))); }}
              onUp={() => setDrag(null)}>
              {points.length > 1 && <polygon points={svgPoints(points.length === 4 ? orderQuad(points) : points)} fill="#6be5d033" stroke="#6be5d0" strokeWidth="5" />}
              {points.map((p, i) => <circle key={i} cx={p.x * 1000} cy={p.y * 1000} r="13" fill="#fff" stroke="#6be5d0" strokeWidth="6" />)}
            </PhotoCanvas>
          ) : <p className="hint">Add a photograph to start.</p>}
        </main>
      </div>
      <footer><button onClick={close}>Cancel</button><span /><button className="success" disabled={!valid || !preview} onClick={apply}>Apply to {face} face</button></footer>
    </StageDialog>
  );
}
