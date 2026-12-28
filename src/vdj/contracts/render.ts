/**
 * VDJ Studio render-state contract (V1.2C). Pure data + validation, no DOM/Electron/Three types, so the operator preview,
 * a future sandboxed audience renderer (V2) and the tests share it. A renderer receives the *entire* state each frame:
 * it never reads app state, files, devices or the network, and it never interprets arbitrary code.
 *
 * Versioning: `version` is the wire version. A receiver rejects any other major version (no best-effort parsing).
 * Newer-minor additions must be optional fields; unknown fields are ignored on read and dropped on re-serialise.
 */
import { MAX_AUDIO_FRAME_BYTES, validateVisualAudioFrame, type VisualAudioFrame } from "./audioFrame";
import { validatePalette } from "../palette/palette";
import { validateMappings } from "../presets/mappings";
import { TIMING_MODES, type Mapping, type TimingMode } from "../presets/types";

export const RENDER_CONTRACT_VERSION = 1;
export const MAX_RENDER_STATE_BYTES = 12288;
export const MAX_COMMAND_BYTES = 2048;
export const MAX_PARAMS = 224; // resolved (flat, runtime) parameter count: the SUM of the per-section persistence capacities in presets/library.ts (visual 64 + camera 48 + evolution 48 + organic 32 + global 16 + response 16); the render-state byte cap below is unchanged
export const MAX_ID_LEN = 64;

export type QualityLevelId = "minimal" | "low" | "standard" | "high";
export const QUALITY_LEVEL_IDS: readonly QualityLevelId[] = ["minimal", "low", "standard", "high"];

export interface RenderQuality {
  level: QualityLevelId;
  width: number;
  height: number;
  /** Target frame rate for the render loop. */
  fps: number;
  /** 0..1 scale applied to particle / geometry counts. */
  detail: number;
}

export interface RenderSafety {
  policyVersion: number;
  mode: "normal" | "idle" | "blackout";
  /** Final capped values (already resolved by the main-side policy; a renderer must still clamp to these). */
  brightness: number;
  intensity: number;
  motion: number;
  beatPulse: number;
  colourCyclesPerSec: number;
  meanLuminance: number;
  maxFlashesPerSecond: number;
  minFlashSpacingMs: number;
  maxLuminanceSlewPerSec: number;
}

/** Production-preset look (optional field of RenderState; added without a version bump because receivers ignore unknown fields). */
export interface RenderLook {
  variation: string;
  /** Shader variant index within the preset. */
  variant: number;
  palette: { id: string; stops: { pos: number; color: string }[]; background: string };
  timing: TimingMode;
  reactivityId: string;
  mappings: Mapping[];
}

