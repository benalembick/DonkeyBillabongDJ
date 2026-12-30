import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import type { LaserRenderState, StageCameraState, StagePoint, StageRenderFixture, StageView, VenueLayout } from "../../lighting/stage/types";
import { modelKey, releaseModel, retainModel } from "../../lighting/stage/modelLoader";
import { programFeed } from "../../unified/programFeed";
import { DEFAULT_SCREEN, screenLayout } from "../../lighting/stage/screen";
import { photoTexture } from "../../lighting/stage/photoTextures";
import { referencePhotos } from "../../lighting/stage/multiPhoto";
import { DEFAULT_SNAP, FIXTURE_STATUS, fixtureStatus, measurementText } from "../../lighting/stage/tools";
import type { StageTransformTool } from "./VirtualStageTab";

interface Props {
  layout: VenueLayout;
  fixtures: StageRenderFixture[];
  view: StageView;
  quality: "low" | "medium" | "high";
  selected: string | null;
  selectedObject?: string | null;
  aimingFixtureId?: string | null;
  initialCamera?: StageCameraState;
  editable: boolean;
  transformTool: StageTransformTool;
  popup?: boolean;
  onSelect: (id: string | null) => void;
  onSelectObject?: (id: string | null) => void;
  onMove: (id: string, position: StagePoint) => void;
  onMoveObject?: (id: string, position: StagePoint) => void;
  onRotateObject?: (id: string, rotation: StagePoint) => void;
  onResizeObject?: (id: string, size: StagePoint) => void;
  onTransformTool?: (tool: StageTransformTool) => void;
  onDropSelected?: () => void;
  onAimPreview?: (id: string, target: StagePoint) => void;
  onAimCommit?: (id: string, target: StagePoint) => void;
  onCameraChange?: (state: StageCameraState) => void;
  /** Click two surfaces to measure; receives the point and the object hit (if any). */
  measuring?: boolean;
  onMeasurePoint?: (point: StagePoint, objectId: string | null) => void;
  /** Unsaved measurement being shown. */
  draftMeasurements?: { a: StagePoint; b: StagePoint; source: "calibrated" | "estimated" }[];
  /** Existing patch ids, to mark fixture association status. Omit to hide badges. */
  patchedIds?: ReadonlySet<string>;
  /** Holding Alt (or the toolbar toggle) disables snapping while dragging. */
  snapDisabled?: boolean;
  onSnapSuspend?: (suspended: boolean) => void;
  /** Arrow keys / Page Up / Page Down on the selected item: an offset in metres. Omit while a dialog is open. */
  onNudge?: (delta: StagePoint, repeat: boolean) => void;
  /** Opacity of the reference photograph overlaid in the "reference" view. */
  overlayOpacity?: number;
}

interface Runtime {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  transform: TransformControls;
  transformHelper: THREE.Object3D;
  content: THREE.Group;
  selectableObjects: THREE.Object3D[];
  aimSurfaces: THREE.Object3D[];
  selectionHelpers: THREE.BoxHelper[];
  resize: ResizeObserver;
  layoutCanvas: () => void;
  models: Set<string>;
}

const world = (p: StagePoint) => new THREE.Vector3(p.x, p.z, -p.y);
const stagePoint = (p: THREE.Vector3): StagePoint => ({ x: p.x, y: -p.z, z: p.y });

/** Form controls that use the arrow keys themselves. */
const ownsArrowKeys = (target: EventTarget | null) => target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement
  || (target instanceof HTMLInputElement && target.type !== "checkbox") || (target instanceof HTMLElement && target.isContentEditable);

/** Left/right and up/down follow the screen, locked to the nearest stage axis; front and side views raise and lower. */
function nudgeDelta(key: string, camera: THREE.Camera, step: number): StagePoint | null {
  const right = stagePoint(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0));
  const across = Math.abs(right.x) >= Math.abs(right.y) ? { x: Math.sign(right.x) || 1, y: 0 } : { x: 0, y: Math.sign(right.y) };
  const upright = Math.abs(camera.getWorldDirection(new THREE.Vector3()).y) < .05;
  const ahead = upright ? { x: 0, y: 0, z: 1 } : { x: -across.y, y: across.x, z: 0 };
  const by = (v: { x: number; y: number; z?: number }, sign: number): StagePoint => ({ x: v.x * step * sign, y: v.y * step * sign, z: (v.z ?? 0) * step * sign });
  if (key === "ArrowRight") return by(across, 1);
  if (key === "ArrowLeft") return by(across, -1);
  if (key === "ArrowUp") return by(ahead, 1);
  if (key === "ArrowDown") return by(ahead, -1);
  if (key === "PageUp") return by({ x: 0, y: 0, z: 1 }, 1);
  if (key === "PageDown") return by({ x: 0, y: 0, z: 1 }, -1);
  return null;
}
const stageRotation = (rotation: THREE.Euler): StagePoint => ({ x: THREE.MathUtils.radToDeg(rotation.x), y: -THREE.MathUtils.radToDeg(rotation.z), z: THREE.MathUtils.radToDeg(rotation.y) });
const material = (colour: THREE.ColorRepresentation, roughness = .72, metalness = .08) => new THREE.MeshStandardMaterial({ color: colour, roughness, metalness });

