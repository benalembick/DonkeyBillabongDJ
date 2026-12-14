/**
 * AI responses are untrusted data. Everything here is a whitelist: unknown track ids, fields, values, categories,
 * out-of-range ratings, oversized text and attempts to set family suitability are dropped and reported — never applied.
 */
import { TRACK_VERSIONS, type IntelligenceTag, type TagCategory } from "../TrackIntelligenceStore";
import { canonicalGenre } from "./classify";
import { matchTag } from "./tagMatch";
import { TAG_FIELD_CATEGORIES, type AssistantField, type EvidenceSource, type Strength } from "./types";

export const MAX_RESPONSE_CHARS = 400_000;
const MAX_TEXT = 300, MAX_TAGS_PER_CATEGORY = 6, MAX_NAME = 40;
const STRENGTHS = new Set<Strength>(["strong", "moderate", "limited", "conflicting", "insufficient"]);
/** Unknown rank: a model's own claim can never be "strong"; that needs corroboration by local evidence. */
const capAi = (s: unknown): Strength => (typeof s === "string" && STRENGTHS.has(s as Strength) ? (s === "strong" ? "moderate" : (s as Strength)) : "limited");
/* eslint-disable-next-line no-control-regex */
export const cleanText = (s: unknown, max = MAX_TEXT): string => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

export interface AiDraft {
  field: AssistantField; kind: "scalar" | "tag" | "advice"; suggested: string | number; strength: Strength; source: EvidenceSource; explanation: string; evidence: string[]; deterministic: false;
  tagCategory?: TagCategory; tagId?: string | null; newTagName?: string | null;
}
export interface ValidationResult { drafts: Map<string, AiDraft[]>; problems: string[]; ok: boolean }

/** Extract the JSON object from a model reply (tolerates a code fence or leading prose). */
export function extractJson(text: string): unknown {
  if (text.length > MAX_RESPONSE_CHARS) throw new Error(`Response too large (${text.length} characters)`);
  const t = text.trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence) { try { return JSON.parse(fence[1]); } catch { /* fall through */ } }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* fall through */ } }
  throw new Error("Response was not valid JSON");
}

export interface ValidateCtx { idToRef: ReadonlyMap<string, string>; tags: readonly IntelligenceTag[]; learnedTags?: Record<string, string>; fields: ReadonlySet<AssistantField>; provider: string; model: string; sentFields: string[]; now?: number }

const intIn = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null);