export interface RenderState {
  version: typeof RENDER_CONTRACT_VERSION;
  /** Identifies one engine/renderer session. A change means "everything before is invalid". */
  session: string;
  /** Increments whenever scene, palette, seed, quality or safety changes (a renderer may rebuild). */
  rev: number;
  /** Increments every state message. Receivers drop seq <= last. */
  seq: number;
  /** Sender monotonic ms (its own clock; see clock sync). */
  t: number;
  sceneId: string;
  seed: number;
  /** Animation clock in seconds, supplied so every renderer shows the same phase. Bounded step enforced on the receiver. */
  animT: number;
  /** Optional: an audio frame. Absent/stale → the scene idles (it does not invent audio). */
  audio: VisualAudioFrame | null;
  /** Scene parameters, 0..1 unless the scene's schema says otherwise. */
  params: Record<string, number>;
  palette: { hue: number; saturation: number; lightness: number };
  quality: RenderQuality;
  safety: RenderSafety;
  blackout: boolean;
  /** Operator's temporary manual camera move (preview drag / wheel / keys); absent = automatic path. Mirrored on the audience output. */
  cam?: { az: number; el: number; px: number; py: number; zoom: number };
  look?: RenderLook | null;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const idOk = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= MAX_ID_LEN && /^[A-Za-z0-9._:-]+$/.test(x);

export type RenderValidation = { ok: true; state: RenderState } | { ok: false; error: string };

export function validateRenderState(x: unknown): RenderValidation {
  if (!isObj(x)) return { ok: false, error: "not an object" };
  if (x.version !== RENDER_CONTRACT_VERSION) return { ok: false, error: "unsupported version" };
  let size = 0;
  try { size = JSON.stringify(x).length; } catch { return { ok: false, error: "not serialisable" }; }
  if (size > MAX_RENDER_STATE_BYTES) return { ok: false, error: "state too large" };
  if (!idOk(x.session)) return { ok: false, error: "bad session" };
  if (!idOk(x.sceneId)) return { ok: false, error: "bad sceneId" };
  for (const k of ["rev", "seq"] as const) if (!Number.isInteger(x[k]) || (x[k] as number) < 0) return { ok: false, error: `bad ${k}` };
  for (const k of ["t", "seed", "animT"] as const) if (!fin(x[k])) return { ok: false, error: `bad ${k}` };
  if (typeof x.blackout !== "boolean") return { ok: false, error: "bad blackout" };

  let audio: VisualAudioFrame | null = null;
  if (x.audio !== null && x.audio !== undefined) {
    if (JSON.stringify(x.audio).length > MAX_AUDIO_FRAME_BYTES) return { ok: false, error: "audio frame too large" };
    const a = validateVisualAudioFrame(x.audio);
    if (!a.ok) return { ok: false, error: `audio: ${a.error}` };
    audio = a.frame;
  }

  if (!isObj(x.params)) return { ok: false, error: "bad params" };
  const keys = Object.keys(x.params);
  if (keys.length > MAX_PARAMS) return { ok: false, error: "too many params" };
  const params: Record<string, number> = {};
  for (const k of keys) {
    const v = (x.params as Record<string, unknown>)[k];
    if (!idOk(k) || !fin(v)) return { ok: false, error: `bad param ${k}` };
    params[k] = Math.max(-1e6, Math.min(1e6, v));
  }

  const p = x.palette;
  if (!isObj(p) || !fin(p.hue) || !fin(p.saturation) || !fin(p.lightness)) return { ok: false, error: "bad palette" };
  const q = x.quality;
  if (!isObj(q) || !QUALITY_LEVEL_IDS.includes(q.level as QualityLevelId) || !fin(q.width) || !fin(q.height) || !fin(q.fps) || !fin(q.detail)) return { ok: false, error: "bad quality" };
  if (q.width < 16 || q.width > 7680 || q.height < 16 || q.height > 4320 || q.fps < 1 || q.fps > 240) return { ok: false, error: "quality out of range" };
  const s = x.safety;
  if (!isObj(s) || !fin(s.policyVersion) || !["normal", "idle", "blackout"].includes(s.mode as string)) return { ok: false, error: "bad safety" };
  for (const k of ["brightness", "intensity", "motion", "beatPulse", "colourCyclesPerSec", "meanLuminance", "maxFlashesPerSecond", "minFlashSpacingMs", "maxLuminanceSlewPerSec"] as const) {
    if (!fin(s[k]) || (s[k] as number) < 0) return { ok: false, error: `bad safety.${k}` };
  }
  let cam: { az: number; el: number; px: number; py: number; zoom: number } | undefined;
  if (x.cam !== undefined) {
    const c = x.cam;
    if (!isObj(c) || !(["az", "el", "px", "py", "zoom"] as const).every((k) => fin(c[k]))) return { ok: false, error: "bad cam" };
    const cl = (v: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, v as number));
    cam = { az: cl(c.az, -1.1, 1.1), el: cl(c.el, -0.7, 0.7), px: cl(c.px, -2, 2), py: cl(c.py, -2, 2), zoom: cl(c.zoom, -0.7, 0.7) };
  }
  let look: RenderLook | null = null;
  if (x.look !== undefined && x.look !== null) {
    const l = x.look;
    if (!isObj(l) || !idOk(l.variation) || !Number.isInteger(l.variant) || (l.variant as number) < 0 || (l.variant as number) > 15) return { ok: false, error: "bad look" };
    if (!TIMING_MODES.includes(l.timing as TimingMode) || !idOk(l.reactivityId) || !isObj(l.palette)) return { ok: false, error: "bad look" };
    const pv = validatePalette({ id: l.palette.id, name: String(l.palette.id), owner: "factory", stops: l.palette.stops, background: l.palette.background });
    if (!pv.ok) return { ok: false, error: `look.palette: ${pv.error}` };
    look = { variation: l.variation, variant: l.variant as number, palette: { id: pv.palette.id, stops: pv.palette.stops, background: pv.palette.background }, timing: l.timing as TimingMode, reactivityId: l.reactivityId, mappings: validateMappings(l.mappings) };
  }
  return {
    ok: true,
    state: {
      look,
      ...(cam ? { cam } : {}),
      version: RENDER_CONTRACT_VERSION,
      session: x.session,
      rev: x.rev as number,
      seq: x.seq as number,
      t: x.t as number,
      sceneId: x.sceneId,
      seed: x.seed as number,
      animT: x.animT as number,
      audio,
      params,
      palette: { hue: p.hue, saturation: Math.max(0, Math.min(1, p.saturation)), lightness: Math.max(0, Math.min(1, p.lightness)) },
      quality: { level: q.level as QualityLevelId, width: Math.round(q.width), height: Math.round(q.height), fps: q.fps, detail: Math.max(0, Math.min(1, q.detail)) },
      safety: s as unknown as RenderSafety,
      blackout: x.blackout,
    },
  };
}

