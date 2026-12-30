/**
 * Virtual preview maths and saved preview configurations (Phase LS1B). Pure and renderer-independent: the 2D canvas and
 * the Virtual Stage both draw what `transformPaths` returns. Nothing here can reach DMX output.
 */
import { checkCapability, type CapabilityId } from "./capability";
import type { LaserPath, PatternEntry, GeometryStatus, Pt } from "./patterns";
import type { LaserFixtureProfile, ProfileRef } from "./profile";

export const PREVIEW_SCHEMA = 1;

export interface PreviewTransform {
  /** Degrees, any value; the preview rotates continuously when `spin` ≠ 0. */
  rotation: number;
  /** Degrees per second of preview-only rotation (0 = static). */
  spin: number;
  flipH: boolean;
  flipV: boolean;
  /** −1…1 across the preview's scan field. */
  posH: number;
  posV: number;
  /** 0.15…1.4 of the full field. */
  size: number;
  /** #rrggbb — a virtual colour; for fixture patterns only documented/provisional colours are offered. */
  colour: string;
}
export const DEFAULT_TRANSFORM: PreviewTransform = { rotation: 0, spin: 0, flipH: false, flipV: false, posH: 0, posV: 0, size: 0.8, colour: "#40ff70" };

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
export function sanitiseTransform(raw: unknown): PreviewTransform {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    rotation: num(r.rotation, -3600, 3600, 0),
    spin: num(r.spin, -720, 720, 0),
    flipH: r.flipH === true,
    flipV: r.flipV === true,
    posH: num(r.posH, -1, 1, 0),
    posV: num(r.posV, -1, 1, 0),
    size: num(r.size, 0.15, 1.4, 0.8),
    colour: typeof r.colour === "string" && /^#[0-9a-fA-F]{6}$/.test(r.colour) ? r.colour : DEFAULT_TRANSFORM.colour,
  };
}