export function StageViewport3D(props: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLImageElement>(null);
  const altRef = useRef(false);
  const [assetRevision, setAssetRevision] = useState(0);
  const [assetStatus, setAssetStatus] = useState("");
  const reference = props.view === "reference" ? referencePhotos(props.layout).find((r) => r.id === props.layout.activeReferenceId) ?? referencePhotos(props.layout)[0] : undefined;
  const aspectRef = useRef<number | null>(null);
  aspectRef.current = reference ? reference.photo.width / reference.photo.height : null;
  const runtimeRef = useRef<Runtime | null>(null);
  // Keep the Program picture flowing while any visible screen in this layout is set to show it.
  const wantsProgram = props.layout.objects.some((o) => o.type === "screen" && o.visible !== false && o.screen?.source === "program");
  useEffect(() => {
    if (!wantsProgram) return; const release = programFeed.retain(); let shape = ""; 
    // The screens are laid out from the picture's size, so rebuild once it is known (or its shape changes).
    const t = setInterval(() => { const k = programFeed.w + "x" + programFeed.h; if (programFeed.w && k !== shape) { shape = k; setAssetRevision((n) => n + 1); } }, 300);
    return () => { clearInterval(t); release(); };
  }, [wantsProgram]);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;
    renderer.setClearColor(0x05070b, 1);
    renderer.domElement.className = "l7-stage-webgl";
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x060910, .014);
    const camera = new THREE.PerspectiveCamera(48, 1, .05, 300);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = .08;
    controls.screenSpacePanning = true;
    controls.maxPolarAngle = Math.PI * .495;
    const transform = new TransformControls(camera, renderer.domElement);
    transform.setMode("translate");
    transform.setSize(.75);
    const transformHelper = transform.getHelper();
    scene.add(transformHelper);
    transform.addEventListener("dragging-changed", (event) => { controls.enabled = !event.value; });
    transform.addEventListener("mouseUp", () => {
      const object = transform.object;
      propsRef.current.onSnapSuspend?.(altRef.current || !!propsRef.current.snapDisabled);
      const id = object?.userData.fixtureId as string | undefined;
      if (id && object) propsRef.current.onMove(id, stagePoint(object.position));
      const objectId = object?.userData.stageObjectId as string | undefined;
      if (objectId && object) {
        if (propsRef.current.transformTool === "rotate") propsRef.current.onRotateObject?.(objectId, stageRotation(object.rotation));
        else if (propsRef.current.transformTool === "scale") {
          const original = object.userData.stageObjectSize as StagePoint | undefined;
          if (original) propsRef.current.onResizeObject?.(objectId, { x: Math.abs(original.x * object.scale.x), y: Math.abs(original.y * object.scale.z), z: Math.abs(original.z * object.scale.y) });
        } else propsRef.current.onMoveObject?.(objectId, stagePoint(object.position));
      }
      propsRef.current.onSnapSuspend?.(!!propsRef.current.snapDisabled);
    });
    const content = new THREE.Group();
    scene.add(content);
    // In the reference view the canvas is letterboxed to the photograph so the overlay lines up exactly.
    const layoutCanvas = () => {
      const width = Math.max(1, host.clientWidth); const height = Math.max(1, host.clientHeight);
      const aspect = aspectRef.current;
      const w = aspect ? Math.min(width, height * aspect) : width; const h = aspect ? w / aspect : height;
      const style = renderer.domElement.style;
      style.width = aspect ? `${w}px` : ""; style.height = aspect ? `${h}px` : ""; style.marginLeft = aspect ? `${(width - w) / 2}px` : ""; style.marginTop = aspect ? `${(height - h) / 2}px` : "";
      const overlay = overlayRef.current;
      if (overlay) Object.assign(overlay.style, { width: `${w}px`, height: `${h}px`, left: `${(width - w) / 2}px`, top: `${(height - h) / 2}px` });
      renderer.setSize(Math.round(w), Math.round(h), false); camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    const resize = new ResizeObserver(layoutCanvas);
    resize.observe(host);
    const runtime: Runtime = { scene, camera, renderer, controls, transform, transformHelper, content, selectableObjects: [], aimSurfaces: [], selectionHelpers: [], resize, layoutCanvas, models: new Set() };
    const alt = (event: KeyboardEvent) => { if (event.key === "Alt") { altRef.current = event.type === "keydown"; if (transform.dragging) { event.preventDefault(); transform.setTranslationSnap(null); } } };
    window.addEventListener("keydown", alt); window.addEventListener("keyup", alt);
    const keys = (event: KeyboardEvent) => {
      const { onNudge, onSelect, onSelectObject, editable, selected, selectedObject } = propsRef.current;
      if (!onNudge || !editable || !(selected || selectedObject) || event.altKey || event.ctrlKey || event.metaKey) return;
      if (ownsArrowKeys(event.target)) return;
      // Escape deselects, which hands the arrow keys back to the music library.
      if (event.key === "Escape") { onSelect(null); onSelectObject?.(null); return; }
      const move = nudgeDelta(event.key, camera, event.shiftKey ? .1 : .01);
      if (!move) return;
      // Capture phase, so the app's library shortcuts on the same keys don't also fire.
      event.preventDefault(); event.stopImmediatePropagation();
      onNudge(move, event.repeat);
    };
    window.addEventListener("keydown", keys, true);
    runtimeRef.current = runtime;
    // Frame immediately as well as on later preset changes. This is important for a newly mounted
    // floating viewport, whose first paint can otherwise occur with the camera at the origin.
    frameCamera(runtime, propsRef.current.layout, propsRef.current.view, propsRef.current.initialCamera);
    const pointer = new THREE.Vector2(); const raycaster = new THREE.Raycaster();
    let pointerStart: { x: number; y: number; id: number } | null = null;
    let aimTarget: StagePoint | null = null;
    const setRay = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
    };
    const aimAtPointer = (event: PointerEvent, commit: boolean) => {
      const id = propsRef.current.aimingFixtureId; if (!id) return false;
      setRay(event); const hit = raycaster.intersectObjects(runtime.aimSurfaces, true)[0]; if (!hit) return true;
      aimTarget = stagePoint(hit.point); propsRef.current.onAimPreview?.(id, aimTarget); if (commit) propsRef.current.onAimCommit?.(id, aimTarget); return true;
    };
    const pointerDown = (event: PointerEvent) => { (document.activeElement as HTMLElement | null)?.blur?.(); if (event.button !== 0 || transform.dragging) return; pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId }; if (propsRef.current.aimingFixtureId) { renderer.domElement.setPointerCapture(event.pointerId); aimAtPointer(event, false); } };
    const pointerMove = (event: PointerEvent) => { if (pointerStart?.id === event.pointerId && propsRef.current.aimingFixtureId) aimAtPointer(event, false); };
    const pointerUp = (event: PointerEvent) => {
      const start = pointerStart; pointerStart = null; if (!start || start.id !== event.pointerId || transform.dragging) return;
      if (propsRef.current.aimingFixtureId) { if (aimTarget) propsRef.current.onAimCommit?.(propsRef.current.aimingFixtureId, aimTarget); aimTarget = null; return; }
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
      setRay(event);
      if (propsRef.current.measuring) {
        const surface = raycaster.intersectObjects([...runtime.aimSurfaces, ...runtime.selectableObjects], true).find((h) => !h.object.userData.pickVolume);
        if (surface) propsRef.current.onMeasurePoint?.(stagePoint(surface.point), findSelectableParent(surface.object)?.userData.stageObjectId ?? null);
        return;
      }
      // Walk the hits so an enclosing venue scan never steals clicks from the equipment inside it.
      const selectable = raycaster.intersectObjects(runtime.selectableObjects, true).map((h) => findSelectableParent(h.object)).find((o) => o && !o.userData.surroundings);
      if (selectable?.userData.fixtureId) { propsRef.current.onSelect(selectable.userData.fixtureId); propsRef.current.onSelectObject?.(null); }
      else if (selectable?.userData.stageObjectId) { propsRef.current.onSelectObject?.(selectable.userData.stageObjectId); propsRef.current.onSelect(null); }
      // Empty clicks deliberately retain selection; camera navigation must never lose the inspector context.
    };
    controls.addEventListener("end", () => propsRef.current.onCameraChange?.({ position: stagePoint(camera.position), target: stagePoint(controls.target), fieldOfView: camera.fov }));
    renderer.domElement.addEventListener("pointerdown", pointerDown); renderer.domElement.addEventListener("pointermove", pointerMove); renderer.domElement.addEventListener("pointerup", pointerUp);
    renderer.setAnimationLoop(() => { if (programTex && programTexV !== programFeed.version) { programTexV = programFeed.version; programTex.needsUpdate = true; } controls.update(); cutAway(runtime.content, camera); runtime.selectionHelpers.forEach((helper) => helper.update()); renderer.render(scene, camera); });
    return () => {
      window.removeEventListener("keydown", alt); window.removeEventListener("keyup", alt); window.removeEventListener("keydown", keys, true);
      for (const key of runtime.models) releaseModel(key);
      runtime.models.clear();
      renderer.setAnimationLoop(null); renderer.domElement.removeEventListener("pointerdown", pointerDown); renderer.domElement.removeEventListener("pointermove", pointerMove); renderer.domElement.removeEventListener("pointerup", pointerUp); resize.disconnect();
      controls.dispose(); transform.dispose(); disposeObject(content); renderer.dispose(); renderer.domElement.remove(); runtimeRef.current = null;
    };
  }, []);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    runtime.renderer.setPixelRatio(Math.min(devicePixelRatio, props.quality === "high" ? 2 : props.quality === "medium" ? 1.35 : 1));
    runtime.scene.fog = new THREE.FogExp2(new THREE.Color(props.layout.background), .006 + props.layout.haze * .045);
    runtime.transform.detach();
    disposeObject(runtime.content); runtime.scene.remove(runtime.content);
    // Keep one cache reference per distinct model while this viewport shows it.
    const wanted = new Map(props.layout.objects.filter((o) => o.model && o.visible !== false).map((o) => [modelKey(o.model!), o.model!]));
    for (const key of [...runtime.models]) if (!wanted.has(key)) { releaseModel(key); runtime.models.delete(key); }
    const models = new Map<string, ReturnType<typeof retainModel>>();
    let loading = 0; const failed: string[] = [];
    for (const [key, ref] of wanted) {
      const held = runtime.models.has(key);
      const entry = retainModel(ref);
      if (held) releaseModel(key); else runtime.models.add(key);
      models.set(key, entry);
      if (entry.error) failed.push(`${ref.name}: ${entry.error}`);
      else if (!entry.built) { loading++; void entry.promise.then(() => setAssetRevision((x) => x + 1)); }
    }
    setAssetStatus(failed.length ? failed.join(" · ") : loading ? `Loading ${loading} model${loading === 1 ? "" : "s"}…` : "");
    runtime.content = buildScene(props, models);
    runtime.scene.add(runtime.content);
    runtime.selectableObjects = []; runtime.aimSurfaces = []; runtime.selectionHelpers = [];
    runtime.content.traverse((x) => { if (x.userData.fixtureId || x.userData.stageObjectId) runtime.selectableObjects.push(x); if (x.userData.aimSurface) runtime.aimSurfaces.push(x); if (x instanceof THREE.BoxHelper) runtime.selectionHelpers.push(x); });
    const selectedObject = runtime.selectableObjects.find((x) => x.userData.fixtureId === props.selected || x.userData.stageObjectId === props.selectedObject);
    if (selectedObject && props.editable) {
      const tool = selectedObject.userData.fixtureId ? "translate" : props.transformTool;
      runtime.transform.setMode(tool); runtime.transform.setSpace(tool === "translate" ? "world" : "local");
      runtime.transform.setTranslationSnap(props.snapDisabled || !(props.layout.snap ?? DEFAULT_SNAP).grid ? null : Math.max(.01, props.layout.grid)); runtime.transform.setRotationSnap(THREE.MathUtils.degToRad(5)); runtime.transform.setScaleSnap(.05); runtime.transform.attach(selectedObject);
    }
  }, [props.layout, props.fixtures, props.quality, props.selected, props.selectedObject, props.editable, props.transformTool, props.view, props.snapDisabled, props.draftMeasurements, props.patchedIds, assetRevision]);

  const referenceKey = reference ? `${reference.id}|${reference.calibration}|${reference.solveError ?? ""}|${reference.photo.assetId ?? ""}` : "";
  useEffect(() => { const runtime = runtimeRef.current; if (!runtime) return; runtime.layoutCanvas(); frameCamera(runtime, props.layout, props.view, props.view === "reference" ? undefined : props.initialCamera); }, [props.layout.id, props.view, referenceKey]);

  return <div ref={hostRef} className={`l7-stage-viewport${props.popup ? " is-popup" : ""}`}>
    {reference && <img ref={overlayRef} className="l9-reference-overlay" alt={`Reference photograph: ${reference.name}`} src={reference.photo.previewDataUrl ?? reference.photo.dataUrl} style={{ opacity: props.overlayOpacity ?? .45 }} />}
    {assetStatus && <div className="l9-asset-status" role="status">{assetStatus}</div>}
    {props.editable && (props.selected || props.selectedObject) && <div className="l7-transform-tools" aria-label="Selected item transform tool"><button className={props.transformTool === "translate" ? "active" : ""} onClick={() => props.onTransformTool?.("translate")} title="Move with the X, Y and Z arrows">Position</button><button disabled={!props.selectedObject} className={props.transformTool === "rotate" ? "active" : ""} onClick={() => props.onTransformTool?.("rotate")} title="Rotate around the X, Y and Z rings">Rotate</button><button disabled={!props.selectedObject} className={props.transformTool === "scale" ? "active" : ""} onClick={() => props.onTransformTool?.("scale")} title="Resize along the X, Y and Z handles">Size</button><button onClick={props.onDropSelected} title="Lower the selected item until it rests on the venue floor">Drop to floor</button></div>}
    <div className="l7-stage-hud"><span>{props.view === "perspective" ? "LEFT DRAG orbit" : "LEFT/RIGHT DRAG pan"}</span><span>RIGHT DRAG pan</span><span>WHEEL zoom</span>{props.aimingFixtureId ? <span className="accent">CLICK OR DRAG a surface to aim</span> : props.measuring ? <span className="accent">CLICK two surfaces to measure</span> : props.editable && <span className="accent">GIZMO drag to place · hold ALT for no snap</span>}{props.editable && props.onNudge && (props.selected || props.selectedObject) && <span className="accent">ARROWS move 1 cm · SHIFT 10 cm · PG UP/DN height</span>}</div>
    <small className="l6-watermark">VIRTUAL PREVIS · NO PHYSICAL POSITION FEEDBACK</small>
  </div>;
}

