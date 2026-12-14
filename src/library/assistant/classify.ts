/**
 * Local, deterministic classification. Reuses what the library already knows — embedded tags, the existing audio analysis
 * (BPM, key, energy estimate and its confidence) and the user's own taxonomy — and never decodes audio itself.
 *
 * Every suggestion states the evidence it was built from. Where evidence is thin the classifier says nothing rather
 * than guessing; it never touches family suitability.
 */
import type { TrackInfo } from "../../core/engine/types";
import { GENRES, type IntelligenceTag, type TrackIntelligence } from "../TrackIntelligenceStore";
import { matchTag } from "./tagMatch";
import { hash53, STRENGTH_RANK, type AssistantField, type EvidenceSource, type Strength, type SuggestionItem } from "./types";

export const LOCAL_MODEL = "local-rules-1";

/** The facts a classification is allowed to depend on. Hashed into the evidence fingerprint. */
export interface Evidence {
  ref: string; title: string; artist: string; album: string; year: number | null; genre: string | null; bpm: number | null; key: string | null;
  energyEstimate: number | null; analysisConfidence: number | null; durationSec: number | null;
}
/** Embedded/file facts only — what the user typed is the thing being compared against, not evidence. */
export const gatherEvidence = (t: TrackInfo, _rec?: TrackIntelligence): Evidence => ({
  ref: t.ref, title: t.title ?? "", artist: t.artist ?? "", album: t.album ?? "", year: t.year ?? null, genre: t.genre ?? null,
  bpm: t.bpm ?? null, key: t.camelot ?? t.key ?? null, energyEstimate: typeof t.energy === "number" ? t.energy : null,
  analysisConfidence: typeof t.analysisConfidence === "number" ? t.analysisConfidence : null, durationSec: t.durationMs ? Math.round(t.durationMs / 1000) : null,
});
export const evidenceFingerprint = (e: Evidence, configId: string) => hash53(JSON.stringify([e.title, e.artist, e.album, e.year, e.genre, e.bpm, e.key, e.energyEstimate, e.analysisConfidence, e.durationSec, configId]));

const GENRE_RULES: [RegExp, string][] = [
  [/\b(drum\s*(and|&|n)\s*bass|dnb|d&b|jungle)\b/, "Drum & Bass"], [/\b(hip[\s-]?hop|rap|trap)\b/, "Hip-Hop"], [/\b(r&b|rnb|rhythm and blues)\b/, "R&B"],
  [/\b(edm|dance|electronic|electro|eurodance)\b/, "Dance & EDM"], [/\btech\s*house|deep house|house\b/, "House"], [/\btechno\b/, "Techno"], [/\btrance\b/, "Trance"],
  [/\b(christmas|xmas|holiday)\b/, "Christmas"], [/\bdisco\b/, "Disco"], [/\bfunk\b/, "Funk"], [/\bsoul\b/, "Soul"], [/\b(indie)\b/, "Indie"], [/\b(alternative|alt rock|grunge)\b/, "Alternative"],
  [/\brock\b/, "Rock"], [/\bpop\b/, "Pop"], [/\bcountry\b/, "Country"], [/\b(reggae|ska|dancehall)\b/, "Reggae"], [/\blatin|salsa|reggaeton\b/, "Latin"], [/\bclassical\b/, "Classical"], [/\bjazz\b/, "Jazz"],
];
const plain = (s: string) => s.toLocaleLowerCase().replace(/[^\p{L}\p{N}&]+/gu, " ").trim();
/** Map a free-text genre onto the app's canonical list. `exact` when the text already is a canonical genre. */
export function canonicalGenre(raw: string | null | undefined): { genre: string; exact: boolean } | null {
  if (!raw?.trim()) return null;
  const p = plain(raw), direct = GENRES.find((g) => plain(g) === p);
  if (direct) return { genre: direct, exact: true };
  for (const [re, genre] of GENRE_RULES) if (re.test(p)) return { genre, exact: false };
  return null;
}