/** Scale → flip → rotate → translate. `extraRotation` is the running preview spin (deg). */
export function transformPaths(paths: readonly LaserPath[], t: PreviewTransform, extraRotation = 0): LaserPath[] {
  const a = ((t.rotation + extraRotation) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return paths.map((p) => ({
    closed: p.closed,
    pts: p.pts.map(([x0, y0]): Pt => {
      let x = x0 * t.size;
      let y = y0 * t.size;
      if (t.flipH) x = -x;
      if (t.flipV) y = -y;
      const rx = x * c - y * s;
      const ry = x * s + y * c;
      return [rx + t.posH, ry + t.posV];
    }),
  }));
}

/** True when any point falls outside the ±1 field (the virtual envelope is approximate — this is a drawing aid only). */
export const exceedsField = (paths: readonly LaserPath[]): boolean => paths.some((p) => p.pts.some(([x, y]) => Math.abs(x) > 1 || Math.abs(y) > 1));

export type PreviewAccuracy = "illustrative" | "documented" | "verified" | "approximate";
export const ACCURACY_LABELS: Record<PreviewAccuracy, string> = {
  illustrative: "Illustrative — a software-generated graphic, not a fixture pattern",
  documented: "Based on documented fixture information only — geometry unknown",
  verified: "Based on verified fixture evidence",
  approximate: "Approximate reconstruction from an operator's observation",
};

export function accuracyOf(entry: PatternEntry, geometry: GeometryStatus): PreviewAccuracy {
  if (entry.source === "virtual") return "illustrative";
  if (geometry === "verified") return "verified";
  if (geometry === "observed") return "approximate";
  return "documented";
}

export interface PreviewControl {
  id: "rotation" | "flipH" | "flipV" | "position" | "size" | "colour";
  enabled: boolean;
  /** Why it is unavailable, or a note on what the preview means. */
  note: string;
}

const CAP: Record<PreviewControl["id"], CapabilityId> = { rotation: "rotation", flipH: "flipH", flipV: "flipV", position: "positionH", size: "size", colour: "colour" };

/** Which preview controls the selected fixture profile supports (virtual patterns are software graphics: all available). */
export function previewControls(entry: PatternEntry, profile: LaserFixtureProfile | null): PreviewControl[] {
  const ids = Object.keys(CAP) as PreviewControl["id"][];
  return ids.map((id) => {
    if (entry.source === "virtual" || !profile) return { id, enabled: true, note: "Software preview control — illustrative" };
    const c = checkCapability(profile.capabilities, CAP[id]);
    if (!c.ok) return { id, enabled: false, note: c.reason ?? "Not supported by this fixture profile" };
    const cap = profile.capabilities.find((x) => x.id === CAP[id])!;
    return { id, enabled: true, note: `${cap.status === "verified" ? "Verified" : "Not verified"} on this fixture — the preview is illustrative` };
  });
}

/** Colours the preview offers for a fixture pattern: only what the profile documents (illustrative for anything else). */
export function previewColours(profile: LaserFixtureProfile | null): { id: string; label: string; hex: string; note: string }[] {
  if (!profile) return [];
  const colour = profile.capabilities.find((c) => c.id === "colour");
  if (!colour || colour.status === "unsupported") return [{ id: "single", label: "Single colour (not stated by the manual)", hex: "#40ff70", note: "Illustrative" }];
  const rgb = profile.selectedVariant === "RGB";
  return [
    { id: "red", label: "Red", hex: "#ff3030", note: "Documented (specification line)" },
    { id: "green", label: "Green", hex: "#30ff60", note: "Documented (specification line)" },
    ...(rgb ? [{ id: "blue", label: "Blue", hex: "#4070ff", note: "RGB variant selected — not stated in the specification line; unverified" }] : []),
  ];
}

/** A small SVG thumbnail (as a data URL) of the transformed paths — also used for "capture virtual thumbnail". */
export function thumbnailDataUrl(paths: readonly LaserPath[], colour = "#40ff70", size = 96): string {
  const f = (v: number) => (Math.round(v * 100) / 100).toString();
  const d = paths
    .map((p) => (p.pts.length ? `M${p.pts.map(([x, y]) => `${f(((x + 1) / 2) * size)} ${f(((1 - y) / 2) * size)}`).join("L")}${p.closed ? "Z" : ""}` : ""))
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="#0b0d12"/><path d="${d}" fill="none" stroke="${colour}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** A saved virtual preview configuration (DocStore kind "laserpreview"). Not output; never transmitted. */
export interface SavedPreview {
  id: string;
  schema: typeof PREVIEW_SCHEMA;
  updatedAt: number;
  createdAt: number;
  name: string;
  patternId: string;
  /** The profile revision in force when it was saved (null for pure virtual previews). */
  profileRef: ProfileRef | null;
  transform: PreviewTransform;
  accuracy: PreviewAccuracy;
}

export function migratePreview(raw: unknown): SavedPreview {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.patternId !== "string") throw new Error("saved preview without id/pattern");
  const pr = r.profileRef as Partial<ProfileRef> | null | undefined;
  const acc = r.accuracy === "documented" || r.accuracy === "verified" || r.accuracy === "approximate" ? r.accuracy : "illustrative";
  return {
    id: r.id.slice(0, 64),
    schema: PREVIEW_SCHEMA,
    updatedAt: Number(r.updatedAt) || Date.now(),
    createdAt: Number(r.createdAt) || Date.now(),
    name: typeof r.name === "string" ? r.name.slice(0, 80) : "",
    patternId: r.patternId.slice(0, 160),
    profileRef: pr && typeof pr.id === "string" && Number.isInteger(pr.baseRevision) && Number.isInteger(pr.stateRevision) ? { id: pr.id, baseRevision: pr.baseRevision as number, stateRevision: pr.stateRevision as number } : null,
    transform: sanitiseTransform(r.transform),
    accuracy: acc,
  };
}
