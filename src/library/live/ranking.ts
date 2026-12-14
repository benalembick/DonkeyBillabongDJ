/**
 * Deterministic, explainable ranking. It only ever ranks tracks that already PASSED the mandatory event restrictions (see
 * `recommend.ts`): restrictions are eligibility, never weighted preferences.
 *
 * Missing evidence is not zero. A factor with no data is left out of both sides of the average, and the result is then pulled
 * toward neutral (50) in proportion to how little evidence there was, so a track with one glowing field cannot outrank a well-evidenced one.
 * `fit` is a RELATIVE suitability figure for ordering; it is not a probability that an audience will enjoy anything.
 */
import type { TrackInfo } from "../../core/engine/types";
import type { TrackIntelligence } from "../TrackIntelligenceStore";
import { bpmRelation, harmonic } from "../../setstudio/scoring";
import type { Stage } from "../events/types";
import { effectiveEnergy } from "../events/pools";
import { FACTORS, FACTOR_LABEL, type FactorId, type FactorScore, type Flags, type ProfileDef, type Recommendation, type Reference, type Weights } from "./types";

const w = (o: Partial<Weights>): Weights => Object.fromEntries(FACTORS.map((f) => [f, o[f] ?? 0])) as Weights;
export const PROFILES: ProfileDef[] = [
  { id: "balanced", name: "Balanced", description: "A little of everything: energy, stage, mixability, familiarity and danceability.", weights: w({ energy: 3, stage: 2, bpm: 2, key: 1.5, familiarity: 2, danceability: 2, singalong: 1, rating: 1, event: 1, request: 3, mustPlay: 3, unplayed: 2, genre: 1, decade: 0.5, mood: 0.5, purpose: 1 }) },
  { id: "smooth", name: "Smooth Mixing", description: "Prefers tracks that mix cleanly with the reference: BPM and key first.", weights: w({ bpm: 4, key: 4, energy: 2, stage: 1, familiarity: 0.5, unplayed: 1.5, request: 2, mustPlay: 2, event: 0.5 }) },
  { id: "energy", name: "Energy Progression", description: "Prefers tracks that match the energy the stage or action is steering toward.", weights: w({ energy: 5, stage: 3, bpm: 1, key: 1, danceability: 1, unplayed: 1.5, request: 2, mustPlay: 2, event: 0.5 }) },
  { id: "crowd", name: "Crowd Favourites", description: "Prefers well-known, danceable tracks you rate highly. Based on YOUR ratings, not audience history.", weights: w({ familiarity: 4, danceability: 3, rating: 2, singalong: 1.5, energy: 1.5, stage: 1, unplayed: 1.5, request: 3, mustPlay: 3, purpose: 2, event: 0.5 }) },
  { id: "singalong", name: "Sing-Along", description: "Prefers sing-along potential and familiarity.", weights: w({ singalong: 5, familiarity: 4, danceability: 1, energy: 1.5, stage: 1, unplayed: 1.5, request: 2, mustPlay: 2, purpose: 2 }) },
  { id: "explore", name: "Genre Exploration", description: "Prefers the genres and decades you chose, with lighter weight on familiarity.", weights: w({ genre: 4, decade: 3, mood: 1.5, energy: 2, stage: 1, bpm: 1, key: 1, unplayed: 2, request: 2, mustPlay: 2 }) },
  { id: "family", name: "Family Party", description: "Ranks family-approved, familiar, singable tracks higher. The family restriction itself is set on the event and is never relaxed here.", weights: w({ family: 3, familiarity: 3, singalong: 2, danceability: 2, energy: 2, stage: 1.5, unplayed: 1.5, request: 2.5, mustPlay: 3, purpose: 1 }) },
  { id: "closing", name: "Closing Anthems", description: "Prefers tracks tagged as closing/anthem songs, then familiar sing-alongs.", weights: w({ purpose: 5, singalong: 3, familiarity: 3, energy: 1.5, stage: 1, unplayed: 2, request: 2, mustPlay: 3 }) },
];
export const profileById = (id: string, custom?: Weights): ProfileDef => id === "custom" ? { id: "custom", name: "Custom", description: "Your own weights.", weights: custom ?? PROFILES[0]!.weights } : PROFILES.find((p) => p.id === id) ?? PROFILES[0]!;