const VERSION_RULES: [RegExp, string][] = [
  [/\bradio (edit|mix|version)\b/i, "Radio Edit"], [/\bclean( (edit|version|mix))?\b/i, "Clean Edit"], [/\bexplicit( version)?\b/i, "Explicit Version"],
  [/\b(extended|club) (mix|version|edit)?\b/i, "Extended Mix"], [/\b(re-?mix|bootleg|vip mix)\b/i, "Remix"], [/\bmash-?up\b/i, "Mashup"], [/\blive\b/i, "Live Version"],
  [/\binstrumental\b/i, "Instrumental"], [/\b(a ?cappella|acapella)\b/i, "Acapella"], [/\bcover\b/i, "Cover"], [/\brework\b/i, "Rework"],
];
/** Version keyword from text inside brackets or after a dash, e.g. "Song (Radio Edit)". */
export function versionFromTitle(title: string): { version: string; text: string } | null {
  const bracketed = [...title.matchAll(/[([-]\s*([^)\]]+?)\s*[)\]]|\s-\s(.+)$/g)].map((m) => m[1] ?? m[2]).filter(Boolean);
  for (const text of bracketed) for (const [re, version] of VERSION_RULES) if (re.test(text)) return { version, text };
  return null;
}

export interface ClassifyContext {
  tags: readonly IntelligenceTag[];
  learnedTags?: Record<string, string>;
  fields: ReadonlySet<AssistantField>;
  sources: { embedded: boolean; analysis: boolean; enrichment?: boolean };
  configId: string;
  now?: number;
  jobId?: string;
}

export type Draft = Pick<SuggestionItem, "field" | "kind" | "suggested" | "strength" | "source" | "explanation" | "evidence" | "deterministic"> & Partial<Pick<SuggestionItem, "tagId" | "newTagName" | "tagCategory">>;

const clampRating = (n: number) => Math.max(1, Math.min(10, Math.round(n)));
/** How close a tempo is to common dancefloor tempos, 0..1 (not a claim about the music — a documented heuristic input). */
const tempoFit = (bpm: number) => { const b = bpm < 75 ? bpm * 2 : bpm > 180 ? bpm / 2 : bpm; return Math.max(0, 1 - Math.abs(b - 120) / 45); };

