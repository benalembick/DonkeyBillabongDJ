import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import type { StageCameraState, StagePoint, StageRenderFixture, StageView, VenueLayout } from "../../lighting/stage/types";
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
}

const world = (p: StagePoint) => new THREE.Vector3(p.x, p.z, -p.y);
const stagePoint = (p: THREE.Vector3): StagePoint => ({ x: p.x, y: -p.z, z: p.y });
const stageRotation = (rotation: THREE.Euler): StagePoint => ({ x: THREE.MathUtils.radToDeg(rotation.x), y: -THREE.MathUtils.radToDeg(rotation.z), z: THREE.MathUtils.radToDeg(rotation.y) });
const material = (colour: THREE.ColorRepresentation, roughness = .72, metalness = .08) => new THREE.MeshStandardMaterial({ color: colour, roughness, metalness });

export function StageViewport3D(props: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<Runtime | null>(null);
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
    });
    const content = new THREE.Group();
    scene.add(content);
    const resize = new ResizeObserver(() => {
      const width = Math.max(1, host.clientWidth); const height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix();
    });
    resize.observe(host);
    const runtime: Runtime = { scene, camera, renderer, controls, transform, transformHelper, content, selectableObjects: [], aimSurfaces: [], selectionHelpers: [], resize };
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
    const pointerDown = (event: PointerEvent) => { if (event.button !== 0 || transform.dragging) return; pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId }; if (propsRef.current.aimingFixtureId) { renderer.domElement.setPointerCapture(event.pointerId); aimAtPointer(event, false); } };
    const pointerMove = (event: PointerEvent) => { if (pointerStart?.id === event.pointerId && propsRef.current.aimingFixtureId) aimAtPointer(event, false); };
    const pointerUp = (event: PointerEvent) => {
      const start = pointerStart; pointerStart = null; if (!start || start.id !== event.pointerId || transform.dragging) return;
      if (propsRef.current.aimingFixtureId) { if (aimTarget) propsRef.current.onAimCommit?.(propsRef.current.aimingFixtureId, aimTarget); aimTarget = null; return; }
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
      setRay(event); const hit = raycaster.intersectObjects(runtime.selectableObjects, true)[0]?.object; const selectable = findSelectableParent(hit);
      if (selectable?.userData.fixtureId) { propsRef.current.onSelect(selectable.userData.fixtureId); propsRef.current.onSelectObject?.(null); }
      else if (selectable?.userData.stageObjectId) { propsRef.current.onSelectObject?.(selectable.userData.stageObjectId); propsRef.current.onSelect(null); }
      // Empty clicks deliberately retain selection; camera navigation must never lose the inspector context.
    };
    controls.addEventListener("end", () => propsRef.current.onCameraChange?.({ position: stagePoint(camera.position), target: stagePoint(controls.target) }));
    renderer.domElement.addEventListener("pointerdown", pointerDown); renderer.domElement.addEventListener("pointermove", pointerMove); renderer.domElement.addEventListener("pointerup", pointerUp);
    renderer.setAnimationLoop(() => { controls.update(); runtime.selectionHelpers.forEach((helper) => helper.update()); renderer.render(scene, camera); });
    return () => {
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
    runtime.content = buildScene(props.layout, props.fixtures, props.selected, props.selectedObject ?? null, props.quality, props.view);
    runtime.scene.add(runtime.content);
    runtime.selectableObjects = []; runtime.aimSurfaces = []; runtime.selectionHelpers = [];
    runtime.content.traverse((x) => { if (x.userData.fixtureId || x.userData.stageObjectId) runtime.selectableObjects.push(x); if (x.userData.aimSurface) runtime.aimSurfaces.push(x); if (x instanceof THREE.BoxHelper) runtime.selectionHelpers.push(x); });
    const selectedObject = runtime.selectableObjects.find((x) => x.userData.fixtureId === props.selected || x.userData.stageObjectId === props.selectedObject);
    if (selectedObject && props.editable) {
      const tool = selectedObject.userData.fixtureId ? "translate" : props.transformTool;
      runtime.transform.setMode(tool); runtime.transform.setSpace(tool === "translate" ? "world" : "local");
      runtime.transform.setTranslationSnap(Math.max(.05, props.layout.grid)); runtime.transform.setRotationSnap(THREE.MathUtils.degToRad(5)); runtime.transform.setScaleSnap(.05); runtime.transform.attach(selectedObject);
    }
  }, [props.layout, props.fixtures, props.quality, props.selected, props.selectedObject, props.editable, props.transformTool]);

  useEffect(() => { const runtime = runtimeRef.current; if (!runtime) return; frameCamera(runtime, props.layout, props.view, props.initialCamera); }, [props.layout.id, props.view]);

  return <div ref={hostRef} className={`l7-stage-viewport${props.popup ? " is-popup" : ""}`}>
    {props.editable && (props.selected || props.selectedObject) && <div className="l7-transform-tools" aria-label="Selected item transform tool"><button className={props.transformTool === "translate" ? "active" : ""} onClick={() => props.onTransformTool?.("translate")} title="Move with the X, Y and Z arrows">Position</button><button disabled={!props.selectedObject} className={props.transformTool === "rotate" ? "active" : ""} onClick={() => props.onTransformTool?.("rotate")} title="Rotate around the X, Y and Z rings">Rotate</button><button disabled={!props.selectedObject} className={props.transformTool === "scale" ? "active" : ""} onClick={() => props.onTransformTool?.("scale")} title="Resize along the X, Y and Z handles">Size</button><button onClick={props.onDropSelected} title="Lower the selected item until it rests on the venue floor">Drop to floor</button></div>}
    <div className="l7-stage-hud"><span>{props.view === "perspective" ? "LEFT DRAG orbit" : "LEFT/RIGHT DRAG pan"}</span><span>RIGHT DRAG pan</span><span>WHEEL zoom</span>{props.aimingFixtureId ? <span className="accent">CLICK OR DRAG a surface to aim</span> : props.editable && <span className="accent">GIZMO drag to place</span>}</div>
    <small className="l6-watermark">VIRTUAL PREVIS · NO PHYSICAL POSITION FEEDBACK</small>
  </div>;
}