function findSelectableParent(object?: THREE.Object3D): THREE.Object3D | undefined {
  let current = object;
  while (current && !current.userData.fixtureId && !current.userData.stageObjectId) current = current.parent ?? undefined;
  return current;
}

function frameCamera(runtime: Runtime, layout: VenueLayout, view: StageView, saved?: StageCameraState) {
  // A solved or manual reference camera may look upwards, which the normal floor limit would clamp.
  runtime.controls.maxPolarAngle = view === "reference" ? Math.PI : Math.PI * .495;
  if (view === "reference") {
    const photos = referencePhotos(layout);
    const camera = (photos.find((r) => r.id === layout.activeReferenceId) ?? photos[0])?.camera;
    if (camera) {
      runtime.camera.position.copy(world(camera.position)); runtime.controls.target.copy(world(camera.target)); runtime.camera.fov = camera.fieldOfView; runtime.camera.updateProjectionMatrix();
      runtime.controls.enableRotate = true; runtime.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE; runtime.controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
      runtime.camera.lookAt(runtime.controls.target); runtime.controls.update();
      return;
    }
  }
  if (saved) { runtime.camera.position.copy(world(saved.position)); runtime.controls.target.copy(world(saved.target)); if (saved.fieldOfView) { runtime.camera.fov = saved.fieldOfView; runtime.camera.updateProjectionMatrix(); } }
  if (!saved && view === "photo-match" && layout.capture?.photoMatch) {
    runtime.camera.position.copy(world(layout.capture.photoMatch.position)); runtime.controls.target.copy(world(layout.capture.photoMatch.target)); runtime.camera.fov = layout.capture.photoMatch.fieldOfView; runtime.camera.updateProjectionMatrix();
  } else { runtime.camera.fov = 48; runtime.camera.updateProjectionMatrix(); }
  const span = Math.max(layout.room.width, layout.room.depth);
  const target = new THREE.Vector3(0, Math.min(2, layout.room.height * .25), -layout.room.depth * .08);
  const positions: Record<StageView, THREE.Vector3> = {
    perspective: new THREE.Vector3(span * .52, layout.room.height * .55, span * .72),
    "photo-match": new THREE.Vector3(0, layout.room.height * .35, span * .9),
    reference: new THREE.Vector3(0, layout.room.height * .35, span * .9),
    top: new THREE.Vector3(0, span * 1.08, 0.001),
    front: new THREE.Vector3(0, layout.room.height * .35, span * .9),
    left: new THREE.Vector3(-span * .9, layout.room.height * .35, 0),
    right: new THREE.Vector3(span * .9, layout.room.height * .35, 0),
    side: new THREE.Vector3(span * .9, layout.room.height * .35, 0),
  };
  if (!saved && !(view === "photo-match" && layout.capture?.photoMatch)) { runtime.camera.position.copy(positions[view]); runtime.controls.target.copy(target); }
  runtime.controls.enableRotate = view === "perspective" || view === "photo-match";
  runtime.controls.mouseButtons.LEFT = view === "perspective" || view === "photo-match" ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
  runtime.controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
  runtime.camera.lookAt(runtime.controls.target); runtime.controls.update();
}

type Models = Map<string, ReturnType<typeof retainModel>>;
type LayoutObject = VenueLayout["objects"][number];
const photoUrlFor = (layout: VenueLayout, id: string | undefined): string | undefined => {
  const photos = [layout.capture?.sourcePhoto, ...(layout.references ?? []).map((r) => r.photo)];
  const photo = photos.find((p) => p?.id === id);
  return photo?.previewDataUrl ?? photo?.dataUrl;
};