export function validateClassification(raw: unknown, ctx: ValidateCtx): ValidationResult {
  const problems: string[] = [], drafts = new Map<string, AiDraft[]>();
  const root = typeof raw === "string" ? (() => { try { return extractJson(raw); } catch (e) { problems.push(String(e instanceof Error ? e.message : e)); return null; } })() : raw;
  const results = root && typeof root === "object" ? (root as { results?: unknown }).results : undefined;
  if (!Array.isArray(results)) { if (problems.length === 0) problems.push("Response has no results list"); return { drafts, problems, ok: false }; }
  const evidence = [`Produced by ${ctx.provider} (${ctx.model})`, `Inputs sent: ${ctx.sentFields.join(", ")}`];
  const year = new Date(ctx.now ?? Date.now()).getFullYear();
  for (const r of results.slice(0, 500)) {
    if (!r || typeof r !== "object") { problems.push("A result entry was not an object"); continue; }
    const id = (r as { id?: unknown }).id, ref = typeof id === "string" ? ctx.idToRef.get(id) : undefined;
    if (!ref) { problems.push(`Result for unknown track id “${cleanText(id, 20)}” ignored`); continue; }
    const f = (r as { fields?: unknown }).fields;
    if (!f || typeof f !== "object") { problems.push(`No fields for ${String(id)}`); continue; }
    const out: AiDraft[] = [], fields = f as Record<string, unknown>;
    const entry = (k: string) => { const e = fields[k]; return e && typeof e === "object" ? (e as { value?: unknown; strength?: unknown; explanation?: unknown }) : null; };
    const base = (field: AssistantField, e: { strength?: unknown; explanation?: unknown }, max: Strength = "moderate"): Pick<AiDraft, "field" | "strength" | "source" | "explanation" | "evidence" | "deterministic"> => {
      let s = capAi(e.strength); if (max === "limited" && (s === "moderate" || s === "strong")) s = "limited";
      return { field, strength: s, source: "ai", explanation: cleanText(e.explanation) || "No explanation given.", evidence, deterministic: false };
    };
    for (const k of Object.keys(fields)) {
      if (/family/i.test(k) && k !== "familyAdvice") problems.push(`Ignored “${cleanText(k, 30)}”: family suitability can only be set by you`);
    }
    const take = (field: AssistantField) => ctx.fields.has(field);
    let e = entry("genre");
    if (e && take("genre")) { const g = typeof e.value === "string" ? canonicalGenre(e.value) : null; if (g) out.push({ ...base("genre", e), kind: "scalar", suggested: g.genre }); else problems.push(`Genre “${cleanText(e.value, 30)}” is not in your genre list`); }
    e = entry("year");
    if (e && take("year")) { const y = intIn(e.value, 1900, year + 1); if (y !== null) out.push({ ...base("year", e, "limited"), kind: "scalar", suggested: y }); else problems.push(`Year ${cleanText(String(e.value), 12)} out of range`); }
    for (const k of ["energy", "danceability", "familiarity", "singalong"] as const) {
      e = entry(k);
      if (e && take(k)) {
        const n = intIn(e.value, 1, 10);
        if (n === null) { problems.push(`${k} must be a whole number 1–10`); continue; }
        // Familiarity/sing-along depend on audience and place: always presented as an estimate, never above limited evidence.
        const b = base(k, e, k === "familiarity" || k === "singalong" ? "limited" : "moderate");
        out.push({ ...b, kind: "scalar", suggested: n, explanation: k === "familiarity" ? `Estimate (varies by audience, age and place): ${b.explanation}` : b.explanation });
      }
    }
    e = entry("trackVersion");
    if (e && take("trackVersion")) { const v = TRACK_VERSIONS.find((x) => typeof e!.value === "string" && x.toLowerCase() === (e!.value as string).toLowerCase()); if (v) out.push({ ...base("trackVersion", e), kind: "scalar", suggested: v }); else problems.push("Unknown track version ignored"); }
    e = entry("contentStatus");
    if (e && take("contentStatus")) { const v = typeof e.value === "string" ? e.value.toLowerCase() : ""; if (v === "clean" || v === "explicit") out.push({ ...base("contentStatus", e, "limited"), kind: "scalar", suggested: v, explanation: `${cleanText(e.explanation) || "No explanation given."} (Content is version-specific and unverified until you check it.)` }); }
    const adv = fields.familyAdvice;
    if (adv && typeof adv === "object" && take("familyAdvice")) { const note = cleanText((adv as { note?: unknown }).note, 160); if (note) out.push({ field: "familyAdvice", kind: "advice", suggested: note, strength: "limited", source: "ai", explanation: "An AI opinion that only flags the track for your review. It cannot approve anything.", evidence, deterministic: false }); }
    const tagBlock = fields.tags && typeof fields.tags === "object" ? (fields.tags as Record<string, unknown>) : null;
    if (tagBlock) for (const cat of TAG_FIELD_CATEGORIES) {
      const list = tagBlock[cat]; if (!take(`tag:${cat}`) || !Array.isArray(list)) continue;
      for (const item of list.slice(0, MAX_TAGS_PER_CATEGORY)) {
        const name = cleanText(item && typeof item === "object" ? (item as { name?: unknown }).name : item, MAX_NAME);
        if (!name) continue;
        const m = matchTag(cat, name, ctx.tags, ctx.learnedTags), ie = (item && typeof item === "object" ? item : {}) as { strength?: unknown; explanation?: unknown };
        const b = base(`tag:${cat}` as AssistantField, ie);
        if (m.kind === "existing") out.push({ ...b, kind: "tag", tagCategory: cat, tagId: m.tag.id, newTagName: null, suggested: m.tag.name });
        else out.push({ ...b, kind: "tag", tagCategory: cat, tagId: null, newTagName: m.name, suggested: m.name, explanation: `${b.explanation} New tag — it is only created if you approve it.` });
      }
    }
    if (out.length) drafts.set(ref, out);
  }
  return { drafts, problems, ok: true };
}