function findSelectableParent(object?: THREE.Object3D): THREE.Object3D | undefined {
  let current = object;
  while (current && !current.userData.fixtureId && !current.userData.stageObjectId) current = current.parent ?? undefined;
  return current;
}

function frameCamera(runtime: Runtime, layout: VenueLayout, view: StageView, saved?: StageCameraState) {
  if (saved) { runtime.camera.position.copy(world(saved.position)); runtime.controls.target.copy(world(saved.target)); }
  const span = Math.max(layout.room.width, layout.room.depth);
  const target = new THREE.Vector3(0, Math.min(2, layout.room.height * .25), -layout.room.depth * .08);
  const positions: Record<StageView, THREE.Vector3> = {
    perspective: new THREE.Vector3(span * .52, layout.room.height * .55, span * .72),
    top: new THREE.Vector3(0, span * 1.08, 0.001),
    front: new THREE.Vector3(0, layout.room.height * .35, span * .9),
    left: new THREE.Vector3(-span * .9, layout.room.height * .35, 0),
    right: new THREE.Vector3(span * .9, layout.room.height * .35, 0),
    side: new THREE.Vector3(span * .9, layout.room.height * .35, 0),
  };
  if (!saved) { runtime.camera.position.copy(positions[view]); runtime.controls.target.copy(target); }
  runtime.controls.enableRotate = view === "perspective";
  runtime.controls.mouseButtons.LEFT = view === "perspective" ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
  runtime.controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
  runtime.camera.lookAt(runtime.controls.target); runtime.controls.update();
}