function buildScene(props: Props, models: Models) {
  const { layout, fixtures, quality, view, selected } = props;
  const selectedObject = props.selectedObject ?? null;
  const group = new THREE.Group();
  group.add(new THREE.HemisphereLight(0x9fb9d8, 0x090b10, (layout.houseLights === false ? .2 : .62) + layout.ambient));
  const key = new THREE.DirectionalLight(0xc8dcf3, 2.1); key.position.set(-6, 10, 8); group.add(key);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(layout.room.width, layout.room.depth), material(0x202733, .88));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -.004; floor.receiveShadow = true; floor.userData.aimSurface = true; group.add(floor);
  const grid = new THREE.GridHelper(Math.max(layout.room.width, layout.room.depth), Math.round(Math.max(layout.room.width, layout.room.depth) / Math.max(.5, layout.grid)), 0x38536d, 0x202e3c);
  grid.position.y = .008; if (layout.gridVisible !== false) group.add(grid);
  const wallMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(layout.background).lerp(new THREE.Color(0x263343), .28), roughness: .92, side: THREE.DoubleSide });
  if (layout.shell?.walls !== false) {
    const back = new THREE.Mesh(new THREE.PlaneGeometry(layout.room.width, layout.room.height), wallMat); back.position.set(0, layout.room.height / 2, -layout.room.depth / 2); back.userData.aimSurface = true; group.add(back);
  }
  const photo = layout.capture?.sourcePhoto; const photoUrl = photo?.previewDataUrl ?? photo?.dataUrl;
  if (photoUrl && view === "photo-match" && layout.capture?.backdropMode !== "neutral" && layout.capture?.backdropMode !== "textured") {
    const backdropMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, side: THREE.DoubleSide });
    void photoTexture(photoUrl).then((texture) => { if (texture) { backdropMaterial.map = texture; backdropMaterial.opacity = layout.capture?.photoMatch?.overlayOpacity ?? 1; backdropMaterial.needsUpdate = true; } });
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(layout.room.width * .92, layout.room.height * .92), backdropMaterial);
    backdrop.position.set(0, layout.room.height / 2, -layout.room.depth / 2 + .015); backdrop.userData.photoBackdrop = true; group.add(backdrop);
  }
  if (layout.shell?.walls !== false) for (const side of [-1, 1]) { if ((side < 0 && view === "left") || (side > 0 && (view === "right" || view === "side"))) continue; const wall = new THREE.Mesh(new THREE.PlaneGeometry(layout.room.depth, layout.room.height), wallMat.clone()); wall.rotation.y = Math.PI / 2; wall.position.set(side * layout.room.width / 2, layout.room.height / 2, 0); wall.userData.aimSurface = true; group.add(wall); }
  if (layout.shell?.stage !== false) {
    const stage = new THREE.Mesh(new THREE.BoxGeometry(layout.stage.width, Math.max(.01, layout.stage.height), layout.stage.depth), material(0x252d38, .78, .15));
    stage.position.copy(world({ x: 0, y: layout.room.depth * .27, z: layout.stage.height / 2 })); stage.receiveShadow = true; stage.userData.aimSurface = true; group.add(stage);
  }
  const textured = layout.capture?.backdropMode !== "photo" && layout.capture?.backdropMode !== "neutral";
  for (const object of layout.objects) {
    if (object.visible === false || (object.type === "ceiling" && view === "top")) continue;
    // The capture display mode only governs textures that came from the capture photo.
    const url = object.material?.sourceImageId === photo?.id && !textured ? undefined : photoUrlFor(layout, object.material?.sourceImageId);
    addStageObject(group, object, object.id === selectedObject, url, models, layout.room);
  }
  fixtures.forEach((fixture, index) => {
    addFixture(group, fixture, fixture.id === selected, layout, quality, index);
    if (props.patchedIds && layout.statusBadges !== false) {
      const status = FIXTURE_STATUS[fixtureStatus(fixture, props.patchedIds, layout).kind];
      const badge = textSprite(status.icon, status.colour, .34);
      badge.position.copy(world(fixture.position)).add(new THREE.Vector3(0, .52, 0)); group.add(badge);
    }
  });
  const measurements = [...(layout.measurements ?? []).filter((m) => m.visible !== false), ...(props.draftMeasurements ?? [])];
  for (const m of measurements) addMeasurement(group, m, layout.units);
  return group;
}

const spriteTextures = new Map<string, { texture: THREE.CanvasTexture; ratio: number }>();
/** A camera-facing label. Textures are cached (bounded) because the scene rebuilds often. */
function textSprite(label: string, colour: string, height: number): THREE.Sprite {
  const key = `${label}|${colour}`;
  let entry = spriteTextures.get(key);
  if (!entry) {
    const canvas = document.createElement("canvas"); const context = canvas.getContext("2d")!;
    context.font = "bold 44px sans-serif"; canvas.width = Math.max(64, Math.ceil(context.measureText(label).width) + 28); canvas.height = 64;
    context.fillStyle = "#0b1017e8"; context.strokeStyle = colour; context.lineWidth = 5;
    context.beginPath(); context.roundRect(3, 3, canvas.width - 6, 58, 24); context.fill(); context.stroke();
    context.font = "bold 40px sans-serif"; context.fillStyle = colour; context.textAlign = "center"; context.textBaseline = "middle"; context.fillText(label, canvas.width / 2, 34);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
    entry = { texture, ratio: canvas.width / canvas.height };
    spriteTextures.set(key, entry);
    if (spriteTextures.size > 80) { const oldest = spriteTextures.keys().next().value!; spriteTextures.get(oldest)!.texture.dispose(); spriteTextures.delete(oldest); }
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: entry.texture, depthTest: false, transparent: true }));
  sprite.scale.set(height * entry.ratio, height, 1); sprite.renderOrder = 30; sprite.raycast = () => undefined;
  return sprite;
}

function addMeasurement(group: THREE.Group, m: { a: StagePoint; b: StagePoint; source: "calibrated" | "estimated" }, units: VenueLayout["units"]) {
  const a = world(m.a); const b = world(m.b);
  const colour = m.source === "calibrated" ? "#39dca0" : "#ffd166";
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: colour, depthTest: false }));
  line.renderOrder = 25; line.raycast = () => undefined; group.add(line);
  const label = textSprite(measurementText(m, units), colour, .32);
  label.position.copy(a).add(b).multiplyScalar(.5).add(new THREE.Vector3(0, .2, 0)); group.add(label);
}

function addStageObject(group: THREE.Group, object: LayoutObject, selected: boolean, sourcePhoto: string | undefined, models: Models, room: VenueLayout["room"]) {
  const root = new THREE.Group(); root.userData.stageObjectId = object.id; root.userData.stageObjectSize = { ...object.size }; root.position.copy(world(object.position)); applyObjectRotation(root, object.rotation);
  const human = ["performer", "singer", "guitarist", "bassist"].includes(object.type);
  if (object.model) { addImportedModel(root, object, models); }
  else if (human) addPerformer(root, object); else if (object.type === "truss" || object.type === "vertical-truss") addTruss(root, object, object.type === "vertical-truss");
  else if (object.type === "stand") addLightingStand(root, object);
  else if (object.type === "speaker") addSpeaker(root, object);
  else if (object.type === "screen") addScreen(root, object);
  else if (object.type === "booth") addBooth(root, object);
  else if (object.type === "keyboard") addKeyboard(root, object, false);
  else if (object.type === "piano") addKeyboard(root, object, true);
  else if (object.type === "drums") addDrumKit(root, object);
  else if (object.type === "chair") addChair(root, object);
  else if (object.type === "table") addTable(root, object);
  else if (object.type === "lectern") addLectern(root, object);
  else if (object.type === "marker") addTargetMarker(root, object);
  else if (object.type === "column") { const column = new THREE.Mesh(new THREE.CylinderGeometry(.5, .5, 1, 20), material(0x5d6773, .7)); column.scale.set(object.size.x, object.size.z, object.size.y); root.add(column); }
  else if (object.type === "door" || object.type === "window") addOpening(root, object);
  else if (object.type === "zone" || object.type === "ceiling") addSlab(root, object);
  else if (object.outline && object.outline.length >= 3) addOutlinePrism(root, object, material(0x303b49, .78, .1));
  else addPrimitiveObject(root, object);
  if (sourcePhoto && object.material?.visible !== false && object.material?.sourceImageId) addPhotoSurface(root, object, sourcePhoto);
  if (object.proxy) {
    // Proxies stay see-through so the scan beneath remains visible, while still catching light and aim.
    root.traverse((child) => { const mesh = child as THREE.Mesh; if (mesh.isMesh) { const m = mesh.material as THREE.Material; m.transparent = true; m.opacity = .28; m.depthWrite = false; } });
    root.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(object.size.x, object.size.z, object.size.y)), new THREE.LineBasicMaterial({ color: 0x6bd8ff })));
  }
  const surroundings = !!object.model && (object.model.usage === "complete-venue" || object.model.usage === "environment");
  root.userData.surroundings = surroundings;
  markCutaway(root, object, room);
  if (!object.model) root.traverse((child) => { const mesh = child as THREE.Mesh; if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true; mesh.userData.aimSurface = object.aimable !== false && object.type !== "zone"; } });
  group.add(root);
  if (selected) { root.updateMatrixWorld(true); const outline = new THREE.BoxHelper(root, 0x39dca0); outline.userData.selectionOutline = true; group.add(outline); }
  if (object.type === "screen" && !object.model) { const glow = new THREE.PointLight(0x37a8ff, 7, Math.max(object.size.x, object.size.z)); glow.position.copy(root.position).add(new THREE.Vector3(0, 0, .35)); group.add(glow); }
}

