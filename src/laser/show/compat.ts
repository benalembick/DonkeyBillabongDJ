/**
 * Show compatibility report (LS3A). Several INDEPENDENT axes — they never imply each other:
 *   creative compatibility (capabilities), references (effects/patterns/track/profile), timing limits, unresolved overlaps,
 *   and — separately — the outstanding operational acceptance requirements (assessment, authorisation, hardware acceptance).
 * A show that is compatible with a fixture capability profile does not establish physical safety.
 */
import { effectCompatibility, type CompatEnv } from "../effects/compat";
import { requiredParams, type ParamId } from "../effects/model";
import { profileRef, sameProfileRevision } from "../profile";
import type { ShowDoc } from "./model";
import { findOverlaps } from "./timeline";

export type ReportLevel = "ok" | "info" | "warn" | "block";
export interface ReportItem { axis: "creative" | "references" | "timing" | "overlaps" | "operation"; level: ReportLevel; text: string }
export interface ShowCompat {
  items: ReportItem[];
  requiredParams: ParamId[];
  supported: ParamId[];
  unsupported: ParamId[];
  virtualOnlyEffects: string[];
  /** Worst level per axis. */
  axes: Record<ReportItem["axis"], ReportLevel>;
  creativeLevel: "virtual-only" | "provisional" | "verified" | "incompatible" | "empty";
}
export interface ShowCompatEnv extends CompatEnv {
  /** Library lookup: the current revision of an effect (null = missing). */
  effectRevision: (effectId: string) => number | null;
  trackAvailable: boolean | null;
  /** Outstanding operational acceptance requirements (from the hardware readiness blockers) — reported, never resolved here. */
  operationBlockers: string[];
}
const RANK: Record<ReportLevel, number> = { ok: 0, info: 1, warn: 2, block: 3 };

export function showCompatibility(show: ShowDoc, env: ShowCompatEnv): ShowCompat {
  const items: ReportItem[] = [];
  const add = (axis: ReportItem["axis"], level: ReportLevel, text: string) => items.push({ axis, level, text });
  const req = new Set<ParamId>(); const unsup = new Set<ParamId>(); const sup = new Set<ParamId>(); const virt: string[] = [];
  const levels: string[] = [];
  const seen = new Set<string>();
  for (const c of show.clips) {
    const e = c.snapshot;
    const comp = effectCompatibility(e, env);
    for (const p of requiredParams(e)) req.add(p);
    for (const p of comp.params) { if (p.state === "unsupported") unsup.add(p.param); else sup.add(p.param); }
    levels.push(comp.level);
    if (comp.level === "virtual-only" && !virt.includes(e.name)) virt.push(e.name);
    if (seen.has(c.effectId)) continue;
    seen.add(c.effectId);
    if (comp.missingPattern) add("references", "warn", `"${e.name}": its base pattern no longer exists`);
    for (const m of comp.messages.filter((x) => /not supported/.test(x))) add("creative", "block", `"${e.name}": ${m}`);
    if (e.basePattern && !e.basePattern.startsWith("virtual/")) add("creative", "warn", `"${e.name}" uses a fixture pattern whose geometry is not verified — the preview is approximate`);
    const cur = env.effectRevision(c.effectId);
    if (cur === null) add("references", "info", `"${e.name}" is no longer in the effect library — this show keeps its own snapshot`);
    else if (cur > c.effectRevision) add("references", "info", `"${e.name}" has a newer version in the library (r${cur}); this show still uses r${c.effectRevision}`);
  }
  const creativeLevel: ShowCompat["creativeLevel"] = !show.clips.length ? "empty" : levels.includes("incompatible") ? "incompatible" : levels.includes("virtual-only") ? "virtual-only" : levels.every((l) => l === "verified") ? "verified" : "provisional";
  if (creativeLevel === "virtual-only") add("creative", "info", `Virtual-only effects: ${virt.join(", ")}`);
  if (creativeLevel === "provisional") add("creative", "info", "Uses capabilities that are not verified on this fixture");
  if (creativeLevel === "verified") add("creative", "ok", "Every capability used is verified on the selected profile (this is not a safety statement)");
  if (show.profileRef && env.profile && !sameProfileRevision(show.profileRef, profileRef(env.profile))) add("references", "warn", "The fixture profile changed since this show was checked — review it");
  if (!show.track) add("references", "info", "No track is associated — timing uses the show's own tempo");
  else {
    if (env.trackAvailable === false) add("references", "warn", "The associated track could not be found");
    if (!show.track.trackId) add("references", "warn", "The track's identity (content hash) is not recorded — a renamed or edited file cannot be recognised");
  }
  if (show.tempo.source === "manual-bpm" || show.tempo.source === "none") add("timing", "info", show.track ? "Tempo is a manual BPM, not a verified beat grid" : "Tempo is the show's own manual BPM");
  else add("timing", "ok", `Beat grid from ${show.tempo.source}`);
  add("timing", "info", "Constant tempo and 4/4 only — variable tempo, live deck transport and scratching are not supported yet");
  const ov = findOverlaps(show);
  if (ov.length) add("overlaps", "warn", `${ov.length} unresolved overlap(s) on a lane — the latest-starting clip wins and the other is covered`);
  else add("overlaps", "ok", "No overlapping clips");
  if (env.operationBlockers.length) for (const b of env.operationBlockers) add("operation", "block", `Operational acceptance: ${b}`);
  else add("operation", "info", "Physical operation still needs the operator's acceptance");
  const axes = { creative: "ok", references: "ok", timing: "ok", overlaps: "ok", operation: "ok" } as ShowCompat["axes"];
  for (const i of items) if (RANK[i.level] > RANK[axes[i.axis]]) axes[i.axis] = i.level;
  return { items, requiredParams: [...req], supported: [...sup].filter((p) => !unsup.has(p)), unsupported: [...unsup], virtualOnlyEffects: virt, axes, creativeLevel };
}