/** Produce draft suggestions from existing evidence. Pure and deterministic. */
export function localDrafts(e: Evidence, _rec: TrackIntelligence | undefined, ctx: ClassifyContext): Draft[] {
  const out: Draft[] = [], want = (f: AssistantField) => ctx.fields.has(f);
  const text = `${e.title} ${e.album}`;

  if (want("genre") && ctx.sources.embedded) {
    const c = canonicalGenre(e.genre) ?? (/\b(christmas|xmas)\b/i.test(text) ? { genre: "Christmas", exact: false } : null);
    if (c) {
      const fromTitle = !canonicalGenre(e.genre);
      out.push({ field: "genre", kind: "scalar", suggested: c.genre, strength: c.exact ? "strong" : "moderate", source: "embedded", deterministic: true,
        explanation: fromTitle ? `Title/album mentions Christmas.` : c.exact ? `The file's genre tag is already “${c.genre}”.` : `The file's genre tag “${e.genre}” maps to “${c.genre}” in your genre list.`,
        evidence: [fromTitle ? `Title/album: “${text.trim()}”` : `Embedded genre: “${e.genre}”`] });
    }
  }

  if (want("trackVersion") && ctx.sources.embedded) {
    const v = versionFromTitle(e.title);
    if (v) out.push({ field: "trackVersion", kind: "scalar", suggested: v.version, strength: "strong", source: "embedded", deterministic: true, explanation: `The title says “${v.text}”.`, evidence: [`Title: “${e.title}”`] });
  }
  if (want("contentStatus") && ctx.sources.embedded) {
    const m = /\(([^)]*\b(explicit|clean)\b[^)]*)\)/i.exec(e.title) ?? /\b(explicit|clean)\b/i.exec(e.title);
    if (m) {
      const label = /explicit/i.test(m[0]) && !/clean/i.test(m[0]) ? "explicit" : /clean/i.test(m[0]) ? "clean" : null;
      if (label) out.push({ field: "contentStatus", kind: "scalar", suggested: label, strength: "limited", source: "embedded", deterministic: true,
        explanation: `The title is labelled “${label}”. A label does not prove what the audio actually contains, and different versions of a song can differ.`, evidence: [`Title: “${e.title}”`] });
    }
  }
  if (want("familyAdvice") && /\bexplicit\b/i.test(e.title)) {
    out.push({ field: "familyAdvice", kind: "advice", suggested: "Review before family events", strength: "limited", source: "embedded", deterministic: true,
      explanation: "The title is labelled explicit. Family suitability still needs your own decision.", evidence: [`Title: “${e.title}”`] });
  }

  const est = ctx.sources.analysis ? e.energyEstimate : null;
  if (want("energy") && est != null) {
    const conf = e.analysisConfidence;
    const strength: Strength = conf != null && conf >= 0.7 ? "moderate" : "limited";
    out.push({ field: "energy", kind: "scalar", suggested: clampRating(est), strength, source: "analysis", deterministic: false,
      explanation: `Suggested from the audio-analysis energy estimate (${est.toFixed(1)}). It reflects measured intensity, not how the track works on a dancefloor — adjust it if you disagree.`,
      evidence: [`Audio estimate: ${est.toFixed(1)}/10`, conf != null ? `Analysis confidence: ${Math.round(conf * 100)}%` : "Analysis confidence unknown", e.bpm ? `BPM: ${Math.round(e.bpm)}` : "BPM unknown"] });
  }
  if (want("danceability") && est != null && e.bpm) {
    const fit = tempoFit(e.bpm), value = clampRating(0.55 * est + 0.45 * fit * 10);
    out.push({ field: "danceability", kind: "scalar", suggested: value, strength: "limited", source: "heuristic", deterministic: false,
      explanation: `A simple estimate from tempo (${Math.round(e.bpm)} BPM, ${Math.round(fit * 100)}% toward typical dancefloor tempo) and the energy estimate (${est.toFixed(1)}). It does not listen for groove, so treat it as a starting point.`,
      evidence: [`BPM ${Math.round(e.bpm)}`, `Audio energy estimate ${est.toFixed(1)}/10`] });
  }

  // Set suitability from energy — only onto tags the user already has; this assistant never invents local taxonomy.
  if (want("tag:set") && est != null) {
    const names = est >= 8 ? ["Peak Time", "Floor Filler"] : est >= 6 ? ["Get Them Dancing"] : est >= 4 ? ["Warm Up"] : ["Background", "Arrival"];
    for (const n of names) {
      const m = matchTag("set", n, ctx.tags, ctx.learnedTags);
      if (m.kind === "existing") { out.push({ field: "tag:set", kind: "tag", tagCategory: "set", tagId: m.tag.id, suggested: m.tag.name, strength: "limited", source: "heuristic", deterministic: false,
        explanation: `Energy estimate ${est.toFixed(1)} fits “${m.tag.name}”. Based on intensity only.`, evidence: [`Audio energy estimate ${est.toFixed(1)}/10`] }); break; }
    }
  }
  if (want("tag:occasion") && /\b(christmas|xmas)\b/i.test(`${e.genre ?? ""} ${text}`)) {
    const m = matchTag("occasion", "Christmas Party", ctx.tags, ctx.learnedTags);
    if (m.kind === "existing") out.push({ field: "tag:occasion", kind: "tag", tagCategory: "occasion", tagId: m.tag.id, suggested: m.tag.name, strength: "moderate", source: "embedded", deterministic: true,
      explanation: "The genre, title or album mentions Christmas.", evidence: [`Genre/title: “${`${e.genre ?? ""} ${text}`.trim()}”`] });
  }
  if (want("tag:characteristic") && /\binstrumental\b/i.test(e.title)) {
    const m = matchTag("characteristic", "Instrumental", ctx.tags, ctx.learnedTags);
    if (m.kind === "existing") out.push({ field: "tag:characteristic", kind: "tag", tagCategory: "characteristic", tagId: m.tag.id, suggested: m.tag.name, strength: "moderate", source: "embedded", deterministic: true,
      explanation: "The title says instrumental.", evidence: [`Title: “${e.title}”`] });
  }
  return out;
}