/** Mark perimeter walls (and ceilings) so an enclosed room never blocks the view of its own stage. */
function markCutaway(root: THREE.Group, object: LayoutObject, room: VenueLayout["room"]) {
  if (object.type === "ceiling") { root.userData.cutAbove = root.position.y; return; }
  if (object.type !== "wall" && object.type !== "door" && object.type !== "window") return;
  if (Math.abs(object.position.x) < room.width / 2 - 1 && Math.abs(object.position.y) < room.depth / 2 - 1) return;
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(root.quaternion);
  const outward = normal.dot(root.position);
  if (Math.abs(outward) > .5) root.userData.cutaway = normal.multiplyScalar(Math.sign(outward));
}

/** Hide marked surfaces while the camera is outside them. Layers also remove them from clicks and aiming. */
function cutAway(content: THREE.Group, camera: THREE.Camera) {
  for (const root of content.children) {
    const normal = root.userData.cutaway as THREE.Vector3 | undefined; const above = root.userData.cutAbove as number | undefined;
    if (!normal && above === undefined) continue;
    const hidden = above !== undefined ? camera.position.y > above : normal!.dot(camera.position) > normal!.dot(root.position);
    if (root.userData.cut === hidden) continue;
    root.userData.cut = hidden; root.traverse((child) => child.layers.set(hidden ? 1 : 0));
  }
}

function addImportedModel(root: THREE.Group, object: LayoutObject, models: Models) {
  const ref = object.model!;
  const built = models.get(modelKey(ref))?.built;
  if (!built) {
    // Placeholder while loading, and when the asset is missing.
    root.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(object.size.x, object.size.z, object.size.y)), new THREE.LineBasicMaterial({ color: models.get(modelKey(ref))?.error ? 0xff5d6c : 0x6bd8ff })));
    return;
  }
  const instance = built.group.clone(true);
  instance.scale.set(object.size.x / built.size.x, object.size.z / built.size.z, object.size.y / built.size.y);
  const surroundings = ref.usage === "complete-venue" || ref.usage === "environment";
  const pickable = object.aimable !== false;
  instance.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.receiveShadow = true; mesh.userData.aimSurface = pickable;
    // Scans can hold millions of triangles; skip ray tests entirely unless the user made them aimable.
    if (surroundings && !pickable) mesh.raycast = () => undefined;
  });
  root.add(instance);
}

function addOpening(root: THREE.Group, object: LayoutObject) {
  const glass = object.type === "window";
  const panel = box(object.size.x, object.size.z, object.size.y, new THREE.MeshStandardMaterial({ color: glass ? 0x4f9fd0 : 0x6a4630, roughness: glass ? .2 : .7, transparent: glass, opacity: glass ? .55 : 1 }));
  root.add(panel);
  root.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(object.size.x, object.size.z, object.size.y + .005)), new THREE.LineBasicMaterial({ color: 0xcfd8e3 })));
}

/** A flat area (zone) or ceiling, following its outline when it has one. */
function addSlab(root: THREE.Group, object: LayoutObject) {
  const zone = object.type === "zone";
  const mat = new THREE.MeshStandardMaterial({ color: zone ? (/audience/i.test(object.name) ? 0x8a63c9 : 0x2fa89c) : 0x252d38, transparent: true, opacity: zone ? .32 : .22, depthWrite: false, side: THREE.DoubleSide });
  if (object.outline && object.outline.length >= 3) addOutlinePrism(root, object, mat);
  else root.add(box(object.size.x, object.size.z, object.size.y, mat));
}

function addOutlinePrism(root: THREE.Group, object: LayoutObject, mat: THREE.Material) {
  // Shape lies in (x, stage y); rotating -90 degrees about X maps stage y onto world -Z.
  const shape = new THREE.Shape(object.outline!.map((p) => new THREE.Vector2(p.x, p.y)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: Math.max(.01, object.size.z), bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2); geometry.translate(0, -object.size.z / 2, 0);
  root.add(new THREE.Mesh(geometry, mat));
}

function addPhotoSurface(root: THREE.Group, object: LayoutObject, url: string) {
  const m = object.material!; const { x: width, y: depth, z: height } = object.size;
  const face = m.face ?? "front"; const scale = m.scale ?? 1; const ox = m.position?.x ?? 0; const oy = m.position?.y ?? 0;
  const tint = new THREE.Color(m.tint ?? "#ffffff").multiplyScalar(m.brightness ?? 1);
  // Starts invisible: if the selection is degenerate the neutral surface underneath simply stays.
  const overlayMaterial = new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: 0, side: THREE.DoubleSide });
  void photoTexture(url, m).then((texture) => { if (!texture) return; overlayMaterial.map = texture; overlayMaterial.opacity = m.opacity ?? 1; overlayMaterial.needsUpdate = true; });
  const side = face === "left" || face === "right";
  const plane = new THREE.Mesh(new THREE.PlaneGeometry((side ? depth : width) * scale, (face === "top" ? depth : height) * scale), overlayMaterial);
  // Platforms carry a raised edge slab (up to .038 above the top face); a top photo must sit above it.
  const lift = face === "top" && object.type === "platform" ? .045 : .012;
  if (face === "front") plane.position.set(ox * width, oy * height, depth / 2 + lift);
  else if (face === "back") { plane.position.set(-ox * width, oy * height, -depth / 2 - lift); plane.rotation.y = Math.PI; }
  else if (face === "top") { plane.position.set(ox * width, height / 2 + lift, -oy * depth); plane.rotation.x = -Math.PI / 2; }
  else { const k = face === "left" ? -1 : 1; plane.position.set(k * (width / 2 + lift), oy * height, -k * ox * depth); plane.rotation.y = k * Math.PI / 2; }
  root.add(plane);
}

function applyObjectRotation(root: THREE.Object3D, rotation: StagePoint) {
  // Stage axes are X (width), Y (depth) and Z (height); world depth is negative Z.
  root.rotation.set(THREE.MathUtils.degToRad(rotation.x), THREE.MathUtils.degToRad(rotation.z), THREE.MathUtils.degToRad(-rotation.y), "XYZ");
}

function addPrimitiveObject(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const colours: Record<string, number> = { platform: 0x303b49, wall: 0x29313c, scenery: 0x394450 };
  root.add(box(object.size.x, object.size.z, object.size.y, material(colours[object.type] ?? 0x303b47, .78, .1)));
  if (object.type === "platform") { const edge = box(object.size.x * .96, .035, object.size.y * .96, material(0x697887, .45, .35)); edge.position.y = object.size.z / 2 + .02; root.add(edge); }
}