// ───────────────────────── control commands (reliable, ordered, acknowledged) ─────────────────────────

/** S01 audience output: how the picture is placed in the window, and which static test pattern (if any) is shown. */
export type FitMode = "fit" | "fill" | "stretch";
export const FIT_MODES: readonly FitMode[] = ["fit", "fill", "stretch"];
export type AspectId = "auto" | "16:9" | "16:10" | "4:3" | "21:9" | "1:1";
export const ASPECT_IDS: readonly AspectId[] = ["auto", "16:9", "16:10", "4:3", "21:9", "1:1"];
export type TestPatternId = "identify" | "grid" | "bars" | "gradient" | "frame";
export const TEST_PATTERN_IDS: readonly TestPatternId[] = ["identify", "grid", "bars", "gradient", "frame"];
export interface OutputTarget { width: number; height: number; fps: number; detail: number }

export type ControlCommand =
  | { type: "blackout" }
  | { type: "restore" }
  | { type: "setScene"; sceneId: string }
  | { type: "setQuality"; level: QualityLevelId }
  | { type: "setOutput"; fit: FitMode; aspect: AspectId; target: OutputTarget }
  | { type: "testPattern"; pattern: TestPatternId | null; label: string }
  | { type: "shutdown" };
export const CONTROL_TYPES = ["blackout", "restore", "setScene", "setQuality", "setOutput", "testPattern", "shutdown"] as const;

export interface ControlEnvelope {
  kind: "cmd";
  version: typeof RENDER_CONTRACT_VERSION;
  session: string;
  /** Strictly increasing per sender. */
  id: number;
  cmd: ControlCommand;
}
export interface AckEnvelope { kind: "ack"; session: string; id: number; ok: boolean; error?: string }

export function validateControl(x: unknown): { ok: true; env: ControlEnvelope } | { ok: false; error: string } {
  if (!isObj(x) || x.kind !== "cmd" || x.version !== RENDER_CONTRACT_VERSION) return { ok: false, error: "not a command" };
  if (JSON.stringify(x).length > MAX_COMMAND_BYTES) return { ok: false, error: "command too large" };
  if (!idOk(x.session) || !Number.isInteger(x.id) || (x.id as number) < 1) return { ok: false, error: "bad session or id" };
  const c = x.cmd;
  if (!isObj(c) || !(CONTROL_TYPES as readonly string[]).includes(c.type as string)) return { ok: false, error: "unknown command" };
  if (c.type === "setScene" && !idOk(c.sceneId)) return { ok: false, error: "bad sceneId" };
  if (c.type === "setQuality" && !QUALITY_LEVEL_IDS.includes(c.level as QualityLevelId)) return { ok: false, error: "bad quality level" };
  if (c.type === "setOutput") {
    const t = c.target;
    if (!FIT_MODES.includes(c.fit as FitMode) || !ASPECT_IDS.includes(c.aspect as AspectId) || !isObj(t) || !fin(t.width) || !fin(t.height) || !fin(t.fps) || !fin(t.detail)) return { ok: false, error: "bad output settings" };
    if (t.width < 160 || t.width > 3840 || t.height < 90 || t.height > 2160 || t.fps < 5 || t.fps > 120) return { ok: false, error: "output target out of range" };
    return { ok: true, env: { kind: "cmd", version: RENDER_CONTRACT_VERSION, session: x.session, id: x.id as number, cmd: { type: "setOutput", fit: c.fit as FitMode, aspect: c.aspect as AspectId, target: { width: Math.round(t.width), height: Math.round(t.height), fps: t.fps, detail: Math.max(0, Math.min(1, t.detail)) } } } };
  }
  if (c.type === "testPattern") {
    if (c.pattern !== null && !TEST_PATTERN_IDS.includes(c.pattern as TestPatternId)) return { ok: false, error: "bad test pattern" };
    const label = typeof c.label === "string" ? c.label.replace(/[^\p{L}\p{N} .:_\-/()×x]/gu, "").slice(0, 48) : "";
    return { ok: true, env: { kind: "cmd", version: RENDER_CONTRACT_VERSION, session: x.session, id: x.id as number, cmd: { type: "testPattern", pattern: c.pattern as TestPatternId | null, label } } };
  }
  const cmd: ControlCommand = c.type === "setScene" ? { type: "setScene", sceneId: c.sceneId as string } : c.type === "setQuality" ? { type: "setQuality", level: c.level as QualityLevelId } : ({ type: c.type } as ControlCommand);
  return { ok: true, env: { kind: "cmd", version: RENDER_CONTRACT_VERSION, session: x.session, id: x.id as number, cmd } };
}

