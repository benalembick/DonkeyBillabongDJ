import {
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type PointerEvent,
} from "react";
import {
  distributeFixtures,
  generateCapturedObjects,
  imagePointToStage,
  insertAnnotationVertex,
  isValidPolygon,
  moveAnnotation,
  moveAnnotationVertex,
  placeRig,
  removeAnnotationVertex,
  resizeAnnotation,
} from "../../lighting/stage/capture";
import {
  createStageImagePreview,
  saveStageImage,
} from "../../lighting/stage/assets";
import { stageTemplate, VENUE_TEMPLATES } from "../../lighting/stage/templates";
import type {
  SavedStageRig,
  StageAnnotation,
  StageAnnotationShape,
  StageAnnotationType,
  StageCaptureData,
  StageFixtureKind,
  StageImagePoint,
  StagePhotoAsset,
  StageReferenceMeasurement,
  StageRenderFixture,
  StageSetupType,
  VenueLayout,
} from "../../lighting/stage/types";
import { useApp } from "../context";

const StageViewport3D = lazy(() =>
  import("./StageViewport3D").then((m) => ({ default: m.StageViewport3D })),
);
const DRAFT_KEY = "dbdj.virtual-stage.capture-draft.v1";
const WALKTHROUGH_KEY = "dbdj.virtual-stage.capture-walkthrough.v1";
const uid = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const STEPS = [
  "Setup",
  "Photo",
  "Calibrate",
  "Trace",
  "Geometry",
  "Textures",
  "Fixtures",
  "Distribute",
  "Review",
];
const TYPES: {
  id: StageAnnotationType;
  label: string;
  shape: StageAnnotationShape;
  colour: string;
  instruction: string;
}[] = [
  {
    id: "stage-floor",
    label: "Stage floor",
    shape: "quad",
    colour: "#42d392",
    instruction: "Click the four visible corners of the stage floor.",
  },
  {
    id: "raised-platform",
    label: "Raised platform",
    shape: "rectangle",
    colour: "#64e572",
    instruction: "Drag around the performance platform.",
  },
  {
    id: "back-wall",
    label: "Back wall",
    shape: "quad",
    colour: "#4ea1ff",
    instruction: "Click the four visible corners of the back wall.",
  },
  {
    id: "left-wall",
    label: "Left wall",
    shape: "quad",
    colour: "#6778ff",
    instruction: "Click the four visible corners of the left wall.",
  },
  {
    id: "right-wall",
    label: "Right wall",
    shape: "quad",
    colour: "#8b6cff",
    instruction: "Click the four visible corners of the right wall.",
  },
  {
    id: "dj-booth",
    label: "DJ booth",
    shape: "polygon",
    colour: "#ffb347",
    instruction:
      "Click around the visible booth, then click the first point or press Enter.",
  },
  {
    id: "truss",
    label: "Lighting truss",
    shape: "line",
    colour: "#e8edf3",
    instruction: "Drag between the two ends of the truss.",
  },
  {
    id: "lighting-stand",
    label: "Lighting stand",
    shape: "line",
    colour: "#ccd5df",
    instruction: "Drag from the base to the top of the stand.",
  },
  {
    id: "speaker",
    label: "Speaker",
    shape: "rectangle",
    colour: "#ff7a7a",
    instruction: "Drag around the speaker cabinet.",
  },
  {
    id: "led-screen",
    label: "LED screen",
    shape: "quad",
    colour: "#33d1ff",
    instruction: "Click each visible screen corner.",
  },
  {
    id: "curtain",
    label: "Curtain",
    shape: "polygon",
    colour: "#d969ff",
    instruction: "Click around the visible curtain area.",
  },
  {
    id: "performer",
    label: "Performer",
    shape: "point",
    colour: "#ffe06b",
    instruction: "Click the performer position.",
  },
  {
    id: "fixture",
    label: "Add Light",
    shape: "point",
    colour: "#ff3fbd",
    instruction:
      "Click each intended light location. Keep clicking to place more.",
  },
  {
    id: "custom-object",
    label: "Custom object",
    shape: "rectangle",
    colour: "#f5a65b",
    instruction: "Drag around the object.",
  },
  {
    id: "custom-surface",
    label: "Custom polygon",
    shape: "polygon",
    colour: "#6be5d0",
    instruction:
      "Click around the surface; first point, double-click or Enter finishes.",
  },
];
const defaultPhotoMatch = () => ({
  position: { x: 0, y: -8, z: 2 },
  target: { x: 0, y: 2, z: 1.3 },
  fieldOfView: 50,
  cameraHeight: 2,
  approximate: true,
  overlayOpacity: 0.5,
  projection: "perspective" as const,
  original: {
    position: { x: 0, y: -8, z: 2 },
    target: { x: 0, y: 2, z: 1.3 },
    fieldOfView: 50,
    cameraHeight: 2,
  },
});
const blankCapture = (
  method: StageCaptureData["method"],
): StageCaptureData => ({
  schemaVersion: 1,
  method,
  setupType: "mobile-dj",
  annotations: [],
  measurements: [],
  dimensions: {
    roomWidth: 10,
    roomDepth: 10,
    ceilingHeight: 4,
    stageWidth: 6,
    stageDepth: 3,
    stageHeight: 0.4,
  },
  photoMatch: defaultPhotoMatch(),
  unresolvedIssues: [],
  viewMode: "split",
  backdropMode: "combined",
  draftObjects: [],
  draftFixtures: [],
});

export type StageCreationChoice = "quick-photo" | "guided-photo" | "multi-photo" | "floor-plan" | "model" | "scan";

