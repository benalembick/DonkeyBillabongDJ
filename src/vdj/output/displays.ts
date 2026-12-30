/**
 * Audience output (S01): display model, output profiles and picture geometry. Pure functions — no Electron, DOM or Three types — so the
 * operator UI, the Electron main process (which feeds it `screen` data) and the tests share one set of rules.
 *
 * Honesty rule: Electron/the OS report a display's size, scale, position, refresh rate and (often) a label. They do NOT reliably say whether it
 * is a monitor, a television or a projector, so nothing here claims to know. `kind` is only ever "internal" / "external" (from `display.internal`
 * where the platform provides it) or "unknown".
 */
import { ASPECT_IDS, FIT_MODES, type AspectId, type FitMode, type OutputTarget } from "../contracts/render";

export interface DisplayInfo {
  id: number;
  /** Operating-system label (may be empty or generic, e.g. "Generic PnP Monitor"). */
  label: string;
  /** Position and size in DIP (device-independent pixels), virtual-desktop coordinates. */
  x: number; y: number; width: number; height: number;
  scaleFactor: number;
  /** Physical pixels = DIP size × scale factor. */
  pixelWidth: number; pixelHeight: number;
  primary: boolean;
  kind: "internal" | "external" | "unknown";
  /** Reported refresh rate in Hz, or null when the OS does not report one. */
  refreshRate: number | null;
  rotation: number;
}

/** What Electron's `screen.getAllDisplays()` entries look like (the subset used). */
export interface RawDisplay {
  id: number; label?: string; bounds: { x: number; y: number; width: number; height: number }; scaleFactor: number; rotation?: number; internal?: boolean; displayFrequency?: number;
}

export function normaliseDisplays(raw: readonly RawDisplay[], primaryId: number | null): DisplayInfo[] {
  const out: DisplayInfo[] = [];
  for (const d of raw) {
    if (!d || !Number.isFinite(d.id) || !d.bounds || !(d.bounds.width > 0) || !(d.bounds.height > 0)) continue;
    const sf = Number.isFinite(d.scaleFactor) && d.scaleFactor > 0 ? d.scaleFactor : 1;
    out.push({
      id: d.id, label: typeof d.label === "string" ? d.label.trim().slice(0, 80) : "",
      x: Math.round(d.bounds.x), y: Math.round(d.bounds.y), width: Math.round(d.bounds.width), height: Math.round(d.bounds.height),
      scaleFactor: sf, pixelWidth: Math.round(d.bounds.width * sf), pixelHeight: Math.round(d.bounds.height * sf),
      primary: d.id === primaryId, kind: d.internal === true ? "internal" : d.internal === false ? "external" : "unknown",
      refreshRate: Number.isFinite(d.displayFrequency) && (d.displayFrequency as number) > 0 ? Math.round(d.displayFrequency as number) : null,
      rotation: Number.isFinite(d.rotation) ? (d.rotation as number) : 0,
    });
  }
  // Stable order for the operator: primary first, then left-to-right, top-to-bottom, then id.
  return out.sort((a, b) => Number(b.primary) - Number(a.primary) || a.x - b.x || a.y - b.y || a.id - b.id);
}

/** Short operator-facing name, e.g. "Display 2 – DELL U2720Q · 3840×2160 @ 150 % (external)". Numbering follows the list order. */
export function describeDisplay(d: DisplayInfo, index: number): string {
  const name = d.label ? ` – ${d.label}` : "";
  const scale = d.scaleFactor !== 1 ? ` @ ${Math.round(d.scaleFactor * 100)} %` : "";
  const hz = d.refreshRate ? ` ${d.refreshRate} Hz` : "";
  const role = d.primary ? "primary" : d.kind === "unknown" ? "secondary" : d.kind;
  return `Display ${index + 1}${name} · ${d.pixelWidth}×${d.pixelHeight}${scale}${hz} (${role})`;
}

// ───────────────────────── persisted output preferences ─────────────────────────
export type OutputMode = "fullscreen" | "windowed";
export const OUTPUT_MODES: readonly OutputMode[] = ["fullscreen", "windowed"];
export type AudienceProfileId = "low" | "standard" | "enhanced" | "automatic";
export const AUDIENCE_PROFILE_IDS: readonly AudienceProfileId[] = ["low", "standard", "enhanced", "automatic"];
/** "auto" lowers the operator preview while the audience output is live (the preview is the cheaper thing to degrade). */
export type PreviewQualityId = "auto" | "minimal" | "low" | "standard" | "high";
export const PREVIEW_QUALITY_IDS: readonly PreviewQualityId[] = ["auto", "minimal", "low", "standard", "high"];

export interface OutputSettings {
  /** Preferred audience display. null = none chosen yet (output cannot start; it never defaults to the primary screen). */
  displayId: number | null;
  displayLabel: string;
  /** Last known pixel size of that display, used as a fallback match if the OS renumbers displays. */
  displayWidth: number; displayHeight: number;
  mode: OutputMode;
  fit: FitMode;
  aspect: AspectId;
  profile: AudienceProfileId;
  previewQuality: PreviewQualityId;
}
export const DEFAULT_OUTPUT: OutputSettings = { displayId: null, displayLabel: "", displayWidth: 0, displayHeight: 0, mode: "fullscreen", fit: "fit", aspect: "auto", profile: "standard", previewQuality: "auto" };

