/**
 * Shared event eligibility evaluator (reusable by Phase 6 live recommendations and Phase 7 Auto DJ).
 * MANDATORY rules decide eligibility. Nothing here is influenced by Smart Crate inclusion overrides, must-play status,
 * locks or manual selection: those can only make a track a *candidate*, never *eligible*. Unknown metadata fails a
 * mandatory requirement (an unreviewed track is not "probably fine").
 */
import type { TrackInfo } from "../../core/engine/types";
import type { TrackIntelligence } from "../TrackIntelligenceStore";
import { compile, rowOf, type QueryContext } from "../query/evaluate";
import type { DoNotPlay, EventDoc, Restrictions, Stage } from "./types";

export type ReasonCode = "family-unreviewed" | "family-unsuitable" | "content-unverified" | "content-explicit" | "excluded-track" | "excluded-artist" | "excluded-genre" | "do-not-play" | "unavailable" | "custom-rule" | "missing-track" | "analysis-required";
export interface Reason { code: ReasonCode; text: string }
const R = (code: ReasonCode, text: string): Reason => ({ code, text });
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export type Evaluator = (t: TrackInfo, rec: TrackIntelligence | undefined) => Reason[];

/** Effective restrictions for a stage: the event's, tightened (never loosened) by the stage. */
export function effectiveRestrictions(event: Pick<EventDoc, "restrictions">, stage?: { familyOnly: boolean; restrictions?: Stage["restrictions"] } | null): Restrictions {
  const r = event.restrictions;
  if (!stage) return r;
  return { ...r, familyApprovedOnly: r.familyApprovedOnly || stage.familyOnly, excludedArtists: [...new Set([...r.excludedArtists, ...(stage.restrictions?.excludedArtists ?? [])])], excludedGenres: [...new Set([...r.excludedGenres, ...(stage.restrictions?.excludedGenres ?? [])])] };
}

export function makeEvaluator(event: Pick<EventDoc, "restrictions" | "doNotPlay">, ctx: QueryContext, stage?: { familyOnly: boolean; excluded: string[]; restrictions?: Stage["restrictions"] } | null): Evaluator {
  const r = effectiveRestrictions(event, stage);
  const dnpTracks = new Set<string>(), dnpArtists = new Set<string>(), dnpGenres = new Set<string>();
  for (const d of event.doNotPlay) (d.kind === "track" ? dnpTracks : d.kind === "artist" ? dnpArtists : dnpGenres).add(d.kind === "track" ? d.value : norm(d.value));
  const exArtists = new Set(r.excludedArtists.map(norm)), exGenres = new Set(r.excludedGenres.map(norm));
  const custom = r.custom ? compile(r.custom, ctx) : null;
  return (t, rec) => {
    const out: Reason[] = [];
    const fam = rec?.familySuitability ?? "unreviewed";
    if (r.familyApprovedOnly && fam !== "approved") out.push(fam === "unsuitable" ? R("family-unsuitable", "Marked unsuitable for family events") : R("family-unreviewed", "Family suitability has not been approved"));
    const content = rec?.contentStatus ?? "unverified";
    if (r.excludeExplicit && content === "explicit") out.push(R("content-explicit", "Marked explicit"));
    else if (r.cleanOnly && content !== "clean") out.push(content === "explicit" ? R("content-explicit", "Marked explicit") : R("content-unverified", "Content is not verified clean"));
    if (r.excludeUnavailable && t.unavailableReason) out.push(R("unavailable", "File is unavailable"));
    const artist = norm(t.artist), genre = norm(rec?.genre ?? t.genre);
    if (artist && exArtists.has(artist)) out.push(R("excluded-artist", `Artist “${t.artist}” is excluded for this event`));
    if (genre && exGenres.has(genre)) out.push(R("excluded-genre", `Genre “${rec?.genre ?? t.genre}” is excluded for this event`));
    if (dnpTracks.has(t.ref)) out.push(R("do-not-play", "On the do-not-play list"));
    if (artist && dnpArtists.has(artist)) out.push(R("do-not-play", `Artist “${t.artist}” is on the do-not-play list`));
    if (genre && dnpGenres.has(genre)) out.push(R("do-not-play", `Genre “${rec?.genre ?? t.genre}” is on the do-not-play list`));
    if (custom && !custom(rowOf(t, ctx))) out.push(R("custom-rule", "Does not meet this event’s custom restriction"));
    if (stage?.restrictions?.requireBpm && !(Number(t.bpm) > 0)) out.push(R("analysis-required", "This stage requires analysed BPM"));
    if (stage?.restrictions?.requireKey && !(t.camelot || t.key)) out.push(R("analysis-required", "This stage requires analysed key"));
    return out;
  };
}

/** Do-not-play entries that name a specific track, artist or genre that a must-play track belongs to. */
export function mustPlayConflicts(event: Pick<EventDoc, "mustPlay" | "doNotPlay">, byRef: (ref: string) => TrackInfo | null, genreOf: (ref: string) => string | null): { mustPlayId: string; ref: string; dnp: DoNotPlay }[] {
  const out: { mustPlayId: string; ref: string; dnp: DoNotPlay }[] = [];
  for (const m of event.mustPlay) {
    const t = byRef(m.ref), g = norm(genreOf(m.ref));
    for (const d of event.doNotPlay) if ((d.kind === "track" && d.value === m.ref) || (d.kind === "artist" && t && norm(t.artist) === norm(d.value)) || (d.kind === "genre" && g && g === norm(d.value))) out.push({ mustPlayId: m.id, ref: m.ref, dnp: d });
  }
  return out;
}
