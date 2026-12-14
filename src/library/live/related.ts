/**
 * Related tracks: relationships come only from library data (metadata, tags, BPM/key analysis). Nothing is inferred by an external
 * service, and no relationship is invented — a criterion with no data on either side simply does not match. The event gate is still applied.
 */
import type { TrackInfo } from "../../core/engine/types";
import { bpmNear } from "../query/evaluate";
import { effectiveEnergy, type EventEnv } from "../events/pools";
import { makeEvaluator } from "../events/eligibility";
import type { EventDoc } from "../events/types";
import { harmonic } from "../../setstudio/scoring";
import type { TagCategory } from "../TrackIntelligenceStore";

export type Relation = "energy" | "bpm" | "key" | "genre" | "mood" | "decade" | "audience" | "purpose" | "artist" | "version";
export const RELATIONS: { id: Relation; label: string }[] = [
  { id: "energy", label: "Similar energy" }, { id: "bpm", label: "Compatible BPM" }, { id: "key", label: "Compatible key" }, { id: "genre", label: "Same genre" }, { id: "mood", label: "Similar mood" },
  { id: "decade", label: "Same decade" }, { id: "audience", label: "Similar audience suitability" }, { id: "purpose", label: "Similar performance purpose" }, { id: "artist", label: "Same artist" }, { id: "version", label: "Alternative version" },
];
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/\(.*?\)|\[.*?\]/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export interface RelatedHit { track: TrackInfo; matched: Relation[]; notes: string[] }
export interface RelatedOptions { relations: Relation[]; energyBand: number; bpmTolerancePct: number; halfDouble: boolean; limit: number; event: EventDoc | null; stageFamilyOnly?: boolean }
export const defaultRelatedOptions = (): RelatedOptions => ({ relations: ["energy", "bpm", "key"], energyBand: 1, bpmTolerancePct: 6, halfDouble: true, limit: 50, event: null });

/** Tracks matching ALL selected relations (an AND, so combining filters narrows the list). */
export function relatedTracks(seed: TrackInfo, env: EventEnv, tagInfo: (id: string) => { category: TagCategory; name: string } | undefined, o: RelatedOptions): { hits: RelatedHit[]; unsupported: Relation[]; hidden: number } {
  const rec = env.intel(seed.ref), se = effectiveEnergy(seed, rec), unsupported: Relation[] = [];
  const tagsBy = (r: { tagIds: string[] } | undefined, cats: TagCategory[]) => new Set((r?.tagIds ?? []).map((id) => tagInfo(id)).filter((t) => t && cats.includes(t.category)).map((t) => t!.name.toLowerCase()));
  const seedMood = tagsBy(rec, ["mood"]), seedAud = tagsBy(rec, ["audience"]), seedPurpose = tagsBy(rec, ["set", "occasion", "characteristic"]);
  const need = (r: Relation, ok: boolean) => { if (o.relations.includes(r) && !ok) unsupported.push(r); };
  need("energy", se != null); need("bpm", !!seed.bpm); need("key", !!(seed.camelot ?? seed.key)); need("genre", !!(rec?.genre ?? seed.genre)); need("mood", seedMood.size > 0); need("decade", !!(rec?.year ?? seed.year)); need("audience", seedAud.size > 0); need("purpose", seedPurpose.size > 0); need("artist", !!seed.artist);
  const gate = o.event ? makeEvaluator(o.event, env.ctx, o.stageFamilyOnly ? { familyOnly: true, excluded: [] } : null) : null;
  const dec = (y: number | null | undefined) => (y ? Math.floor(y / 10) : null);
  const hits: RelatedHit[] = []; let hidden = 0;
  if (unsupported.length) return { hits, unsupported, hidden };      // a relation the seed has no data for is reported, never faked
  const seedTitle = norm(seed.title), seedArtist = norm(seed.artist);
  for (const t of env.tracks) {
    if (t.ref === seed.ref) continue;
    const r = env.intel(t.ref), matched: Relation[] = [], notes: string[] = []; let ok = true;
    for (const rel of o.relations) {
      let m = false, note = "";
      switch (rel) {
        case "energy": { const e = effectiveEnergy(t, r); m = e != null && se != null && Math.abs(e - se) <= o.energyBand; note = `Energy ${e}`; break; }
        case "bpm": m = !!t.bpm && !!seed.bpm && bpmNear(t.bpm, { bpm: seed.bpm, tolerance: o.bpmTolerancePct, percent: true, halfDouble: o.halfDouble }); note = `${t.bpm} BPM`; break;
        case "key": { const k = harmonic(seed.camelot ?? seed.key, t.camelot ?? t.key); m = !!k && k.score >= 0.85; note = k?.label ?? ""; break; }
        case "genre": m = !!norm(r?.genre ?? t.genre) && norm(r?.genre ?? t.genre) === norm(rec?.genre ?? seed.genre); note = `Genre ${r?.genre ?? t.genre}`; break;
        case "mood": { const x = tagsBy(r, ["mood"]); m = [...x].some((n) => seedMood.has(n)); note = `Mood: ${[...x].filter((n) => seedMood.has(n)).join(", ")}`; break; }
        case "decade": { const d = dec(r?.year ?? t.year); m = d != null && d === dec(rec?.year ?? seed.year); note = `${d}0s`; break; }
        case "audience": { const x = tagsBy(r, ["audience"]); m = [...x].some((n) => seedAud.has(n)); note = `Audience: ${[...x].filter((n) => seedAud.has(n)).join(", ")}`; break; }
        case "purpose": { const x = tagsBy(r, ["set", "occasion", "characteristic"]); m = [...x].some((n) => seedPurpose.has(n)); note = `Purpose: ${[...x].filter((n) => seedPurpose.has(n)).join(", ")}`; break; }
        case "artist": m = !!norm(t.artist) && norm(t.artist) === seedArtist; note = "Same artist"; break;
        case "version": m = !!seedTitle && norm(t.title) === seedTitle && norm(t.artist) === seedArtist; note = r?.trackVersion ? `Version: ${r.trackVersion}` : "Same title and artist"; break;
      }
      if (!m) { ok = false; break; } matched.push(rel); notes.push(note);
    }
    if (!ok) continue;
    if (gate && gate(t, r).length) { hidden++; continue; }                      // restrictions still apply; counted so the UI can say so
    if (!gate && t.unavailableReason) { hidden++; continue; }
    hits.push({ track: t, matched, notes });
  }
  hits.sort((a, b) => (a.track.title ?? "").localeCompare(b.track.title ?? "") || (a.track.ref < b.track.ref ? -1 : 1));
  return { hits: hits.slice(0, o.limit), unsupported, hidden };
}