function addTruss(root: THREE.Group, object: VenueLayout["objects"][number], vertical: boolean) {
  const length = vertical ? object.size.z : object.size.x; const width = Math.max(.22, vertical ? Math.max(object.size.x, object.size.y) : Math.max(object.size.y, object.size.z));
  const r = Math.max(.022, width * .075); const silver = material(0x9da9b3, .28, .82); const axis = vertical ? "y" : "x";
  const railAt = (a: number, b: number) => { const rail = new THREE.Mesh(new THREE.CylinderGeometry(r, r, length, 8), silver); if (axis === "x") rail.rotation.z = Math.PI / 2; rail.position.set(vertical ? a : 0, vertical ? 0 : a, b); root.add(rail); };
  for (const a of [-width / 2, width / 2]) for (const b of [-width / 2, width / 2]) railAt(a, b);
  const bays = Math.max(2, Math.round(length / .75));
  for (let i = 0; i < bays; i++) {
    const p0 = -length / 2 + i * length / bays; const p1 = -length / 2 + (i + 1) * length / bays;
    if (vertical) { root.add(cylinderBetween(new THREE.Vector3(-width / 2, p0, width / 2), new THREE.Vector3(width / 2, p1, width / 2), r * .65, silver)); root.add(cylinderBetween(new THREE.Vector3(width / 2, p0, -width / 2), new THREE.Vector3(-width / 2, p1, -width / 2), r * .65, silver)); }
    else { root.add(cylinderBetween(new THREE.Vector3(p0, -width / 2, width / 2), new THREE.Vector3(p1, width / 2, width / 2), r * .65, silver)); root.add(cylinderBetween(new THREE.Vector3(p0, width / 2, -width / 2), new THREE.Vector3(p1, -width / 2, -width / 2), r * .65, silver)); }
  }
}

function addPerformer(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const s = object.size.z / 1.8; const skin = material(0xc89472, .82); const clothes = material(object.type === "singer" ? 0x6e2638 : object.type === "performer" ? 0x354d67 : 0x252c35, .78);
  const head = new THREE.Mesh(new THREE.SphereGeometry(.145 * s, 18, 12), skin); head.position.y = .92 * s; root.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(.15 * s, 16, 8, 0, Math.PI * 2, 0, Math.PI * .48), material(0x241912, .9)); hair.position.y = .955 * s; root.add(hair);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(.17 * s, .48 * s, 6, 12), clothes); torso.position.y = .38 * s; root.add(torso);
  for (const x of [-.13, .13]) root.add(cylinderBetween(new THREE.Vector3(x * s, .05 * s, 0), new THREE.Vector3(x * 1.35 * s, -.68 * s, 0), .055 * s, material(0x1b2028, .82)));
  for (const x of [-1, 1]) root.add(cylinderBetween(new THREE.Vector3(x * .15 * s, .58 * s, 0), new THREE.Vector3(x * .34 * s, .08 * s, .02 * s), .045 * s, skin));
  if (object.type === "singer") { const mic = cylinderBetween(new THREE.Vector3(.3 * s, .12 * s, .03), new THREE.Vector3(.34 * s, .7 * s, .03), .012 * s, material(0xadb8c0, .25, .8)); root.add(mic); }
  if (object.type === "guitarist" || object.type === "bassist") {
    const guitar = new THREE.Mesh(new THREE.SphereGeometry(.23 * s, 16, 10), material(object.type === "bassist" ? 0x315f78 : 0xa94f2d, .45, .25)); guitar.scale.set(.75, 1, .22); guitar.position.set(.23 * s, .22 * s, .16 * s); guitar.rotation.z = -.35; root.add(guitar);
    const neck = box(.07 * s, .68 * s, .045 * s, material(0x81512f, .55)); neck.position.set(.02 * s, .65 * s, .16 * s); neck.rotation.z = .42; root.add(neck);
  }
}

function addSpeaker(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const cabinet = box(object.size.x, object.size.z, object.size.y, material(0x080a0d, .9)); root.add(cabinet);
  const frontZ = object.size.y / 2 + .006; for (const [y, radius] of [[-.22, .24], [.27, .14]] as const) { const cone = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * .72, .035, 24), material(0x1b2026, .85)); cone.rotation.x = Math.PI / 2; cone.position.set(0, y * object.size.z, frontZ); root.add(cone); }
  const grille = new THREE.Mesh(new THREE.PlaneGeometry(object.size.x * .92, object.size.z * .92), new THREE.MeshStandardMaterial({ color: 0x252a30, roughness: .8, transparent: true, opacity: .42 })); grille.position.z = frontZ + .023; root.add(grille);
}

/** One shared texture over the Program feed: every screen set to "program" samples the same picture. */
let programTex: THREE.CanvasTexture | null = null; let programTexV = -1;
function programTexture(): THREE.CanvasTexture | null {
  if (!programFeed.canvas || !programFeed.w) return null;
  if (!programTex) { programTex = new THREE.CanvasTexture(programFeed.canvas); programTex.colorSpace = THREE.SRGBColorSpace; programTex.minFilter = THREE.LinearFilter; programTex.generateMipmaps = false; }
  return programTex;
}
function addProgramPicture(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const cfg = object.screen; if (!cfg || cfg.source !== "program") return;
  const tex = programTexture(); const lay = screenLayout(object.size.x, object.size.z, programFeed.aspect(), { ...DEFAULT_SCREEN, ...cfg });
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(cfg.brightness, cfg.brightness, cfg.brightness), toneMapped: false, side: THREE.FrontSide });
  if (tex) mat.map = tex; else mat.color.set(0x10151c);
  // The crop / fit window is applied in the plane's own UVs so every screen can share ONE texture.
  const geo = new THREE.PlaneGeometry(lay.planeW, lay.planeH); const uv = geo.attributes.uv as THREE.BufferAttribute; const { u0, v0, du, dv } = lay.uv;
  uv.setXY(0, u0, v0 + dv); uv.setXY(1, u0 + du, v0 + dv); uv.setXY(2, u0, v0); uv.setXY(3, u0 + du, v0); uv.needsUpdate = true;
  const plane = new THREE.Mesh(geo, mat); plane.position.z = Math.max(.06, object.size.y) / 2 + .004; plane.userData.programScreen = true; plane.raycast = () => undefined; root.add(plane);
}
function addScreen(root: THREE.Group, object: VenueLayout["objects"][number]) {
  if (object.screen?.source === "program") { const dark = box(object.size.x, object.size.z, Math.max(.06, object.size.y), new THREE.MeshStandardMaterial({ color: 0x05070a, roughness: .5 })); root.add(dark); addProgramPicture(root, object); return; }
  const panel = box(object.size.x, object.size.z, Math.max(.06, object.size.y), new THREE.MeshStandardMaterial({ color: 0x164e78, emissive: 0x0b639a, emissiveIntensity: .9, roughness: .28 })); root.add(panel);
  const frame = material(0x171d24, .35, .7); const t = Math.min(.1, object.size.z * .05); for (const x of [-object.size.x / 2, object.size.x / 2]) { const rail = box(t, object.size.z + t, object.size.y + .04, frame); rail.position.x = x; root.add(rail); } for (const y of [-object.size.z / 2, object.size.z / 2]) { const rail = box(object.size.x + t, t, object.size.y + .04, frame); rail.position.y = y; root.add(rail); }
}

function addBooth(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const dark = material(0x121922, .7, .18); const front = box(object.size.x, object.size.z * .82, object.size.y, dark); front.position.y = -.08 * object.size.z; root.add(front);
  const top = box(object.size.x * 1.04, .08, object.size.y * 1.08, material(0x313d4a, .42, .45)); top.position.y = object.size.z * .44; root.add(top);
  for (const x of [-.27, .27]) { const deck = new THREE.Mesh(new THREE.CylinderGeometry(.2, .2, .035, 24), material(0x0b0f14, .42, .5)); deck.position.set(x * object.size.x, object.size.z * .5, 0); root.add(deck); }
  const mixer = box(object.size.x * .22, .035, object.size.y * .48, material(0x202a34, .48, .4)); mixer.position.set(0, object.size.z * .51, 0); root.add(mixer);
}