export function StageCreationDialog({
  close,
  choose,
}: {
  close: () => void;
  choose: (choice: StageCreationChoice | "created", target: "new" | "current") => void;
}) {
  const { virtualStage: stage } = useApp();
  const [rig, setRig] = useState(stage.listRigs()[0]?.id ?? "");
  const [target, setTarget] = useState<"new" | "current">("new");
  const [template, setTemplate] = useState("Mobile DJ booth");
  const adding = target === "current";
  const card = (title: string, text: string, onClick: () => void, disabled = false) => (
    <button disabled={disabled} onClick={onClick}>
      <strong>{title}</strong>
      <span>{text}</span>
    </button>
  );
  return (
    <div className="capture-wizard" role="dialog" aria-modal="true" aria-label="Create a Virtual Stage">
      <div className="capture-start">
        <header>
          <div>
            <b>Create a Virtual Stage</b>
            <span>Choose a starting point — you can combine methods later.</span>
          </div>
          <button onClick={close}>Cancel</button>
        </header>
        <div className="l9-target" role="radiogroup" aria-label="Where to build">
          <label><input type="radio" checked={!adding} onChange={() => setTarget("new")} /> New stage</label>
          <label><input type="radio" checked={adding} onChange={() => setTarget("current")} /> Add to “{stage.active().name}”</label>
        </div>
        <div className="capture-start-grid">
          {card("Blank Stage", "Use the existing manual editor.", () => { stage.create("Empty custom venue"); choose("created", target); }, adding)}
          {card("Quick Photo Stage", adding ? "Starts a new stage; use Multi-Photo to add photos here." : "Photo → stage area → lights or rig → open.", () => choose("quick-photo", target), adding)}
          {card("Guided Photo-to-3D", adding ? "Starts a new stage; use Multi-Photo to add photos here." : "Calibration, tracing, textures and review.", () => choose("guided-photo", target), adding)}
          {card("Multi-Photo Stage", "Several viewpoints sharing one set of objects.", () => choose("multi-photo", target))}
          {card("Floor Plan to 3D", "Calibrate and trace a plan into editable geometry.", () => choose("floor-plan", target))}
          {card("Import 3D Model", "GLB / glTF (preferred), OBJ, STL, PLY.", () => choose("model", target))}
          {card("Import Venue Scan", "A model exported by a phone scanning app.", () => choose("scan", target))}
          <div className="capture-start-rig">
            <strong>Stage Templates</strong>
            <select aria-label="Template" value={template} onChange={(e) => setTemplate(e.target.value)}>
              {VENUE_TEMPLATES.map((v) => <option key={v[0]}>{v[0]}</option>)}
            </select>
            <button onClick={() => { if (adding) stage.addTemplate(template); else stage.create(template); choose("created", target); }}>
              {adding ? "Add template" : "Create from template"}
            </button>
          </div>
          <div className="capture-start-rig">
            <strong>My DJ Rigs</strong>
            {stage.listRigs().length ? (
              <>
                <select aria-label="Saved rig" value={rig} onChange={(e) => setRig(e.target.value)}>
                  {stage.listRigs().map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
                <button onClick={() => { if (!adding) stage.create("Empty custom venue"); stage.insertRig(rig); choose("created", target); }}>
                  {adding ? "Insert rig" : "Create with rig"}
                </button>
              </>
            ) : (
              <small>No saved rigs yet.</small>
            )}
          </div>
          {card("AI Stage Reconstruction", "Planned for Phase 2C. Not available.", () => undefined, true)}
        </div>
      </div>
    </div>
  );
}

export function FixtureDistributionDialog({ close }: { close: () => void }) {
  const { virtualStage: stage } = useApp();
  const layout = stage.active();
  const [count, setCount] = useState(4);
  const [kind, setKind] = useState<"moving-head" | "par" | "wash" | "bar">(
    "moving-head",
  );
  const [offset, setOffset] = useState(0.25);
  const [height, setHeight] = useState(Math.max(2, layout.room.height - 0.5));
  const [alternate, setAlternate] = useState(false);
  const positions = Array.from({ length: count }, (_, i) =>
    count === 1
      ? 0
      : -layout.stage.width / 2 +
        offset +
        (i * (layout.stage.width - offset * 2)) / (count - 1),
  );
  return (
    <div className="capture-wizard">
      <div className="capture-start">
        <header>
          <div>
            <b>Distribute fixtures</b>
            <span>Preview before applying.</span>
          </div>
          <button onClick={close}>Cancel</button>
        </header>
        <div className="distribution-dialog">
          <section>
            <label>
              Number
              <input
                type="number"
                min="1"
                max="64"
                value={count}
                onChange={(e) =>
                  setCount(Math.max(1, Math.min(64, Number(e.target.value))))
                }
              />
            </label>
            <label>
              Type
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as typeof kind)}
              >
                <option value="moving-head">Moving head</option>
                <option value="par">PAR</option>
                <option value="wash">Wash</option>
                <option value="bar">LED bar</option>
              </select>
            </label>
            <label>
              End offsets
              <input
                type="number"
                min="0"
                step=".1"
                value={offset}
                onChange={(e) => setOffset(Number(e.target.value))}
              />
            </label>
            <label>
              Height
              <input
                type="number"
                min="0"
                max={layout.room.height}
                step=".1"
                value={height}
                onChange={(e) => setHeight(Number(e.target.value))}
              />
            </label>
            <label>
              Alternating wash
              <input
                type="checkbox"
                checked={alternate}
                onChange={(e) => setAlternate(e.target.checked)}
              />
            </label>
          </section>
          <div className="distribution-preview">
            <b>Preview · {count}</b>
            <div>
              {positions.map((x, i) => (
                <i
                  key={i}
                  style={{ left: `${50 + (x / layout.stage.width) * 90}%` }}
                />
              ))}
            </div>
          </div>
        </div>
        <footer>
          <button onClick={close}>Cancel</button>
          <button
            className="success"
            onClick={() => {
              stage.addDistribution({
                count,
                kind,
                alternatingKind: alternate ? "wash" : undefined,
                mount: "truss",
                start: {
                  x: -layout.stage.width / 2,
                  y: layout.room.depth * 0.27,
                  z: height,
                },
                end: {
                  x: layout.stage.width / 2,
                  y: layout.room.depth * 0.27,
                  z: height,
                },
                endOffset: offset,
                symmetrical: true,
                group: "Distributed rig",
                target: { x: 0, y: 0, z: layout.stage.height },
              });
              close();
            }}
          >
            Apply
          </button>
        </footer>
      </div>
    </div>
  );
}