function buildScene(layout: VenueLayout, fixtures: StageRenderFixture[], selected: string | null, selectedObject: string | null, quality: "low" | "medium" | "high", view: StageView) {
  const group = new THREE.Group();
  group.add(new THREE.HemisphereLight(0x9fb9d8, 0x090b10, (layout.houseLights === false ? .2 : .62) + layout.ambient));
  const key = new THREE.DirectionalLight(0xc8dcf3, 2.1); key.position.set(-6, 10, 8); group.add(key);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(layout.room.width, layout.room.depth), material(0x202733, .88));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.userData.aimSurface = true; group.add(floor);
  const grid = new THREE.GridHelper(Math.max(layout.room.width, layout.room.depth), Math.round(Math.max(layout.room.width, layout.room.depth) / Math.max(.25, layout.grid)), 0x38536d, 0x202e3c);
  grid.position.y = .008; if (layout.gridVisible !== false) group.add(grid);
  const wallMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(layout.background).lerp(new THREE.Color(0x263343), .28), roughness: .92, side: THREE.DoubleSide });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(layout.room.width, layout.room.height), wallMat); back.position.set(0, layout.room.height / 2, -layout.room.depth / 2); back.userData.aimSurface = true; group.add(back);
  for (const side of [-1, 1]) { if ((side < 0 && view === "left") || (side > 0 && (view === "right" || view === "side"))) continue; const wall = new THREE.Mesh(new THREE.PlaneGeometry(layout.room.depth, layout.room.height), wallMat.clone()); wall.rotation.y = Math.PI / 2; wall.position.set(side * layout.room.width / 2, layout.room.height / 2, 0); wall.userData.aimSurface = true; group.add(wall); }
  const stage = new THREE.Mesh(new THREE.BoxGeometry(layout.stage.width, layout.stage.height, layout.stage.depth), material(0x252d38, .78, .15));
  stage.position.copy(world({ x: 0, y: layout.room.depth * .27, z: layout.stage.height / 2 })); stage.receiveShadow = true; stage.userData.aimSurface = true; group.add(stage);
  layout.objects.filter((object) => object.visible !== false).forEach((object) => addStageObject(group, object, object.id === selectedObject));
  fixtures.forEach((fixture, index) => addFixture(group, fixture, fixture.id === selected, layout, quality, index));
  return group;
}

function addStageObject(group: THREE.Group, object: VenueLayout["objects"][number], selected = false) {
  const root = new THREE.Group(); root.userData.stageObjectId = object.id; root.userData.stageObjectSize = { ...object.size }; root.position.copy(world(object.position)); applyObjectRotation(root, object.rotation);
  const human = ["performer", "singer", "guitarist", "bassist"].includes(object.type);
  if (human) addPerformer(root, object); else if (object.type === "truss" || object.type === "vertical-truss") addTruss(root, object, object.type === "vertical-truss");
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
  else addPrimitiveObject(root, object);
  root.traverse((child) => { const mesh = child as THREE.Mesh; if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true; mesh.userData.aimSurface = object.aimable !== false; } });
  group.add(root);
  if (selected) { root.updateMatrixWorld(true); const outline = new THREE.BoxHelper(root, 0x39dca0); outline.userData.selectionOutline = true; group.add(outline); }
  if (object.type === "screen") { const glow = new THREE.PointLight(0x37a8ff, 7, Math.max(object.size.x, object.size.z)); glow.position.copy(root.position).add(new THREE.Vector3(0, 0, .35)); group.add(glow); }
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

function addScreen(root: THREE.Group, object: VenueLayout["objects"][number]) {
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
  if (!dark && fixture.kind === "laser") {
    const geometry = new THREE.BufferGeometry().setFromPoints([origin, target]); const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: fixture.colour, transparent: true, opacity: .35 + fixture.brightness * .65 })); group.add(line); return;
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

function disposeObject(object: THREE.Object3D) {
  object.traverse((child) => { const mesh = child as THREE.Mesh; mesh.geometry?.dispose(); const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []; mats.forEach((m) => m.dispose()); });
}