function addKeyboard(root: THREE.Group, object: VenueLayout["objects"][number], piano: boolean) {
  const y = piano ? object.size.z * .18 : object.size.z * .23; const body = box(object.size.x, piano ? object.size.z * .62 : .13, object.size.y, material(0x11161d, .45, .35)); body.position.y = piano ? .1 : y; root.add(body);
  const keyCount = piano ? 18 : 14; const keyWidth = object.size.x * .86 / keyCount; for (let i = 0; i < keyCount; i++) { const key = box(keyWidth * .9, .025, object.size.y * .38, material(0xe5e0d5, .55)); key.position.set(-object.size.x * .43 + keyWidth * (i + .5), piano ? object.size.z * .24 : y + .08, object.size.y * .25); root.add(key); }
  if (piano) { for (const x of [-.38, .38]) { const leg = box(.07, object.size.z * .5, .07, material(0x151a20, .6)); leg.position.set(x * object.size.x, -object.size.z * .31, object.size.y * .25); root.add(leg); } }
  else { const stand = material(0x3d4650, .35, .65); root.add(cylinderBetween(new THREE.Vector3(-object.size.x * .35, -.52, 0), new THREE.Vector3(object.size.x * .35, .18, 0), .025, stand)); root.add(cylinderBetween(new THREE.Vector3(object.size.x * .35, -.52, 0), new THREE.Vector3(-object.size.x * .35, .18, 0), .025, stand)); }
}

function addDrumKit(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const shell = material(0x792f32, .4, .35); const metal = material(0xb7a55c, .28, .75);
  const bass = new THREE.Mesh(new THREE.CylinderGeometry(object.size.x * .19, object.size.x * .19, object.size.y * .3, 24), shell); bass.rotation.x = Math.PI / 2; bass.position.set(0, -object.size.z * .2, object.size.y * .12); root.add(bass);
  for (const x of [-.22, .22]) { const tom = new THREE.Mesh(new THREE.CylinderGeometry(object.size.x * .1, object.size.x * .11, .28, 18), shell); tom.position.set(x * object.size.x, object.size.z * .12, 0); root.add(tom); }
  for (const x of [-.38, .38]) { const pole = cylinderBetween(new THREE.Vector3(x * object.size.x, -object.size.z * .45, 0), new THREE.Vector3(x * object.size.x, object.size.z * .36, 0), .018, metal); root.add(pole); const cymbal = new THREE.Mesh(new THREE.CylinderGeometry(object.size.x * .16, object.size.x * .12, .018, 28), metal); cymbal.position.set(x * object.size.x, object.size.z * .36, 0); root.add(cymbal); }
}

function addChair(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const wood = material(0x5b3925, .68); const seat = box(object.size.x, .1, object.size.y, wood); seat.position.y = -.05; root.add(seat); const back = box(object.size.x, object.size.z * .48, .08, wood); back.position.set(0, object.size.z * .25, -object.size.y * .43); root.add(back);
  for (const x of [-1, 1]) for (const z of [-1, 1]) { const leg = box(.055, object.size.z * .48, .055, wood); leg.position.set(x * object.size.x * .4, -object.size.z * .27, z * object.size.y * .38); root.add(leg); }
}

function addTable(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const top = box(object.size.x, object.size.z * .12, object.size.y, material(0x674832, .7)); top.position.y = object.size.z * .4; root.add(top); const legs = material(0x2d3339, .4, .62); for (const x of [-1, 1]) for (const z of [-1, 1]) { const leg = box(.06, object.size.z * .82, .06, legs); leg.position.set(x * object.size.x * .42, -.06 * object.size.z, z * object.size.y * .38); root.add(leg); }
}

function addLectern(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const body = material(0x4b3425, .62); const stem = box(object.size.x * .55, object.size.z * .75, object.size.y * .55, body); stem.position.y = -.08 * object.size.z; root.add(stem); const top = box(object.size.x, .09, object.size.y, body); top.position.y = object.size.z * .38; top.rotation.x = -.16; root.add(top); const base = box(object.size.x * .8, .07, object.size.y * .75, material(0x252c33, .5, .4)); base.position.y = -object.size.z * .48; root.add(base);
}

function addLightingStand(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const metal = material(0x596673, .3, .72); const pole = cylinderBetween(new THREE.Vector3(0, -object.size.z / 2, 0), new THREE.Vector3(0, object.size.z / 2, 0), .035, metal); root.add(pole);
  const bar = cylinderBetween(new THREE.Vector3(-object.size.x / 2, object.size.z / 2, 0), new THREE.Vector3(object.size.x / 2, object.size.z / 2, 0), .035, metal); root.add(bar);
  for (const angle of [0, Math.PI * 2 / 3, Math.PI * 4 / 3]) root.add(cylinderBetween(new THREE.Vector3(0, -object.size.z * .28, 0), new THREE.Vector3(Math.cos(angle) * object.size.y * .48, -object.size.z / 2, Math.sin(angle) * object.size.y * .48), .025, metal));
}

function addTargetMarker(root: THREE.Group, object: VenueLayout["objects"][number]) {
  const red = new THREE.MeshBasicMaterial({ color: 0xff4c5e, depthTest: false }); const ring = new THREE.Mesh(new THREE.RingGeometry(object.size.x * .3, object.size.x * .48, 32), red); ring.rotation.x = -Math.PI / 2; root.add(ring);
  for (const angle of [0, Math.PI / 2]) { const line = box(object.size.x, .012, .025, red); line.rotation.y = angle; root.add(line); }
}

function box(width: number, height: number, depth: number, mat: THREE.Material) {
  return new THREE.Mesh(new THREE.BoxGeometry(Math.max(.01, width), Math.max(.01, height), Math.max(.01, depth)), mat);
}

function cylinderBetween(a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material) {
  const delta = b.clone().sub(a); const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, delta.length(), 6), mat); mesh.position.copy(a).add(b).multiplyScalar(.5); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()); return mesh;
}

function addFixture(group: THREE.Group, fixture: StageRenderFixture, selected: boolean, layout: VenueLayout, quality: "low" | "medium" | "high", index: number) {
  const root = new THREE.Group(); root.userData.fixtureId = fixture.id; root.position.copy(world(fixture.position));
  const bodyMat = material(selected ? 0x39dca0 : 0x151b22, .38, .72);
  const body = fixture.kind === "bar" ? new THREE.Mesh(new THREE.BoxGeometry(1.05, .22, .2), bodyMat) : new THREE.Mesh(new THREE.CylinderGeometry(.24, .3, .42, 12), bodyMat);
  body.rotation.x = Math.PI / 2; body.castShadow = true; root.add(body);
  const lensMat = new THREE.MeshStandardMaterial({ color: fixture.colour, emissive: fixture.colour, emissiveIntensity: .5 + fixture.brightness * 5, roughness: .2 });
  const lens = new THREE.Mesh(new THREE.CircleGeometry(.19, 20), lensMat); lens.position.z = .23; root.add(lens);
  // A transparent pick volume keeps physically small fixtures easy to select in large venue templates.
  const pickVolume = new THREE.Mesh(new THREE.SphereGeometry(.62, 8, 6), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  pickVolume.userData.pickVolume = true; root.add(pickVolume);
  group.add(root);
  const target = world(fixture.target);
  const moving = fixture.kind === "moving-head" || fixture.kind === "multibeam";
  if (moving) {
    const direction = target.clone().sub(root.position); const spherical = new THREE.Spherical().setFromVector3(direction);
    spherical.theta += THREE.MathUtils.degToRad((fixture.pan - .5) * fixture.approximatePanRange);
    spherical.phi = THREE.MathUtils.clamp(spherical.phi + THREE.MathUtils.degToRad((fixture.tilt - .5) * fixture.approximateTiltRange), .03, Math.PI - .03);
    target.copy(root.position).add(new THREE.Vector3().setFromSpherical(spherical));
  }
  root.lookAt(target);
  if (selected) {
    const marker = new THREE.Mesh(new THREE.RingGeometry(.22, .34, 24), new THREE.MeshBasicMaterial({ color: 0x39dca0, side: THREE.DoubleSide, depthTest: false }));
    marker.position.copy(target).add(new THREE.Vector3(0, .018, 0)); marker.rotation.x = -Math.PI / 2; marker.renderOrder = 20; group.add(marker);
    const aimLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([root.position, target]), new THREE.LineDashedMaterial({ color: 0x39dca0, dashSize: .24, gapSize: .16, transparent: true, opacity: .75, depthTest: false }));
    aimLine.computeLineDistances(); aimLine.renderOrder = 19; group.add(aimLine);
  }
  const count = fixture.kind === "multibeam" ? Math.max(2, fixture.beamCount) : 1;
  for (let beam = 0; beam < count; beam++) {
    const beamTarget = target.clone();
    if (count > 1) { const fan = (beam / (count - 1) - .5); beamTarget.x += fan * layout.stage.width * .8; beamTarget.z += Math.sin(beam * 2.4) * layout.stage.depth * .25; }
    addBeam(group, root.position, beamTarget, fixture, layout, quality, index, beam);
  }
}