export function parseOutputSettings(x: unknown): OutputSettings {
  const o = typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {};
  const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
  return {
    displayId: typeof o.displayId === "number" && Number.isInteger(o.displayId) && o.displayId >= 0 ? o.displayId : null,
    displayLabel: typeof o.displayLabel === "string" ? o.displayLabel.slice(0, 80) : "",
    displayWidth: num(o.displayWidth, 0, 16384, 0), displayHeight: num(o.displayHeight, 0, 16384, 0),
    mode: pick(o.mode, OUTPUT_MODES, DEFAULT_OUTPUT.mode), fit: pick(o.fit, FIT_MODES, DEFAULT_OUTPUT.fit), aspect: pick(o.aspect, ASPECT_IDS, DEFAULT_OUTPUT.aspect),
    profile: pick(o.profile, AUDIENCE_PROFILE_IDS, DEFAULT_OUTPUT.profile), previewQuality: pick(o.previewQuality, PREVIEW_QUALITY_IDS, DEFAULT_OUTPUT.previewQuality),
  };
}

/** Find the preferred display among the connected ones. Never falls back to another display: a missing display means "unavailable". */
export function findPreferred(s: OutputSettings, displays: readonly DisplayInfo[]): { state: "available"; display: DisplayInfo; viaFallback: boolean } | { state: "unavailable"; reason: string } {
  if (s.displayId === null) return { state: "unavailable", reason: "No audience display has been chosen." };
  const byId = displays.find((d) => d.id === s.displayId);
  if (byId) return { state: "available", display: byId, viaFallback: false };
  // The OS may renumber displays after a re-plug; accept only an unambiguous match on label + pixel size, and say so.
  if (s.displayLabel && s.displayWidth > 0) {
    const m = displays.filter((d) => !d.primary && d.label === s.displayLabel && d.pixelWidth === s.displayWidth && d.pixelHeight === s.displayHeight);
    if (m.length === 1) return { state: "available", display: m[0], viaFallback: true };
  }
  return { state: "unavailable", reason: `The audience display${s.displayLabel ? ` “${s.displayLabel}”` : ""} is not connected.` };
}

// ───────────────────────── output profiles (performance targets, not guarantees) ─────────────────────────
export interface AudienceProfile { id: AudienceProfileId; label: string; width: number; height: number; fps: number; detail: number; note: string }
export const AUDIENCE_PROFILES: Readonly<Record<AudienceProfileId, AudienceProfile>> = Object.freeze({
  low: { id: "low", label: "Low", width: 1280, height: 720, fps: 30, detail: 0.6, note: "1280 × 720 at 30 FPS" },
  standard: { id: "standard", label: "Standard", width: 1920, height: 1080, fps: 30, detail: 0.85, note: "1920 × 1080 at 30 FPS" },
  enhanced: { id: "enhanced", label: "Enhanced", width: 1920, height: 1080, fps: 60, detail: 1, note: "1920 × 1080 at 60 FPS" },
  automatic: { id: "automatic", label: "Automatic", width: 1920, height: 1080, fps: 30, detail: 0.85, note: "starts at Standard; steps between Low, Standard and Enhanced from measured frame times and audio health" },
});
/** The ladder Automatic moves along (never above Enhanced: 4K is outside S01). */
export const AUTOMATIC_LADDER: readonly Exclude<AudienceProfileId, "automatic">[] = ["low", "standard", "enhanced"];

/**
 * The render size actually used: the profile's pixel budget at the chosen aspect ratio ("auto" = the profile's own 16:9), never larger than the
 * display's physical pixels (no wasted upscaling). The picture is RENDERED at this aspect so the composition and camera are correct; Fit/Fill/Stretch
 * then only decide how it is placed in the window.
 */
export function effectiveTarget(p: AudienceProfile, display: DisplayInfo | null, aspect: AspectId = "auto"): OutputTarget {
  const ar = aspect === "auto" ? p.width / p.height : aspectValue(aspect, p.width, p.height);
  // Same pixel budget as the profile box, reshaped to the aspect and fitted inside the profile's bounding box.
  let w = p.width, h = Math.round(w / ar);
  if (h > p.height) { h = p.height; w = Math.round(h * ar); }
  if (display && (display.pixelWidth < w || display.pixelHeight < h)) {
    const k = Math.min(display.pixelWidth / w, display.pixelHeight / h);
    w = Math.round(w * k); h = Math.round(h * k);
  }
  w = Math.max(160, w - (w % 2)); h = Math.max(90, h - (h % 2));
  return { width: w, height: h, fps: p.fps, detail: p.detail };
}

// ───────────────────────── picture geometry ─────────────────────────
export function aspectValue(a: AspectId, sourceW: number, sourceH: number): number {
  if (a === "auto") return sourceW / Math.max(1, sourceH);
  const [w, h] = a.split(":").map(Number);
  return w / h;
}
export interface Placement { left: number; top: number; width: number; height: number }
/**
 * Where the rendered picture sits inside a window of `winW × winH`.
 *  fit     – whole picture visible, black bars where the aspect differs;
 *  fill    – picture covers the window, edges cropped;
 *  stretch – picture is distorted to the window.
 * The picture has already been rendered at the chosen aspect ratio (see effectiveTarget), so only its own ratio matters here.
 */
export function placePicture(winW: number, winH: number, srcW: number, srcH: number, fit: FitMode): Placement {
  if (!(winW > 0) || !(winH > 0)) return { left: 0, top: 0, width: 0, height: 0 };
  if (fit === "stretch") return { left: 0, top: 0, width: winW, height: winH };
  const ar = srcW / Math.max(1, srcH);
  const winAr = winW / winH;
  const useW = fit === "fit" ? winAr <= ar : winAr >= ar; // fit: limited by width when the window is relatively narrow; fill: the opposite
  const width = useW ? winW : winH * ar;
  const height = useW ? winW / ar : winH;
  return { left: (winW - width) / 2, top: (winH - height) / 2, width, height };
}