interface DragEdit {
  id: string;
  vertex: number | null;
  start: StageImagePoint;
  before: StageAnnotation[];
}
export function StageCaptureWizard({
  method,
  close,
  done,
}: {
  method: "quick-photo" | "guided-photo";
  close: () => void;
  done: () => void;
}) {
  const { virtualStage: stage, lighting } = useApp();
  const [capture, setCapture] = useState<StageCaptureData>(() => {
    try {
      return (
        JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") ??
        blankCapture(method)
      );
    } catch {
      return blankCapture(method);
    }
  });
  const [experience, setExperience] = useState<"quick" | "guided">(
    method === "quick-photo" ? "quick" : "guided",
  );
  const quick = experience === "quick";
  const [step, setStep] = useState(quick ? 1 : 0);
  const [tool, setTool] = useState<StageAnnotationType>("stage-floor");
  const [drawing, setDrawing] = useState<StageImagePoint[]>([]);
  const [hover, setHover] = useState<StageImagePoint | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedVertex, setSelectedVertex] = useState(0);
  const [history, setHistory] = useState<StageAnnotation[][]>([]);
  const [future, setFuture] = useState<StageAnnotation[][]>([]);
  const [calibration, setCalibration] = useState<StageImagePoint[]>([]);
  const [fixtureLinks, setFixtureLinks] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [showLabels, setShowLabels] = useState(true);
  const [showOutlines, setShowOutlines] = useState(true);
  const [walkthrough, setWalkthrough] = useState(
    () => localStorage.getItem(WALKTHROUGH_KEY) !== "done",
  );
  const [dragEdit, setDragEdit] = useState<DragEdit | null>(null);
  const [rigId, setRigId] = useState(stage.listRigs()[0]?.id ?? "");
  const [rigRotation, setRigRotation] = useState(0);
  const [rigX, setRigX] = useState(0);
  const [rigY, setRigY] = useState(2);
  const photo = capture.sourcePhoto;
  const currentType = TYPES.find((x) => x.id === tool)!;
  const fixtureMarkers = capture.annotations.filter(
    (a) => a.type === "fixture",
  );
  const deferredCapture = useDeferredValue(capture);
  const preview = useMemo(
    () => provisionalLayout(deferredCapture),
    [deferredCapture],
  );
  const selectedObject = selected
    ? (preview.objects.find((o) => o.sourceAnnotationId === selected)?.id ??
      null)
    : null;
  const selectedFixture = selected ? `capture-fixture-${selected}` : null;
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(capture));
    } catch {
      setMessage(
        "Draft metadata could not be saved. The original photograph remains safe in the local asset store.",
      );
    }
  }, [capture]);
  useEffect(() => {
    if (step === 6) setTool("fixture");
    else if (step === 3 && tool === "fixture") setTool("stage-floor");
  }, [step, tool]);
  useEffect(() => {
    if ((step === 4 || step === 5) && !selected) {
      setSelected(
        capture.annotations.find((annotation) => annotation.type !== "fixture")
          ?.id ?? null,
      );
    }
  }, [step, selected, capture.annotations]);
  useEffect(() => {
    const listener = (event: globalThis.ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find((f) =>
        f.type.startsWith("image/"),
      );
      if (file) void importPhoto(file);
    };
    window.addEventListener("paste", listener);
    return () => window.removeEventListener("paste", listener);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selected &&
        !drawing.length
      ) {
        const target = event.target as HTMLElement | null;
        if (target?.matches("input, textarea, select")) return;
        setHistory((historyValue) => [
          ...historyValue.slice(-49),
          capture.annotations,
        ]);
        setFuture([]);
        setCapture((value) => ({
          ...value,
          annotations: value.annotations.filter(
            (annotation) => annotation.id !== selected,
          ),
        }));
        setSelected(null);
        event.preventDefault();
        return;
      }
      if (!drawing.length) return;
      if (event.key === "Escape") setDrawing([]);
      else if (event.key === "Backspace") setDrawing((p) => p.slice(0, -1));
      else if (event.key === "Enter") completePolygon();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  });
  const update = (patch: Partial<StageCaptureData>) =>
    setCapture((value) => ({ ...value, ...patch }));
  const commit = (
    annotations: StageAnnotation[],
    before = capture.annotations,
  ) => {
    setHistory((h) => [...h.slice(-49), before]);
    setFuture([]);
    update({ annotations });
  };
  const undo = () => {
    const prior = history.at(-1);
    if (prior) {
      setFuture((f) => [capture.annotations, ...f]);
      setHistory((h) => h.slice(0, -1));
      update({ annotations: prior });
    }
  };
  const redo = () => {
    const next = future[0];
    if (next) {
      setHistory((h) => [...h, capture.annotations]);
      setFuture((f) => f.slice(1));
      update({ annotations: next });
    }
  };
  const importPhoto = async (file: File) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type))
      return setMessage("Choose a JPEG, PNG or WebP image.");
    try {
      setMessage("Optimising and storing photograph locally…");
      const [stored, previewImage] = await Promise.all([
        saveStageImage(file, file.name || "Clipboard image"),
        createStageImagePreview(file),
      ]);
      update({
        sourcePhoto: {
          id: uid("photo"),
          name: file.name || "Clipboard image",
          mimeType: file.type,
          assetId: stored.assetId,
          contentHash: stored.hash,
          previewDataUrl: previewImage.dataUrl,
          byteSize: file.size,
          storage: "indexeddb",
          width: previewImage.width,
          height: previewImage.height,
          rotation: 0,
          crop: { x: 0, y: 0, width: 1, height: 1 },
          zoom: 1,
          pan: { x: 0, y: 0 },
        },
      });
      setMessage(
        stored.deduplicated
          ? "Existing identical asset reused."
          : "Original stored locally; metadata uses an optimised preview.",
      );
    } catch (error) {
      setMessage(
        `Photograph storage failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  const pointOf = (event: PointerEvent<SVGElement>) => {
    const svg =
      event.currentTarget instanceof SVGSVGElement
        ? event.currentTarget
        : event.currentTarget.ownerSVGElement;
    if (!svg) return { x: 0, y: 0 };
    const r = svg.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (event.clientY - r.top) / r.height)),
    };
  };
  const add = (points: StageImagePoint[]) => {
    const a: StageAnnotation = {
      id: uid("annotation"),
      type: tool,
      shape: currentType.shape,
      label: currentType.label,
      points,
      visible: true,
      labelVisible: true,
      outlineVisible: true,
    };
    commit([...capture.annotations, a]);
    setSelected(a.id);
    setDrawing([]);
  };
  const completePolygon = () => {
    if (!isValidPolygon(drawing))
      return setMessage(
        "Polygon needs at least three points and cannot cross itself.",
      );
    add(drawing);
    setMessage("");
  };
  const down = (event: PointerEvent<SVGSVGElement>) => {
    const p = pointOf(event);
    if (step === 2) {
      const pair = [...calibration, p];
      if (pair.length === 2) {
        const m: StageReferenceMeasurement = {
          id: uid("measure"),
          label: `Reference ${capture.measurements.length + 1}`,
          a: pair[0],
          b: pair[1],
          distance: 2,
          unit: "m",
        };
        update({ measurements: [...capture.measurements, m] });
        setCalibration([]);
      } else setCalibration(pair);
      return;
    }
    if (step !== 3 && step !== 6) return;
    if (currentType.shape === "point") return add([p]);
    if (currentType.shape === "polygon" || currentType.shape === "quad") {
      if (
        drawing.length >= 3 &&
        Math.hypot(p.x - drawing[0].x, p.y - drawing[0].y) < 0.025
      )
        return completePolygon();
      const next = [...drawing, p];
      if (currentType.shape === "quad" && next.length === 4) return add(next);
      setDrawing(next);
      return;
    }
    setDrawing([p]);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const p = pointOf(event);
    setHover(p);
    if (dragEdit) {
      const original = dragEdit.before.find((a) => a.id === dragEdit.id);
      if (!original) return;
      const edited =
        dragEdit.vertex === null
          ? moveAnnotation(
              original,
              p.x - dragEdit.start.x,
              p.y - dragEdit.start.y,
            )
          : moveAnnotationVertex(original, dragEdit.vertex, p);
      setCapture((v) => ({
        ...v,
        annotations: v.annotations.map((a) =>
          a.id === edited.id ? edited : a,
        ),
      }));
    } else if (
      drawing.length === 1 &&
      !["polygon", "quad"].includes(currentType.shape)
    )
      setDrawing([drawing[0], p]);
  };
  const up = () => {
    if (dragEdit) {
      setHistory((h) => [...h, dragEdit.before]);
      setFuture([]);
      return setDragEdit(null);
    }
    if (drawing.length < 2 || ["polygon", "quad"].includes(currentType.shape))
      return;
    const [a, b] = drawing;
    add(
      currentType.shape === "rectangle"
        ? [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }]
        : [a, b],
    );
  };
  const finish = () => {
    if (!photo) {
      setStep(1);
      return setMessage("Import a photograph first.");
    }
    const created = stage.createCaptured(
      { ...capture, method: quick ? "quick-photo" : "guided-photo" },
      `${quick ? "Quick" : "Guided"} Photo Stage`,
    );
    const used = new Set<string>();
    fixtureMarkers.forEach((marker) => {
      const wanted = fixtureLinks[marker.id] || null;
      const linked =
        wanted &&
        !used.has(wanted) &&
        !created.fixtures.some((f) => f.fixtureId === wanted)
          ? wanted
          : null;
      if (linked) used.add(linked);
      stage.addFixture(
        linked,
        linked ? "Linked fixture" : "Unassigned photo fixture",
        "moving-head",
        {
          kind: "moving-head",
          mount: "custom",
          unassigned: !linked,
          position: imagePointToStage(
            marker.points[0],
            created,
            created.stage.height + 0.3,
          ),
        },
      );
    });
    localStorage.removeItem(DRAFT_KEY);
    done();
  };
  const insertRig = (rig: SavedStageRig) => {
    const placed = placeRig(rig, { x: rigX, y: rigY, z: 0 }, rigRotation);
    const tooWide = placed.objects.some(
      (o) =>
        Math.abs(o.position.x) + o.size.x / 2 >
        Number(capture.dimensions.stageWidth ?? 6) / 2,
    );
    update({
      draftObjects: [...(capture.draftObjects ?? []), ...placed.objects],
      draftFixtures: [...(capture.draftFixtures ?? []), ...placed.fixtures],
    });
    setMessage(
      tooWide
        ? "Rig inserted at original scale, but extends beyond the estimated stage width."
        : "Rig inserted at original scale. Insert again to duplicate it.",
    );
  };
  const selectedAnnotation =
    capture.annotations.find((a) => a.id === selected) ?? null;
  const drop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const file = [...e.dataTransfer.files].find((f) =>
      f.type.startsWith("image/"),
    );
    if (file) void importPhoto(file);
  };
  return (
    <div className="capture-wizard">
      <div className="capture-shell">
        <header>
          <div>
            <b>Stage Capture &amp; Setup Wizard</b>
            <span>{quick ? "Quick Setup" : "Guided Setup"} · virtual only</span>
          </div>
          <div className="capture-header-actions">
            {quick ? (
              <button
                onClick={() => {
                  setExperience("guided");
                  update({ method: "guided-photo" });
                  setStep(2);
                }}
              >
                Switch to Guided
              </button>
            ) : (
              <button onClick={() => setExperience("quick")}>
                Quick Setup
              </button>
            )}
            <button onClick={() => setWalkthrough(true)}>Walkthrough</button>
            <button onClick={close}>Save draft &amp; exit</button>
          </div>
        </header>
        {quick ? (
          <nav className="quick-progress">
            <button onClick={() => setStep(1)}>1 Photo</button>
            <button
              onClick={() => {
                setStep(3);
                setTool("stage-floor");
              }}
            >
              2 Stage area
            </button>
            <button
              onClick={() => {
                setStep(6);
                setTool("fixture");
              }}
            >
              3 Lights / rig
            </button>
            <button onClick={() => setStep(8)}>4 Open stage</button>
          </nav>
        ) : (
          <nav>
            {STEPS.map((label, i) => (
              <button
                key={label}
                className={i === step ? "active" : i < step ? "done" : ""}
                onClick={() => setStep(i)}
              >
                <i>{i + 1}</i>
                {label}
                {![0, 1, 8].includes(i) && <small>optional</small>}
              </button>
            ))}
          </nav>
        )}
        <div className={`capture-body view-${capture.viewMode ?? "split"}`}>
          <aside className="capture-tools">
            {step === 0 && <Setup capture={capture} update={update} />}{" "}
            {step === 1 && (
              <PhotoTools
                photo={photo}
                update={(p) => update({ sourcePhoto: p })}
                importPhoto={importPhoto}
              />
            )}{" "}
            {step === 2 && <Calibration capture={capture} update={update} />}{" "}
            {(step === 3 || step === 6) && (
              <AnnotationTools
                tool={tool}
                setTool={setTool}
                fixturesOnly={step === 6}
                undo={undo}
                redo={redo}
                canUndo={!!history.length}
                canRedo={!!future.length}
                instruction={currentType.instruction}
              />
            )}{" "}
            {step === 4 && <Geometry capture={capture} update={update} />}{" "}
            {step === 5 && <Texture capture={capture} update={update} />}{" "}
            {step === 7 && (
              <Distribution
                capture={capture}
                update={update}
                message={setMessage}
              />
            )}{" "}
            {step === 8 && <Review capture={capture} links={fixtureLinks} />}{" "}
            {(step === 6 || quick) && (
              <RigTools
                rigs={stage.listRigs()}
                rigId={rigId}
                setRigId={setRigId}
                x={rigX}
                y={rigY}
                rotation={rigRotation}
                setX={setRigX}
                setY={setRigY}
                setRotation={setRigRotation}
                insert={() => {
                  const r = stage.listRigs().find((x) => x.id === rigId);
                  if (r) insertRig(r);
                }}
              />
            )}
          </aside>
          <main className="capture-workspace">
            <div className="capture-view-switch">
              <button onClick={() => update({ viewMode: "photo" })}>
                Photo
              </button>
              <button onClick={() => update({ viewMode: "split" })}>
                Split
              </button>
              <button onClick={() => update({ viewMode: "3d" })}>3D</button>
            </div>
            {capture.viewMode !== "3d" && (
              <div
                className="capture-photo-pane"
                onDrop={drop}
                onDragOver={(e) => e.preventDefault()}
                onPaste={(e: ClipboardEvent) => {
                  const f = [...e.clipboardData.files][0];
                  if (f) void importPhoto(f);
                }}
              >
                {!photo && step === 0 ? (
                  <div className="capture-empty-step">
                    <strong>Choose what you are setting up</strong>
                    <span>
                      There is nothing to draw here. Select a setup type on the
                      left, then choose Next to add the photograph.
                    </span>
                  </div>
                ) : !photo ? (
                  <label className="capture-drop">
                    <strong>Drop a stage photograph</strong>
                    <input
                      hidden
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void importPhoto(f);
                      }}
                    />
                    <em>Choose photograph</em>
                  </label>
                ) : (
                  <div
                    className="capture-canvas"
                    style={{ aspectRatio: `${photo.width} / ${photo.height}` }}
                  >
                    <img
                      src={photo.previewDataUrl ?? photo.dataUrl}
                      alt="Stage reference"
                      style={{
                        transform: `translate(${photo.pan.x}px,${photo.pan.y}px) scale(${photo.zoom}) rotate(${photo.rotation}deg)`,
                        objectFit: "fill",
                      }}
                    />
                    <svg
                      viewBox="0 0 1000 1000"
                      preserveAspectRatio="none"
                      style={{
                        transform: `translate(${photo.pan.x}px,${photo.pan.y}px) scale(${photo.zoom}) rotate(${photo.rotation}deg)`,
                        transformOrigin: "center",
                      }}
                      onPointerDown={down}
                      onPointerMove={move}
                      onPointerUp={up}
                      onDoubleClick={() =>
                        currentType.shape === "polygon" && completePolygon()
                      }
                    >
                      {capture.annotations
                        .filter((a) => a.visible)
                        .map((a) => (
                          <AnnotationShape
                            key={a.id}
                            annotation={a}
                            selected={a.id === selected}
                            showLabels={showLabels}
                            showOutlines={showOutlines}
                            interactive={
                              step === 3 ||
                              step === 4 ||
                              step === 5 ||
                              (step === 6 && a.type === "fixture")
                            }
                            select={() => {
                              setSelected(a.id);
                              setSelectedVertex(0);
                            }}
                            startDrag={(e, v) => {
                              e.stopPropagation();
                              setSelected(a.id);
                              setSelectedVertex(v ?? 0);
                              setDragEdit({
                                id: a.id,
                                vertex: v,
                                start: pointOf(e),
                                before: structuredClone(capture.annotations),
                              });
                            }}
                          />
                        ))}
                      {drawing.length > 0 && (
                        <DrawingPreview
                          points={drawing}
                          hover={hover}
                          colour={currentType.colour}
                          shape={currentType.shape}
                        />
                      )}{" "}
                      {capture.measurements.map((m) => (
                        <line
                          key={m.id}
                          x1={m.a.x * 1000}
                          y1={m.a.y * 1000}
                          x2={m.b.x * 1000}
                          y2={m.b.y * 1000}
                          stroke="#ffe06b"
                          strokeWidth="5"
                          strokeDasharray="18 12"
                        />
                      ))}
                    </svg>
                  </div>
                )}
              </div>
            )}
            {capture.viewMode !== "photo" && (
              <div className="capture-3d-pane">
                <Suspense fallback={<div>Updating 3D…</div>}>
                  <StageViewport3D
                    layout={preview}
                    fixtures={previewFixtures(preview)}
                    view="photo-match"
                    quality="low"
                    selected={selectedFixture}
                    selectedObject={selectedObject}
                    editable={false}
                    transformTool="translate"
                    onSelect={(id) => {
                      const a = capture.annotations.find(
                        (x) => id === `capture-fixture-${x.id}`,
                      );
                      if (a) setSelected(a.id);
                    }}
                    onSelectObject={(id) => {
                      const o = preview.objects.find((x) => x.id === id);
                      if (o?.sourceAnnotationId)
                        setSelected(o.sourceAnnotationId);
                    }}
                    onMove={() => undefined}
                  />
                </Suspense>
              </div>
            )}
          </main>
          <aside className="capture-properties">
            <StageSummary capture={capture} links={fixtureLinks} />
            <div className="capture-display-toggles">
              <label>
                <input
                  type="checkbox"
                  checked={showOutlines}
                  onChange={(e) => setShowOutlines(e.target.checked)}
                />{" "}
                outlines
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={showLabels}
                  onChange={(e) => setShowLabels(e.target.checked)}
                />{" "}
                labels
              </label>
            </div>
            {!!capture.annotations.length && (
              <AnnotationList
                annotations={capture.annotations}
                selected={selected}
                choose={setSelected}
                remove={(id) => {
                  commit(
                    capture.annotations.filter(
                      (annotation) => annotation.id !== id,
                    ),
                  );
                  if (selected === id) setSelected(null);
                }}
              />
            )}
            {selectedAnnotation ? (
              <SelectedAnnotation
                annotation={selectedAnnotation}
                vertex={selectedVertex}
                update={(next) =>
                  commit(
                    capture.annotations.map((a) =>
                      a.id === next.id ? next : a,
                    ),
                  )
                }
                remove={() => {
                  commit(capture.annotations.filter((a) => a.id !== selected));
                  setSelected(null);
                }}
                duplicate={() => {
                  const copy = moveAnnotation(
                    {
                      ...structuredClone(selectedAnnotation),
                      id: uid("annotation"),
                      label: `${selectedAnnotation.label} copy`,
                    },
                    0.02,
                    0.02,
                  );
                  commit([...capture.annotations, copy]);
                  setSelected(copy.id);
                }}
                fixtures={lighting.getConfig().fixtures}
                link={fixtureLinks[selectedAnnotation.id] ?? ""}
                setLink={(id) =>
                  setFixtureLinks((v) => ({
                    ...v,
                    [selectedAnnotation.id]: id,
                  }))
                }
              />
            ) : (
              <p className="hint">
                Select a photo annotation or 3D object. Drag its outline to move
                it or a control point to refine a vertex.
              </p>
            )}
          </aside>
        </div>
        {message && <p className="capture-message">{message}</p>}
        <footer>
          <button onClick={() => setStep(Math.max(0, step - 1))}>Back</button>
          <span>
            {quick ? "Only the photograph is required." : `${step + 1} / 9`}
          </span>
          {step < 8 ? (
            <button
              className="primary"
              disabled={step === 1 && !photo}
              onClick={() =>
                setStep(
                  quick ? (step === 1 ? 3 : step === 3 ? 6 : 8) : step + 1,
                )
              }
            >
              Next
            </button>
          ) : (
            <button className="success" onClick={finish}>
              Open editable Virtual Stage
            </button>
          )}
        </footer>
        {walkthrough && (
          <div className="capture-walkthrough">
            <div>
              <b>Turn a photo into a stage</b>
              <ol>
                <li>Import a clear photo.</li>
                <li>Mark the stage floor.</li>
                <li>Drag control points to refine it.</li>
                <li>Add lights or a saved rig.</li>
                <li>Open now; refine estimates later.</li>
              </ol>
              <button
                onClick={() => {
                  localStorage.setItem(WALKTHROUGH_KEY, "done");
                  setWalkthrough(false);
                }}
              >
                Start
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function provisionalLayout(capture: StageCaptureData): VenueLayout {
  const l = stageTemplate("Empty custom venue");
  l.name = "Live capture preview";
  l.room = {
    width: Number(capture.dimensions.roomWidth ?? 10),
    depth: Number(capture.dimensions.roomDepth ?? 10),
    height: Number(capture.dimensions.ceilingHeight ?? 4),
  };
  l.stage = {
    width: Number(capture.dimensions.stageWidth ?? 6),
    depth: Number(capture.dimensions.stageDepth ?? 3),
    height: Number(capture.dimensions.stageHeight ?? 0.4),
  };
  l.capture = capture;
  l.objects.push(
    ...generateCapturedObjects(capture, l).objects,
    ...(capture.draftObjects ?? []),
  );
  l.fixtures.push(
    ...markerFixtures(capture, l),
    ...(capture.draftFixtures ?? []),
  );
  return l;
}
function markerFixtures(c: StageCaptureData, l: VenueLayout) {
  return c.annotations
    .filter((a) => a.type === "fixture")
    .map((a, i) => ({
      id: `capture-fixture-${a.id}`,
      fixtureId: null,
      name: a.label || `Light ${i + 1}`,
      category: "moving-head",
      kind: "moving-head" as const,
      mount: "custom" as const,
      mountedToId: null,
      group: "Photo markers",
      visible: true,
      position: imagePointToStage(
        a.points[0],
        l,
        Number(c.dimensions.stageHeight ?? 0.4) + 0.3,
      ),
      rotation: { x: 0, y: 0, z: 0 },
      target: { x: 0, y: 0, z: 0.2 },
      targetObjectId: null,
      beamAngle: 22,
      beamCount: 1,
      colourMixing: "rgb" as const,
      approximatePanRange: 540,
      approximateTiltRange: 270,
    }));
}
function previewFixtures(l: VenueLayout): StageRenderFixture[] {
  return l.fixtures.map((f) => ({
    ...f,
    brightness: 0.7,
    colour: "#ff3fbd",
    pan: 0.5,
    tilt: 0.5,
    strobe: 0,
    gobo: 0,
    zoom: 0.45,
    status: "virtual",
  }));
}
function Setup({
  capture,
  update,
}: {
  capture: StageCaptureData;
  update: (p: Partial<StageCaptureData>) => void;
}) {
  const opts: [StageSetupType, string][] = [
    ["installed-lighting", "Existing installed lighting"],
    ["empty-venue", "Empty venue"],
    ["mobile-dj", "Mobile DJ"],
    ["live-performance", "Live performance"],
    ["permanent-installation", "Permanent installation"],
    ["custom", "Custom"],
  ];
  return (
    <section>
      <h2>
        Setup type <small>optional</small>
      </h2>
      <p className="capture-instruction">
        Choose the description that best matches this venue. This only picks
        sensible defaults; you do not draw anything until Trace.
      </p>
      {opts.map(([id, label]) => (
        <button
          className={capture.setupType === id ? "active" : ""}
          key={id}
          onClick={() => update({ setupType: id })}
        >
          {label}
        </button>
      ))}
    </section>
  );
}
function PhotoTools({
  photo,
  update,
  importPhoto,
}: {
  photo?: StagePhotoAsset;
  update: (p: StagePhotoAsset) => void;
  importPhoto: (f: File) => Promise<void>;
}) {
  return (
    <section>
      <h2>
        Photograph <small>required</small>
      </h2>
      {photo && (
        <p className="capture-success">
          Photo loaded. You can continue, or replace it below.
        </p>
      )}
      <label className="capture-file">
        {photo ? "Replace photograph" : "Choose photograph"}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importPhoto(f);
          }}
        />
      </label>
      {photo && (
        <>
          <p>
            {photo.name}
            <br />
            <small>
              {photo.byteSize
                ? `${(photo.byteSize / 1048576).toFixed(1)} MB original`
                : "legacy"}{" "}
              · {photo.storage}
            </small>
          </p>
          <div className="capture-button-row">
            <button
              onClick={() =>
                update({
                  ...photo,
                  rotation: ((photo.rotation + 270) %
                    360) as StagePhotoAsset["rotation"],
                })
              }
            >
              ↶
            </button>
            <button
              onClick={() =>
                update({
                  ...photo,
                  rotation: ((photo.rotation + 90) %
                    360) as StagePhotoAsset["rotation"],
                })
              }
            >
              ↷
            </button>
          </div>
          <label>
            Zoom
            <input
              type="range"
              min="1"
              max="3"
              step=".05"
              value={photo.zoom}
              onChange={(e) =>
                update({ ...photo, zoom: Number(e.target.value) })
              }
            />
          </label>
          <p className="hint">
            Original stored once by hash in local IndexedDB. Nothing is
            uploaded.
          </p>
        </>
      )}
    </section>
  );
}
function Calibration({
  capture,
  update,
}: {
  capture: StageCaptureData;
  update: (p: Partial<StageCaptureData>) => void;
}) {
  return (
    <section>
      <h2>
        Calibration <small>optional</small>
      </h2>
      <p className="capture-instruction">
        Optional: click both ends of something whose real length you know, then
        enter that length below. This gives the 3D preview a more useful scale.
        Skip it if you only need an approximate stage.
      </p>
      {capture.measurements.map((m, i) => (
        <div className="measurement-row" key={m.id}>
          <input
            value={m.label}
            onChange={(e) =>
              update({
                measurements: capture.measurements.map((x, n) =>
                  n === i ? { ...x, label: e.target.value } : x,
                ),
              })
            }
          />
          <input
            type="number"
            value={m.distance}
            onChange={(e) =>
              update({
                measurements: capture.measurements.map((x, n) =>
                  n === i ? { ...x, distance: Number(e.target.value) } : x,
                ),
              })
            }
          />
          <select
            value={m.unit}
            onChange={(e) =>
              update({
                measurements: capture.measurements.map((x, n) =>
                  n === i ? { ...x, unit: e.target.value as "m" | "ft" } : x,
                ),
              })
            }
          >
            <option>m</option>
            <option>ft</option>
          </select>
        </div>
      ))}
      <DimensionFields capture={capture} update={update} />
      <CameraFields capture={capture} update={update} />
      <p className="hint">
        One photo cannot reveal hidden depth. Estimates stay editable.
      </p>
    </section>
  );
}
function DimensionFields({
  capture,
  update,
}: {
  capture: StageCaptureData;
  update: (p: Partial<StageCaptureData>) => void;
}) {
  const labels = {
    stageWidth: "Stage width",
    stageDepth: "Stage depth (front to back)",
    stageHeight: "Stage height above floor",
    roomWidth: "Room width",
    roomDepth: "Room depth (front to back)",
    ceilingHeight: "Ceiling height",
  } as const;
  return (
    <details>
      <summary>Dimensions (metres)</summary>
      <p className="hint">
        These set the overall 3D room and stage size. Leave the defaults if you
        do not know them; every value remains editable after setup.
      </p>
      {(
        [
          "stageWidth",
          "stageDepth",
          "stageHeight",
          "roomWidth",
          "roomDepth",
          "ceilingHeight",
        ] as const
      ).map((k) => (
        <label key={k}>
          {labels[k]}
          <input
            type="number"
            step=".1"
            value={capture.dimensions[k] ?? ""}
            onChange={(e) =>
              update({
                dimensions: {
                  ...capture.dimensions,
                  [k]: Number(e.target.value),
                },
              })
            }
          />
        </label>
      ))}
    </details>
  );
}
function CameraFields({
  capture,
  update,
}: {
  capture: StageCaptureData;
  update: (p: Partial<StageCaptureData>) => void;
}) {
  const m = capture.photoMatch ?? defaultPhotoMatch();
  return (
    <details>
      <summary>Photo Match camera</summary>
      <p className="hint">
        This only changes the 3D viewpoint used to line the model up with the
        photograph. FOV controls wide-angle versus zoomed-in perspective; height
        is roughly how high the camera was above the floor. It does not change
        your traced shapes.
      </p>
      <label>
        Field of view ({Math.round(m.fieldOfView)}Â°)
        <input
          type="range"
          min="25"
          max="100"
          value={m.fieldOfView}
          onChange={(e) =>
            update({
              photoMatch: {
                ...m,
                fieldOfView: Number(e.target.value),
                approximate: true,
              },
            })
          }
        />
      </label>
      <label>
        Camera height (m)
        <input
          type="number"
          step=".1"
          value={m.cameraHeight}
          onChange={(e) =>
            update({
              photoMatch: {
                ...m,
                cameraHeight: Number(e.target.value),
                position: { ...m.position, z: Number(e.target.value) },
                approximate: true,
              },
            })
          }
        />
      </label>
      <button
        onClick={() =>
          update({
            photoMatch: { ...m, ...defaultPhotoMatch(), original: m.original },
          })
        }
      >
        Reset calibration
      </button>
    </details>
  );
}
function AnnotationTools({
  tool,
  setTool,
  fixturesOnly,
  undo,
  redo,
  canUndo,
  canRedo,
  instruction,
}: {
  tool: StageAnnotationType;
  setTool: (x: StageAnnotationType) => void;
  fixturesOnly: boolean;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  instruction: string;
}) {
  const tools = fixturesOnly
    ? TYPES.filter((x) => x.id === "fixture")
    : TYPES.filter((x) => x.id !== "fixture");
  return (
    <section>
      <h2>{fixturesOnly ? "Add lights" : "Trace photo"}</h2>
      <p className="hint">
        {fixturesOnly
          ? "Click directly on every light in the photograph. Existing booth, truss and wall outlines are ignored here so lights can be placed on top of them."
          : "Choose what you are outlining, then draw only that visible object or surface on the photograph. After it is created, select it in the right-hand list to rename, reshape or delete it."}
      </p>
      <p className="capture-instruction">{instruction}</p>
      <div className="capture-tool-grid">
        {tools.map((x) => (
          <button
            className={tool === x.id ? "active" : ""}
            key={x.id}
            onClick={() => setTool(x.id)}
          >
            <i style={{ background: x.colour }} />
            {x.label}
            <small>{x.shape}</small>
          </button>
        ))}
      </div>
      <div className="capture-button-row">
        <button disabled={!canUndo} onClick={undo}>
          Undo
        </button>
        <button disabled={!canRedo} onClick={redo}>
          Redo
        </button>
      </div>
      <small>
        Enter/double-click/first point finishes polygons. Escape cancels.
        Backspace removes a point.
      </small>
    </section>
  );
}
function Geometry({
  capture,
  update,
}: {
  capture: StageCaptureData;
  update: (p: Partial<StageCaptureData>) => void;
}) {
  return (
    <section>
      <h2>
        Geometry <small>live</small>
      </h2>
      <p className="capture-instruction">
        Check how the traced outlines became simple 3D proxy objects. Select an
        outline in the photo, the 3D preview, or the right-hand list. Use Height
        and Depth in its properties to correct the object, and use the overall
        dimensions below only when the room or stage size is wrong.
      </p>
      <DimensionFields capture={capture} update={update} />
    </section>
  );
}
function Texture({
  capture,
  update,
}: {
  capture: StageCaptureData;
  update: (p: Partial<StageCaptureData>) => void;
}) {
  return (
    <section>
      <h2>Texture display</h2>
      <p className="capture-instruction">
        Choose whether the photo appears as a backdrop, on the traced 3D
        surfaces, or both. Select a surface in the photo or right-hand list to
        adjust its crop, position, scale and brightness. The default crop is the
        exact bounding box of the outline.
      </p>
      <label>
        Mode
        <select
          value={capture.backdropMode ?? "combined"}
          onChange={(e) =>
            update({
              backdropMode: e.target.value as StageCaptureData["backdropMode"],
            })
          }
        >
          <option value="photo">Photo backdrop</option>
          <option value="textured">Textured geometry</option>
          <option value="neutral">Neutral geometry</option>
          <option value="combined">Combined overlay</option>
        </select>
      </label>
      <p className="hint">
        For the clearest crop check, choose Textured geometry and Split view.
        Neutral geometry disables photo textures without deleting them.
      </p>
    </section>
  );
}
function Distribution({
  capture,
  update,
  message,
}: {
  capture: StageCaptureData;
  update: (p: Partial<StageCaptureData>) => void;
  message: (value: string) => void;
}) {
  const [count, setCount] = useState(4);
  const [kind, setKind] = useState<StageFixtureKind>("moving-head");
  const [height, setHeight] = useState(
    Math.max(1, Number(capture.dimensions.stageHeight ?? 0.4) + 2),
  );
  const [endOffset, setEndOffset] = useState(0.25);
  const stageWidth = Number(capture.dimensions.stageWidth ?? 6);
  const stageDepth = Number(capture.dimensions.stageDepth ?? 3);
  const apply = () => {
    const fixtures = distributeFixtures({
      count,
      kind,
      mount: "truss",
      start: { x: -stageWidth / 2, y: stageDepth * 0.35, z: height },
      end: { x: stageWidth / 2, y: stageDepth * 0.35, z: height },
      endOffset,
      symmetrical: true,
      group: "Wizard distribution",
      target: { x: 0, y: 0, z: Number(capture.dimensions.stageHeight ?? 0.4) },
    });
    update({ draftFixtures: [...(capture.draftFixtures ?? []), ...fixtures] });
    message(
      `${fixtures.length} virtual fixtures added evenly across the stage. They remain unpatched and editable.`,
    );
  };
  return (
    <section>
      <h2>
        Distribute lights <small>optional</small>
      </h2>
      <p className="capture-instruction">
        Use this when the lights form an even row instead of clicking every
        light in the photo. The preview places them from left to right across
        the estimated stage width. This creates virtual fixtures only and does
        not change the physical patch.
      </p>
      <label>
        Number of lights
        <input
          type="number"
          min="1"
          max="64"
          value={count}
          onChange={(event) =>
            setCount(Math.max(1, Math.min(64, Number(event.target.value))))
          }
        />
      </label>
      <label>
        Fixture type
        <select
          value={kind}
          onChange={(event) => setKind(event.target.value as StageFixtureKind)}
        >
          <option value="moving-head">Moving head</option>
          <option value="par">PAR</option>
          <option value="wash">Wash</option>
          <option value="bar">LED bar</option>
        </select>
      </label>
      <label>
        Mounting height (m)
        <input
          type="number"
          min="0"
          step=".1"
          value={height}
          onChange={(event) => setHeight(Number(event.target.value))}
        />
      </label>
      <label>
        Gap at each end (m)
        <input
          type="number"
          min="0"
          step=".1"
          value={endOffset}
          onChange={(event) => setEndOffset(Number(event.target.value))}
        />
      </label>
      <button onClick={apply}>Add distributed row to preview</button>
      {!!capture.draftFixtures?.length && (
        <button onClick={() => update({ draftFixtures: [] })}>
          Clear distributed lights
        </button>
      )}
    </section>
  );
}
function Review({
  capture,
  links,
}: {
  capture: StageCaptureData;
  links: Record<string, string>;
}) {
  return (
    <section>
      <h2>Ready to open</h2>
      <p className="capture-instruction">
        Review the status below, then open the editable Virtual Stage. Confirmed
        means you supplied it; estimated means the wizard used the photo or a
        default; incomplete means it was skipped. Incomplete optional items do
        not prevent opening the stage.
      </p>
      <p className="hint">
        After opening, every generated object and virtual light can still be
        moved, resized, aimed or deleted. No physical fixture is patched or
        moved by this wizard.
      </p>
      <StageSummary capture={capture} links={links} />
    </section>
  );
}
function RigTools({
  rigs,
  rigId,
  setRigId,
  x,
  y,
  rotation,
  setX,
  setY,
  setRotation,
  insert,
}: {
  rigs: SavedStageRig[];
  rigId: string;
  setRigId: (x: string) => void;
  x: number;
  y: number;
  rotation: number;
  setX: (x: number) => void;
  setY: (x: number) => void;
  setRotation: (x: number) => void;
  insert: () => void;
}) {
  return (
    <details open>
      <summary>Insert saved rig</summary>
      {rigs.length ? (
        <>
          <select value={rigId} onChange={(e) => setRigId(e.target.value)}>
            {rigs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <label>
            X
            <input
              type="number"
              value={x}
              onChange={(e) => setX(Number(e.target.value))}
            />
          </label>
          <label>
            Y
            <input
              type="number"
              value={y}
              onChange={(e) => setY(Number(e.target.value))}
            />
          </label>
          <label>
            Rotation
            <input
              type="number"
              value={rotation}
              onChange={(e) => setRotation(Number(e.target.value))}
            />
          </label>
          <button onClick={insert}>Insert rig preview</button>
        </>
      ) : (
        <small>No saved rigs.</small>
      )}
    </details>
  );
}
function StageSummary({
  capture,
  links,
}: {
  capture: StageCaptureData;
  links: Record<string, string>;
}) {
  const textured = capture.annotations.some(
    (a) => a.material?.visible !== false && a.material?.sourceImageId,
  );
  const rows: [string, string][] = [
    ["Photo", capture.sourcePhoto ? "confirmed" : "incomplete"],
    [
      "Stage area",
      capture.annotations.some((a) => a.type === "stage-floor")
        ? "confirmed"
        : "incomplete",
    ],
    ["Scale", capture.measurements.length ? "confirmed" : "estimated"],
    ["Camera", capture.photoMatch?.approximate ? "estimated" : "confirmed"],
    ["Geometry", capture.annotations.length ? "estimated" : "incomplete"],
    [
      "Fixtures",
      capture.annotations.some((a) => a.type === "fixture") ||
      capture.draftFixtures?.length
        ? "confirmed"
        : "incomplete",
    ],
    [
      "Associations",
      Object.values(links).some(Boolean) ? "confirmed" : "incomplete",
    ],
    [
      "Textures",
      textured ? "confirmed" : capture.sourcePhoto ? "estimated" : "incomplete",
    ],
    ["Issues", capture.unresolvedIssues.length ? "incomplete" : "confirmed"],
  ];
  return (
    <div className="stage-setup-summary">
      <b>Stage Setup Summary</b>
      {rows.map(([l, s]) => (
        <div key={l}>
          <span>{l}</span>
          <i className={s}>{s}</i>
        </div>
      ))}
    </div>
  );
}
function DrawingPreview({
  points,
  hover,
  colour,
  shape,
}: {
  points: StageImagePoint[];
  hover: StageImagePoint | null;
  colour: string;
  shape: StageAnnotationShape;
}) {
  const p =
    hover && ["polygon", "quad"].includes(shape) ? [...points, hover] : points;
  return (
    <g>
      <polyline
        points={p.map((x) => `${x.x * 1000},${x.y * 1000}`).join(" ")}
        fill="none"
        stroke={colour}
        strokeWidth="6"
        strokeDasharray="14 9"
      />
      {points.map((x, i) => (
        <circle key={i} cx={x.x * 1000} cy={x.y * 1000} r="12" fill={colour} />
      ))}
    </g>
  );
}
function AnnotationShape({
  annotation,
  selected,
  showLabels,
  showOutlines,
  interactive,
  select,
  startDrag,
}: {
  annotation: StageAnnotation;
  selected: boolean;
  showLabels: boolean;
  showOutlines: boolean;
  interactive: boolean;
  select: () => void;
  startDrag: (e: PointerEvent<SVGElement>, v: number | null) => void;
}) {
  const item = TYPES.find((x) => x.id === annotation.type)!;
  const first = annotation.points[0];
  const points = annotation.points
    .map((p) => `${p.x * 1000},${p.y * 1000}`)
    .join(" ");
  return (
    <g
      style={{ pointerEvents: interactive ? "auto" : "none" }}
      onPointerDown={(e) => {
        e.stopPropagation();
        select();
        startDrag(e, null);
      }}
    >
      {annotation.shape === "point" ? (
        <circle
          cx={first.x * 1000}
          cy={first.y * 1000}
          r="15"
          fill={item.colour}
        />
      ) : (
        showOutlines &&
        annotation.outlineVisible !== false && (
          <>
            {annotation.shape === "line" && interactive && (
              <polyline
                points={points}
                fill="none"
                stroke="transparent"
                strokeWidth="30"
              />
            )}
            <polygon
              points={points}
              fill={annotation.shape === "line" ? "none" : `${item.colour}33`}
              stroke={item.colour}
              strokeWidth={selected ? 8 : 5}
            />
          </>
        )
      )}{" "}
      {showLabels && annotation.labelVisible !== false && (
        <text
          x={first.x * 1000 + 15}
          y={first.y * 1000 - 15}
          fill="#fff"
          fontSize="28"
        >
          {annotation.label}
        </text>
      )}
      {selected &&
        annotation.points.map((p, i) => (
          <circle
            key={i}
            cx={p.x * 1000}
            cy={p.y * 1000}
            r="13"
            fill="#fff"
            stroke={item.colour}
            strokeWidth="6"
            onPointerDown={(e) => startDrag(e, i)}
          />
        ))}
    </g>
  );
}
function AnnotationList({
  annotations,
  selected,
  choose,
  remove,
}: {
  annotations: StageAnnotation[];
  selected: string | null;
  choose: (id: string) => void;
  remove: (id: string) => void;
}) {
  return (
    <section className="capture-outline-list">
      <h3>Your outlines and lights</h3>
      <p className="hint">
        Select one to rename or edit it. Delete removes a mistake; Undo restores
        it.
      </p>
      <ul>
        {annotations.map((annotation) => (
          <li
            className={annotation.id === selected ? "active" : ""}
            key={annotation.id}
          >
            <button onClick={() => choose(annotation.id)}>
              {annotation.label}
            </button>
            <button
              className="danger"
              aria-label={`Delete ${annotation.label}`}
              onClick={() => remove(annotation.id)}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
function SelectedAnnotation({
  annotation,
  vertex,
  update,
  remove,
  duplicate,
  fixtures,
  link,
  setLink,
}: {
  annotation: StageAnnotation;
  vertex: number;
  update: (a: StageAnnotation) => void;
  remove: () => void;
  duplicate: () => void;
  fixtures: { id: string; name: string }[];
  link: string;
  setLink: (x: string) => void;
}) {
  const m = annotation.material ?? {
    opacity: 1,
    brightness: 1,
    scale: 1,
    rotation: 0,
    tint: "#ffffff",
    visible: true,
  };
  return (
    <section className="selected-annotation">
      <h3>{annotation.label}</h3>
      <label>
        Name this outline
        <input
          value={annotation.label}
          onChange={(e) => update({ ...annotation, label: e.target.value })}
        />
      </label>
      {annotation.type !== "fixture" && (
        <div className="capture-object-dimensions">
          <label>
            3D height (m)
            <input
              type="number"
              min=".05"
              step=".1"
              placeholder="Estimated from photo"
              value={annotation.height ?? ""}
              onChange={(event) =>
                update({
                  ...annotation,
                  height: event.target.value
                    ? Number(event.target.value)
                    : undefined,
                })
              }
            />
          </label>
          <label>
            3D depth (m)
            <input
              type="number"
              min=".05"
              step=".1"
              placeholder="Estimated from photo"
              value={annotation.depth ?? ""}
              onChange={(event) =>
                update({
                  ...annotation,
                  depth: event.target.value
                    ? Number(event.target.value)
                    : undefined,
                })
              }
            />
          </label>
        </div>
      )}
      <div className="capture-button-row">
        <button onClick={() => update(resizeAnnotation(annotation, 0.9))}>
          Smaller
        </button>
        <button onClick={() => update(resizeAnnotation(annotation, 1.1))}>
          Larger
        </button>
        <button onClick={duplicate}>Duplicate</button>
      </div>
      {annotation.points.length >= 2 && (
        <div className="capture-button-row">
          <button
            onClick={() =>
              update(
                insertAnnotationVertex(
                  annotation,
                  Math.min(vertex, annotation.points.length - 1),
                ),
              )
            }
          >
            Insert vertex
          </button>
          <button
            onClick={() =>
              update(
                removeAnnotationVertex(
                  annotation,
                  Math.min(vertex, annotation.points.length - 1),
                ),
              )
            }
          >
            Remove vertex
          </button>
        </div>
      )}
      <label>
        <input
          type="checkbox"
          checked={annotation.outlineVisible !== false}
          onChange={(e) =>
            update({ ...annotation, outlineVisible: e.target.checked })
          }
        />{" "}
        outline
      </label>
      <label>
        <input
          type="checkbox"
          checked={annotation.labelVisible !== false}
          onChange={(e) =>
            update({ ...annotation, labelVisible: e.target.checked })
          }
        />{" "}
        label
      </label>
      {annotation.type !== "fixture" && (
        <details open>
          <summary>Surface texture</summary>
          <p className="hint">
            The source crop follows this outline. These controls adjust how that
            crop sits on the generated 3D object.
          </p>
          <label>
            Texture
            <select
              value={m.visible === false ? "neutral" : "photo"}
              onChange={(e) =>
                update({
                  ...annotation,
                  material: { ...m, visible: e.target.value === "photo" },
                })
              }
            >
              <option value="photo">Source photo</option>
              <option value="neutral">Neutral</option>
            </select>
          </label>
          <label>
            Offset Y
            <input
              type="range"
              min="-1"
              max="1"
              step=".01"
              value={m.position?.y ?? 0}
              onChange={(e) =>
                update({
                  ...annotation,
                  material: {
                    ...m,
                    position: {
                      x: m.position?.x ?? 0,
                      y: Number(e.target.value),
                    },
                  },
                })
              }
            />
          </label>
          <label>
            Offset X
            <input
              type="range"
              min="-1"
              max="1"
              step=".01"
              value={m.position?.x ?? 0}
              onChange={(e) =>
                update({
                  ...annotation,
                  material: {
                    ...m,
                    position: {
                      x: Number(e.target.value),
                      y: m.position?.y ?? 0,
                    },
                  },
                })
              }
            />
          </label>
          <label>
            Scale
            <input
              type="range"
              min=".25"
              max="3"
              step=".05"
              value={m.scale ?? 1}
              onChange={(e) =>
                update({
                  ...annotation,
                  material: { ...m, scale: Number(e.target.value) },
                })
              }
            />
          </label>
          <label>
            Rotation
            <input
              type="range"
              min="-180"
              max="180"
              value={m.rotation ?? 0}
              onChange={(e) =>
                update({
                  ...annotation,
                  material: { ...m, rotation: Number(e.target.value) },
                })
              }
            />
          </label>
          <label>
            Opacity
            <input
              type="range"
              min="0"
              max="1"
              step=".01"
              value={m.opacity ?? 1}
              onChange={(e) =>
                update({
                  ...annotation,
                  material: { ...m, opacity: Number(e.target.value) },
                })
              }
            />
          </label>
          <label>
            Brightness
            <input
              type="range"
              min=".2"
              max="2"
              step=".05"
              value={m.brightness ?? 1}
              onChange={(e) =>
                update({
                  ...annotation,
                  material: { ...m, brightness: Number(e.target.value) },
                })
              }
            />
          </label>
          <label>
            Tint
            <input
              type="color"
              value={m.tint ?? "#ffffff"}
              onChange={(e) =>
                update({
                  ...annotation,
                  material: { ...m, tint: e.target.value },
                })
              }
            />
          </label>
          <button
            onClick={() => update({ ...annotation, material: undefined })}
          >
            Reset texture
          </button>
        </details>
      )}
      {annotation.type === "fixture" && (
        <label>
          Association
          <select value={link} onChange={(e) => setLink(e.target.value)}>
            <option value="">Unassigned / virtual</option>
            {fixtures.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <button className="danger" onClick={remove}>
        Delete
      </button>
    </section>
  );
}