function addBeam(group: THREE.Group, origin: THREE.Vector3, target: THREE.Vector3, fixture: StageRenderFixture, layout: VenueLayout, quality: "low" | "medium" | "high", fixtureIndex: number, beamIndex: number) {
  // A dim fixture keeps its (zero-intensity) spot light so the light count — and the shader — never changes mid-show.
  const dark = fixture.brightness <= .015;
  const delta = target.clone().sub(origin); const distance = Math.max(.2, delta.length());
  const angle = THREE.MathUtils.degToRad(Math.max(3, fixture.beamAngle * (.45 + fixture.zoom)));
  if (fixture.kind === "laser") {
    // LS5: a laser is drawn from its command — scan envelope, projected shape and beam lines — not as a cone.
    if (fixture.laser) { addLaser(group, origin, target, fixture, fixture.laser, layout, quality); return; }
    if (!dark) { const geometry = new THREE.BufferGeometry().setFromPoints([origin, target]); group.add(new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: fixture.colour, transparent: true, opacity: .35 + fixture.brightness * .65 }))); }
    return;
  }
  const radius = Math.tan(angle / 2) * distance;
  if (!dark) {
  const cone = new THREE.Mesh(new THREE.ConeGeometry(radius, distance, quality === "low" ? 12 : 24, 1, true), new THREE.MeshBasicMaterial({ color: fixture.colour, transparent: true, opacity: Math.min(.46, (.12 + layout.haze * .3) * fixture.brightness * (layout.beamVisibility ?? 1)), blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  cone.position.copy(origin).add(target).multiplyScalar(.5); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), origin.clone().sub(target).normalize()); group.add(cone);
  if (fixture.gobo > 0.01 && fixture.kind !== "bar") {
    // Approximate gobo: a ring of spots where the beam lands (more spots as the gobo number rises).
    const spots = 3 + Math.round(fixture.gobo * 8); const footprint = Math.max(.12, radius * .8);
    const dotMat = new THREE.MeshBasicMaterial({ color: fixture.colour, transparent: true, opacity: Math.min(.9, .3 + fixture.brightness), depthWrite: false, side: THREE.DoubleSide });
    for (let i = 0; i < spots; i++) {
      const a = (i / spots) * Math.PI * 2; const dot = new THREE.Mesh(new THREE.CircleGeometry(Math.max(.04, footprint * .16), 10), dotMat);
      dot.position.set(target.x + Math.cos(a) * footprint, target.y + .02, target.z + Math.sin(a) * footprint); dot.rotation.x = -Math.PI / 2; group.add(dot);
    }
  }
  }
  if (beamIndex === 0 && quality !== "low" && fixtureIndex < (quality === "high" ? 16 : 8)) {
    const light = new THREE.SpotLight(fixture.colour, fixture.brightness * 55, distance * 1.2, angle / 2, .55, 1.4); light.position.copy(origin); const aim = new THREE.Object3D(); aim.position.copy(target); group.add(aim); light.target = aim; group.add(light);
  }
}

/** LS5 laser drawing: dashed scan envelope on the target surface, the projected shape (when its geometry is known), and beam lines. */
function addLaser(group: THREE.Group, origin: THREE.Vector3, aim: THREE.Vector3, fixture: StageRenderFixture, laser: LaserRenderState, layout: VenueLayout, quality: "low" | "medium" | "high") {
  const dir = aim.clone().sub(origin); const dist = Math.max(.5, dir.length()); dir.normalize();
  const worldUp = Math.abs(dir.y) > .95 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(dir, worldUp).normalize(); const up = new THREE.Vector3().crossVectors(right, dir).normalize();
  const half = Math.tan(THREE.MathUtils.degToRad(laser.scanDeg)) * dist;
  // Where the beam is steered: pan / tilt move the centre inside the envelope.
  const cu = (fixture.pan - .5) * 2 * half * .5, cv = (fixture.tilt - .5) * 2 * half * .5;
  const at = (u: number, v: number) => origin.clone().addScaledVector(dir, dist).addScaledVector(right, cu + u).addScaledVector(up, cv + v);
  const envelope = [at(-half, -half), at(half, -half), at(half, half), at(-half, half)];
  group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(envelope), new THREE.LineBasicMaterial({ color: 0x5b6b7a, transparent: true, opacity: laser.emitting ? .35 : .15, depthWrite: false })));
  if (!laser.emitting) return;
  const colour = fixture.colour; const haze = layout.haze ?? 0.3;
  const beamMat = new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: Math.min(.55, .12 + haze * .35) * (layout.beamVisibility ?? 1), blending: THREE.AdditiveBlending, depthWrite: false });
  const pts: THREE.Vector3[] = [];
  const rot = THREE.MathUtils.degToRad(laser.rotationDeg); const cs = Math.cos(rot), sn = Math.sin(rot);
  const sz = Math.max(.1, laser.size) * half * .55;
  if (laser.shapeKnown && laser.paths.length) {
    const lineMat = new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: .95, depthWrite: false });
    for (const path of laser.paths) {
      const v = path.pts.map(([x, y]) => at((x * cs - y * sn) * sz, (x * sn + y * cs) * sz));
      if (v.length < 2) continue;
      group.add(path.closed ? new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(v), lineMat) : new THREE.Line(new THREE.BufferGeometry().setFromPoints(v), lineMat));
      pts.push(...v);
    }
  } else {
    // Geometry unknown: a spot at the aim point and a small cross (honest: this is where it points, not what it draws).
    const c = at(0, 0); const k = sz * .25;
    group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([at(-k, 0), at(k, 0), at(0, -k), at(0, k)]), new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: .9, depthWrite: false })));
    pts.push(c);
  }
  // Beam volume: lines from the laser head to sampled points of the shape.
  const maxBeams = quality === "low" ? 4 : quality === "medium" ? 10 : 24;
  const step = Math.max(1, Math.ceil(pts.length / maxBeams)); const seg: THREE.Vector3[] = [];
  for (let i = 0; i < pts.length; i += step) seg.push(origin, pts[i]);
  if (seg.length) group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg), beamMat));
}

function disposeObject(object: THREE.Object3D) {
  // Cached model resources are owned by the model cache, and sprite geometry is global to three.js.
  object.traverse((child) => { const mesh = child as THREE.Mesh; if (!(child as THREE.Sprite).isSprite && !mesh.geometry?.userData.shared) mesh.geometry?.dispose(); const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []; mats.forEach((m) => { if (!m.userData.shared) m.dispose(); }); });
}