export interface RankTarget { energy: number | null; /** where the target came from, for explanations */ energyBasis: string }
export interface RankInput {
  track: TrackInfo; rec: TrackIntelligence | undefined; weights: Weights; ref: Reference; target: RankTarget; stage: Stage | null;
  prefs: { genres: string[]; decades: string[]; mood: string; halfDouble: boolean };
  flags: Flags; requestPriority: 1 | 2 | 3 | null; tagNames: string[]; purposePattern: RegExp | null; inPool: "candidate" | "backup" | null;
}
const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const decadeOf = (y: number | null | undefined) => (y ? `${Math.floor(y / 10) * 10}s` : null);
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Score one eligible track. Pure and deterministic. */
export function scoreTrack(i: RankInput): Recommendation {
  const { track: t, rec, ref, stage, weights: W } = i;
  const f: FactorScore[] = [], reasons: string[] = [], limited: string[] = [];
  const add = (id: FactorId, score: number | null, note: string) => { if (W[id] > 0) f.push({ id, score: score == null ? null : clamp(score), weight: W[id], note }); };
  const energy = effectiveEnergy(t, rec);

  // energy: closeness to the target the action/stage is steering toward
  if (energy != null && i.target.energy != null) { const d = Math.abs(energy - i.target.energy); add("energy", 1 - d / 4, `Energy ${energy} vs target ${i.target.energy} (${i.target.energyBasis})`); if (d <= 1) reasons.push(`Energy ${energy} fits the target ${i.target.energy} (${i.target.energyBasis})`); }
  else { add("energy", null, energy == null ? "Energy is unclassified" : "No energy target"); if (energy == null) limited.push("Energy is unclassified"); }

  // stage: inside the stage's planned energy range
  if (stage && energy != null) { const inR = energy >= stage.energy.min && energy <= stage.energy.max; add("stage", inR ? 1 - Math.min(1, Math.abs(energy - stage.energy.target) / 5) * 0.3 : 0.25, inR ? `Energy ${energy} is inside “${stage.name}” (${stage.energy.min}–${stage.energy.max})` : `Energy ${energy} is outside “${stage.name}” (${stage.energy.min}–${stage.energy.max})`); if (inR) reasons.push(`Inside “${stage.name}” energy range ${stage.energy.min}–${stage.energy.max}`); }
  else add("stage", null, stage ? "Energy unknown" : "No stage");

  // tempo / key relative to the reference
  const b = ref.bpm && t.bpm ? bpmRelation(ref.bpm, t.bpm, i.prefs.halfDouble) : null;
  add("bpm", b ? b.score : null, b ? b.label : ref.bpm ? "Track BPM unknown" : "No reference BPM");
  if (b && b.score >= 0.8) reasons.push(b.ratio === 1 ? `Compatible with the reference BPM (${b.label})` : `${b.label} relationship with the reference`);
  if (!t.bpm) limited.push("BPM is unknown");
  const k = ref.key && (t.camelot ?? t.key) ? harmonic(ref.key, t.camelot ?? t.key) : null;
  add("key", k ? k.score : null, k ? k.label : "Key unknown");
  if (k && k.score >= 0.85) reasons.push(`Harmonic compatibility: ${k.label}`);
  if (!(t.camelot ?? t.key)) limited.push("Key is unknown");

  const scale = (id: FactorId, v: number | null | undefined, label: string, word: string) => {
    if (v == null) { add(id, null, `${label} is unrated`); if (W[id] > 0) limited.push(`${label} is unrated`); return; }
    add(id, (v - 1) / 9, `${label} ${v}/10`); if (v >= 8) reasons.push(`${word} ${v}/10 (your rating)`);
  };
  scale("familiarity", rec?.familiarity, "Familiarity", "High familiarity"); scale("danceability", rec?.danceability, "Danceability", "High danceability"); scale("singalong", rec?.singalong, "Sing-along", "High sing-along potential");

  // preferences: only scored when the event/stage actually states one (no stated preference = not applicable, not a penalty)
  const g = norm(rec?.genre ?? t.genre ?? "");
  if (i.prefs.genres.length) { if (g) { const hit = i.prefs.genres.some((x) => norm(x) === g); add("genre", hit ? 1 : 0.2, hit ? `Genre ${rec?.genre ?? t.genre} is preferred` : `Genre ${rec?.genre ?? t.genre} is not a preferred genre`); if (hit) reasons.push(`Preferred genre: ${rec?.genre ?? t.genre}`); } else { add("genre", null, "Genre is unknown"); limited.push("Genre is unknown"); } } else add("genre", null, "No genre preference");
  const d = decadeOf(rec?.year ?? t.year);
  if (i.prefs.decades.length) { if (d) { const hit = i.prefs.decades.includes(d); add("decade", hit ? 1 : 0.2, hit ? `${d} is preferred` : `${d} is not a preferred decade`); if (hit) reasons.push(`Preferred decade: ${d}`); } else { add("decade", null, "Release year is unknown"); limited.push("Release year is unknown"); } } else add("decade", null, "No decade preference");
  if (i.prefs.mood) { const m = norm(i.prefs.mood); const hit = i.tagNames.some((n) => { const x = norm(n); return x && (m.includes(x) || x.includes(m)); }); add("mood", hit ? 1 : null, hit ? `Tagged to match the stage mood “${i.prefs.mood}”` : "No mood tag"); if (hit) reasons.push(`Tagged for the stage mood “${i.prefs.mood}”`); } else add("mood", null, "No mood preference");

  if (t.rating != null && t.rating > 0) { add("rating", t.rating / 5, `Rated ${t.rating}/5`); if (t.rating >= 4) reasons.push(`You rated it ${t.rating}/5`); } else add("rating", null, "Unrated");
  add("event", i.inPool === "candidate" ? 1 : i.inPool === "backup" ? 0.5 : null, i.inPool === "candidate" ? "In a candidate pool for this event" : i.inPool === "backup" ? "In the event’s backup pool" : "Not in an event pool");
  if (i.inPool === "backup") reasons.push("Included in the event’s backup music pool"); else if (i.inPool === "candidate") reasons.push("In one of this event’s candidate pools");
  add("request", i.requestPriority ? (4 - i.requestPriority) / 3 * 0.5 + 0.5 : null, i.requestPriority ? `Audience request, priority ${i.requestPriority}` : "Not requested");
  if (i.requestPriority) reasons.push("Matches an audience request");
  add("mustPlay", i.flags.mustPlay ? 1 : null, i.flags.mustPlay ? "Outstanding must-play" : "Not a must-play"); if (i.flags.mustPlay) reasons.push("Outstanding must-play track");
  add("unplayed", i.flags.played ? 0 : 1, i.flags.played ? "Already played this session" : "Not yet played"); if (!i.flags.played) reasons.push("Not yet played this session"); else reasons.push("Already played this session");
  const fam = rec?.familySuitability ?? "unreviewed";
  add("family", fam === "approved" ? 1 : fam === "unsuitable" ? 0 : null, fam === "approved" ? "Family-approved" : fam === "unsuitable" ? "Marked unsuitable for family events" : "Family suitability unreviewed"); if (fam === "approved" && W.family > 0) reasons.push("Marked family-approved");
  if (i.purposePattern) { const hit = i.tagNames.find((n) => i.purposePattern!.test(n)); add("purpose", hit ? 1 : null, hit ? `Tagged “${hit}”` : "No matching purpose tag"); if (hit) reasons.push(`Tagged “${hit}”`); } else add("purpose", null, "No purpose");
  if (i.flags.locked) reasons.push("Locked to this stage");
  if (i.flags.pinned) reasons.push("Pinned by you");

  let num = 0, den = 0, totalW = 0;
  for (const x of f) { totalW += x.weight; if (x.score != null) { num += x.weight * x.score; den += x.weight; } }
  const evidence = totalW ? den / totalW : 0;
  const raw = den ? num / den : 0.5;
  const shrink = 0.4 + 0.6 * evidence;                      // little evidence → pulled toward neutral
  const fit = Math.round(clamp(0.5 + (raw - 0.5) * shrink) * 100);
  if (evidence < 0.5) limited.unshift("Limited evidence — ranking is based on little data");
  return { ref: t.ref, track: t, fit, evidence: Math.round(evidence * 100) / 100, factors: f, reasons: reasons.slice(0, 6), limited: [...new Set(limited)], flags: i.flags, stageFit: !stage || energy == null ? "unknown" : energy >= stage.energy.min && energy <= stage.energy.max ? "in" : "outside" };
}