// ───────────────────────── audience → operator status (S01) ─────────────────────────
/** Measured by the audience renderer and reported once a second over the same port. Nothing here is estimated. */
export const AUDIENCE_VIEWS = ["black", "live", "pattern", "failsafe", "recovering", "waiting"] as const;
export type AudienceView = (typeof AUDIENCE_VIEWS)[number];
export interface AudienceStats {
  kind: "astat";
  session: string;
  view: AudienceView;
  fps: number;
  p95Ms: number;
  /** Frames rendered / frames skipped by the frame-rate cap are not "dropped"; dropped = frames later than 2.2x the target interval. */
  frames: number;
  slowFrames: number;
  width: number;
  height: number;
  targetFps: number;
  contextLosses: number;
  rejected: number;
  lastSeq: number;
  /** Operator-global blackout seen in the last state (precedence). */
  globalBlackout: boolean;
  localBlackout: boolean;
  pattern: TestPatternId | null;
  /** First visible frame since the output was opened (ms since the page started); null until a visible frame was drawn. */
  firstFrameMs: number | null;
  /** Why the newest rejected message was refused ("" if none). */
  lastReject: string;
  /** Picture delay probe: the seq of the state drawn in the newest live frame (0 = none yet) and how long ago, on the audience's own clock, it was drawn. */
  drawnSeq: number;
  drawnAgeMs: number;
}
export function validateAudienceStats(x: unknown): AudienceStats | null {
  if (!isObj(x) || x.kind !== "astat" || !idOk(x.session) || !AUDIENCE_VIEWS.includes(x.view as AudienceView)) return null;
  for (const k of ["fps", "p95Ms", "frames", "slowFrames", "width", "height", "targetFps", "contextLosses", "rejected", "lastSeq"] as const) if (!fin(x[k])) return null;
  if (typeof x.globalBlackout !== "boolean" || typeof x.localBlackout !== "boolean") return null;
  if (x.pattern !== null && !TEST_PATTERN_IDS.includes(x.pattern as TestPatternId)) return null;
  if (x.firstFrameMs !== null && !fin(x.firstFrameMs)) return null;
  if (x.drawnSeq !== undefined && !fin(x.drawnSeq)) return null;
  if (x.drawnAgeMs !== undefined && !fin(x.drawnAgeMs)) return null;
  return { kind: "astat", session: x.session as string, view: x.view as AudienceView, fps: x.fps as number, p95Ms: x.p95Ms as number, frames: x.frames as number, slowFrames: x.slowFrames as number, width: x.width as number, height: x.height as number, targetFps: x.targetFps as number, contextLosses: x.contextLosses as number, rejected: x.rejected as number, lastSeq: x.lastSeq as number, globalBlackout: x.globalBlackout, localBlackout: x.localBlackout, pattern: x.pattern as TestPatternId | null, firstFrameMs: x.firstFrameMs as number | null, lastReject: typeof x.lastReject === "string" ? x.lastReject.slice(0, 80) : "", drawnSeq: typeof x.drawnSeq === "number" ? x.drawnSeq : 0, drawnAgeMs: typeof x.drawnAgeMs === "number" ? x.drawnAgeMs : 0 };
}