/** True if a stored value counts as set by the user (explicit assignment/verification, or a legacy value with no provenance). */
export function isUserValue(rec: TrackIntelligence | undefined, field: string, value: unknown): boolean {
  if (value === null || value === undefined || value === "") return false;
  const p = rec?.provenance?.[field];
  if (!p) return true;                                    // a stored value with no provenance predates the assistant: treat as the user's
  return p.source === "user-assigned" || p.source === "user-verified" || p.verified;
}

const currentOf = (rec: TrackIntelligence | undefined, e: Evidence, f: AssistantField): string | number | null => {
  switch (f) {
    case "genre": return rec?.genre ?? e.genre; case "year": return rec?.year ?? e.year;
    case "energy": return rec?.energy ?? null; case "danceability": return rec?.danceability ?? null; case "familiarity": return rec?.familiarity ?? null; case "singalong": return rec?.singalong ?? null;
    case "trackVersion": return rec?.trackVersion ?? null; case "contentStatus": return rec?.contentStatus && rec.contentStatus !== "unverified" ? rec.contentStatus : null;
    default: return null;
  }
};
export const currentValue = currentOf;

/** Turn a draft into a stored item: attach current value, conflict/protection flags and fingerprints. */
export function finalizeDraft(d: Draft, e: Evidence, rec: TrackIntelligence | undefined, ctx: ClassifyContext, model: string, evFp: string): SuggestionItem {
  const current = d.kind === "scalar" ? currentOf(rec, e, d.field) : null;
  const protectedValue = d.kind === "scalar" && isUserValue(rec, d.field, d.kind === "scalar" ? (d.field === "genre" ? rec?.genre ?? null : currentOf(rec, e, d.field)) : null);
  const key = d.kind === "tag" ? `${d.field}:${d.tagId ?? `new:${d.newTagName}`}` : d.field;
  return {
    id: key, field: d.field, kind: d.kind, tagCategory: d.tagCategory, tagId: d.tagId ?? null, newTagName: d.newTagName ?? null, current, suggested: d.suggested,
    strength: d.strength, source: d.source, deterministic: d.deterministic, explanation: d.explanation, evidence: d.evidence, model, createdAt: ctx.now ?? Date.now(), jobId: ctx.jobId,
    fingerprint: hash53(`${e.ref}|${key}|${String(d.suggested)}`), evidenceFp: evFp, status: "pending",
    conflict: d.kind === "scalar" && current !== null && String(current) !== String(d.suggested), protectedValue,
  };
}

/** Prefer the stronger of two suggestions for the same slot; a disagreement between sources downgrades to "conflicting". */
export function mergeItems(items: SuggestionItem[]): SuggestionItem[] {
  const by = new Map<string, SuggestionItem>();
  for (const it of items) {
    const old = by.get(it.id);
    if (!old) { by.set(it.id, it); continue; }
    if (String(old.suggested) !== String(it.suggested) && it.kind === "scalar") {
      const stronger = STRENGTH_RANK[it.strength] > STRENGTH_RANK[old.strength] ? it : old, other = stronger === it ? old : it;
      by.set(it.id, { ...stronger, strength: "conflicting", explanation: `${stronger.explanation} Another source (${other.source}) suggests “${String(other.suggested)}”.`, evidence: [...stronger.evidence, `${other.source}: “${String(other.suggested)}”`] });
    } else by.set(it.id, STRENGTH_RANK[it.strength] > STRENGTH_RANK[old.strength] ? { ...it, evidence: [...new Set([...it.evidence, ...old.evidence])] } : old);
  }
  return [...by.values()];
}
export type { EvidenceSource };