/** Stable total order: pinned first, then fit, evidence, then title/artist/ref so ties never shuffle between refreshes. */
export function compareRecs(a: Recommendation, b: Recommendation): number {
  return Number(b.flags.pinned) - Number(a.flags.pinned) || b.fit - a.fit || b.evidence - a.evidence || (a.track.title ?? "").localeCompare(b.track.title ?? "") || (a.track.artist ?? "").localeCompare(b.track.artist ?? "") || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);
}

/** Longer explanation for the context menu. Built only from the factors actually evaluated. */
export function detailedExplanation(r: Recommendation, eligibleNote: string): string[] {
  const out = [eligibleNote, `Relative fit ${r.fit}/100 — an ordering aid among these candidates, not a prediction of audience reaction. Evidence available: ${Math.round(r.evidence * 100)}% of the weighted factors.`];
  for (const x of r.factors) out.push(x.score == null ? `${FACTOR_LABEL[x.id]} (weight ${x.weight}): no evidence — ${x.note}; not counted against the track` : `${FACTOR_LABEL[x.id]} (weight ${x.weight}): ${Math.round(x.score * 100)}% — ${x.note}`);
  if (r.limited.length) out.push(`Limited evidence: ${r.limited.join("; ")}`);
  out.push("No performance history exists yet, so nothing here claims the track has worked with an audience before.");
  return out;
}
