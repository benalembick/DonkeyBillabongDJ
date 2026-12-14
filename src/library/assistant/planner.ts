/** Smart Crate suggestions: a single crate from a description, or a proposed set of crates for an event. Nothing is created here — every result is a draft the user previews, edits and approves. */
import type { IntelligenceTag, TagCategory } from "../TrackIntelligenceStore";
import { buildTemplate, SMART_TEMPLATES } from "../query/templates";
import { emptyQuery, type Condition, type Group, type Query } from "../query/model";
import type { Interpretation } from "./nlq";
import { tagKey } from "./tagMatch";

export interface CrateDraft { id: string; name: string; description: string; icon: string; color: string; query: Query; reason: string; missingTags: { category: TagCategory; names: string[] }[] }

export const tagLookupFor = (tags: readonly IntelligenceTag[]) => (category: TagCategory, names: string[]) => names.flatMap((n) => tags.filter((t) => t.category === category && tagKey(t.name) === tagKey(n)).map((t) => t.id));

const titleCase = (s: string) => s.replace(/\b([a-z])([a-z']*)/g, (_m, a: string, b: string) => a.toUpperCase() + b);
/** A short crate name from the request, e.g. "Create a crate of high-energy 90s dance classics" → "High-Energy 90s Dance Classics". */
export function suggestName(request: string, interp?: Interpretation): string {
  const core = request.replace(/^(?:please\s+)?(?:create|make|build|generate|find|show(?: me)?|get|give me)\s+(?:me\s+)?(?:an?\s+|the\s+|some\s+)?(?:smart\s+)?(?:crate|playlist|list|collection)?\s*(?:of|with|for|containing)?\s*/i, "").replace(/[.!?]+$/g, "").trim();
  const n = core.length >= 3 ? core : interp?.chips.slice(0, 3).map((c) => c.text).join(", ") ?? "AI Smart Crate";
  return titleCase(n.slice(0, 48)).trim() || "AI Smart Crate";
}
export function styleFor(q: Query): { icon: string; color: string } {
  const text = JSON.stringify(q);
  if (/"field":"energy","operator":"(?:gt|gte)","value":[789]/.test(text) || /"energy","operator":"between","value":\[[789]/.test(text)) return { icon: "●", color: "#ff5a4a" };
  if (/"energy","operator":"(?:lt|lte)"/.test(text)) return { icon: "◔", color: "#5aa0d0" };
  if (/familySuitability/.test(text)) return { icon: "⌂", color: "#3dd68c" };
  return { icon: "✦", color: "#8f7cff" };
}
export function draftFromInterpretation(request: string, i: Interpretation): CrateDraft {
  const st = styleFor(i.query);
  return { id: "single", name: i.name || suggestName(request, i), description: i.description || `Created from: “${request.slice(0, 120)}”`, icon: i.icon || st.icon, color: i.color || st.color, query: i.query, reason: i.chips.map((c) => c.text).join(" · ") || "No conditions understood", missingTags: [] };
}

const FAMILY_WORDS = /\b(scouts?|cubs?|brownies|guides|school|kids?|child(?:ren)?|famil(?:y|ies)|youth|primary|junior|toddler)\b/i;
const PLANS: { match: RegExp; label: string; ids: string[] }[] = [
  { match: /\b(wedding|reception)\b/i, label: "Wedding", ids: ["arrival", "warm-up", "get-dancing", "wedding", "peak", "sing-alongs", "closing"] },
  { match: /\b(scouts?|cubs?|school|kids?|child(?:ren)?|disco)\b/i, label: "Kids & family disco", ids: ["arrival", "warm-up", "action-dances", "get-dancing", "peak", "sing-alongs", "closing"] },
  { match: /\b(corporate|conference|dinner)\b/i, label: "Corporate", ids: ["corporate-bg", "arrival", "get-dancing", "peak", "closing"] },
  { match: /./, label: "General party", ids: ["arrival", "warm-up", "get-dancing", "build", "peak", "closing"] },
];

/** Offline structure plan built from the app's own templates. Crates for an audience that includes children carry a visible "family approved" restriction. */
export function planStructureLocal(request: string, tags: readonly IntelligenceTag[]): { drafts: CrateDraft[]; assumptions: string[]; label: string } {
  const plan = PLANS.find((p) => p.match.test(request))!, ids = [...plan.ids];
  if (/\b(christmas|xmas)\b/i.test(request) && !ids.includes("xmas-party")) ids.splice(Math.max(1, ids.length - 2), 0, "xmas-party");
  const family = FAMILY_WORDS.test(request), assumptions: string[] = [`Planned as a “${plan.label}” event from your wording. Edit, remove or add crates before creating anything.`];
  if (family) assumptions.push("Because the audience includes children or families, every crate requires Family suitability = Approved. Nothing is relaxed — until you review tracks for family use these crates will be empty.");
  const lookup = tagLookupFor(tags), drafts: CrateDraft[] = [];
  for (const id of ids) {
    const tpl = SMART_TEMPLATES.find((t) => t.id === id); if (!tpl) continue;
    const b = buildTemplate(tpl, lookup);
    const query: Query = { ...emptyQuery(), operator: "AND", conditions: [] as (Condition | Group)[], sort: b.query.sort };
    query.conditions = family && !JSON.stringify(b.query).includes("familySuitability") ? [{ operator: "AND", conditions: b.query.conditions } as Group, { field: "familySuitability", operator: "equals", value: "approved" }] : b.query.conditions;
    if (b.query.operator === "OR" && !family) query.operator = "OR";
    drafts.push({ id: tpl.id, name: tpl.name, description: tpl.description, icon: tpl.icon, color: tpl.color, query, reason: tpl.description + (family ? " · family approved only" : ""), missingTags: b.missing });
  }
  return { drafts, assumptions, label: plan.label };
}
