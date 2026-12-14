/**
 * Natural-language search → the Phase 3 query model.
 *
 * Two interpreters share one output shape: a deterministic local parser (works offline, understands common phrases) and an
 * AI interpreter whose JSON reply is resolved against the user's taxonomy and re-validated. Neither can produce SQL; the
 * result is always a `Query` that goes through `validateQuery`. Anything not understood is reported, never dropped silently,
 * and explicit restrictions (family approved, clean) are never relaxed to find more results.
 */
import type { IntelligenceTag, TagCategory } from "../TrackIntelligenceStore";
import { FIELD_BY_ID } from "../query/fields";
import { emptyQuery, isGroup, QUERY_VERSION, type Condition, type Group, type Query } from "../query/model";
import { normText } from "../query/search";
import { validateQuery } from "../query/validate";
import { cleanText, extractJson } from "./validate";
import { tagKey } from "./tagMatch";

export interface Chip { text: string; /** an interpretation the parser chose, not something you said */ assumed?: boolean; /** a hard restriction that is never relaxed */ restriction?: boolean }
export interface Interpretation {
  mode: "local" | "ai";
  query: Query;
  chips: Chip[];
  unmatched: string[];
  assumptions: string[];
  clarifications: string[];
  /** Parts of an AI reply that could not be used (and why). */
  dropped: string[];
  name?: string; description?: string; icon?: string; color?: string;
}
export interface DeckContext { bpm: number | null; key: string | null; label: string }

const FIELD_FOR_CAT: Record<string, string> = { mood: "mood", set: "setSuitability", audience: "audience", occasion: "occasion", characteristic: "characteristic", subgenre: "subgenre", custom: "customTag" };
const STOP = new Set("find show me tracks track songs song music that are is with suitable for the a an of and in from some please get all any i want need give list what which have has has to be on at by it its my our us these those there their then than also just only really very good great".split(" "));
const DECADE_WORDS: Record<string, number> = { sixties: 1960, seventies: 1970, eighties: 1980, nineties: 1990, noughties: 2000, naughties: 2000, tens: 2010 };
const GENRE_WORDS: [RegExp, string][] = [
  [/\bdrum (?:and|n|&) bass\b|\bdnb\b/, "Drum & Bass"], [/\bhip[ -]?hop\b|\brap\b/, "Hip-Hop"], [/\br ?(?:and|&|n) ?b\b|\brnb\b/, "R&B"], [/\bdance\b|\bedm\b|\belectronic\b/, "Dance"],
  [/\bhouse\b/, "House"], [/\btechno\b/, "Techno"], [/\btrance\b/, "Trance"], [/\bdisco\b/, "Disco"], [/\bfunk\b/, "Funk"], [/\bsoul\b/, "Soul"], [/\bpop\b/, "Pop"], [/\brock\b/, "Rock"], [/\bindie\b/, "Indie"],
  [/\bcountry\b/, "Country"], [/\breggae\b/, "Reggae"], [/\blatin\b/, "Latin"], [/\bjazz\b/, "Jazz"], [/\bclassical\b/, "Classical"], [/\bchristmas\b|\bxmas\b/, "Christmas"],
];
const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const numWord = (s: string) => (/^\d+(\.\d+)?$/.test(s) ? Number(s) : WORD_NUM[s] ?? NaN);
const NUM = "(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)";
const MISSING_FIELDS: [RegExp, string, "unknown" | "empty"][] = [
  [/genre/, "genre", "empty"], [/energy(?: ratings?)?/, "energy", "unknown"], [/(?:release )?years?|decade/, "year", "unknown"], [/moods?(?: tags?)?/, "mood", "empty"], [/audience(?: tags?)?/, "audience", "empty"], [/occasions?(?: tags?)?/, "occasion", "empty"],
  [/set suitability|set tags?/, "setSuitability", "empty"], [/familiarity/, "familiarity", "unknown"], [/danceability/, "danceability", "unknown"], [/sing[ -]?along(?: ratings?)?/, "singalong", "unknown"], [/\bbpm\b|tempo/, "bpm", "unknown"], [/\bkeys?\b/, "key", "unknown"], [/\btags?\b/, "tags", "empty"],
];

/** Parse an everyday request locally. */
export function interpretLocal(text: string, tags: readonly IntelligenceTag[], deck: DeckContext | null = null): Interpretation {
  let s = ` ${normText(text)} `;
  const conds: (Condition | Group)[] = [], chips: Chip[] = [], assumptions: string[] = [], clar: string[] = [];
  const eat = (re: RegExp): RegExpExecArray | null => { const m = re.exec(s); if (m) s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length); return m; };
  const add = (c: Condition | Group, chip: string, o: Partial<Chip> = {}) => { conds.push(c); chips.push({ text: chip, ...o }); };
  const assume = (c: Condition | Group, chip: string, why: string) => { add(c, chip, { assumed: true }); assumptions.push(why); };

  // user's own tags, longest first, so "christmas party" wins over "party"
  const byLen = [...tags].sort((a, b) => b.name.length - a.name.length);
  const used = new Map<string, IntelligenceTag[]>();
  for (const t of byLen) {
    const n = normText(t.name); if (n.length < 3) continue;
    const re = new RegExp(`(?<=\\s)${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s)`);
    const m = re.exec(s); if (!m) continue;
    s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length);
    const list = used.get(t.category) ?? []; list.push(t); used.set(t.category, list);
  }
  for (const [cat, list] of used) add({ field: FIELD_FOR_CAT[cat as TagCategory], operator: "hasAny", value: list.map((t) => t.id) }, `${cat === "set" ? "Set" : cat[0].toUpperCase() + cat.slice(1)}: ${list.map((t) => t.name).join(" or ")}`);

  // deck context
  if (eat(/\b(?:compatible|mixes?|matches|matching|works?) (?:well )?(?:with|for) (?:the )?(?:track on )?deck ([abcd])\b|\bmixable with deck ([abcd])\b|\bsame key as deck ([abcd])\b/)) {
    if (deck && (deck.bpm || deck.key)) {
      if (deck.bpm) add({ field: "tempo", operator: "nearBpm", value: { bpm: Math.round(deck.bpm * 10) / 10, tolerance: 6, percent: true, halfDouble: true } }, `BPM near ${Math.round(deck.bpm)} (${deck.label}, ±6%)`);
      if (deck.key) add({ field: "key", operator: "compatibleWith", value: deck.key }, `Key compatible with ${deck.key} (${deck.label})`);
    } else clar.push("Load a track with a known BPM and key onto that deck, then ask again — the deck is only read at the moment you search.");
  }

  // BPM
  let m = eat(new RegExp(`\\bbpm (?:between|from) ${NUM} (?:and|to) ${NUM}\\b|\\b(?:between )?${NUM} (?:and|to|-) ${NUM} bpm\\b`));
  if (m) { const a = numWord(m[1] ?? m[3]), b = numWord(m[2] ?? m[4]); if (Number.isFinite(a) && Number.isFinite(b)) add({ field: "bpm", operator: "between", value: [Math.min(a, b), Math.max(a, b)] }, `BPM ${Math.min(a, b)}–${Math.max(a, b)}`); }
  m = eat(new RegExp(`\\b(?:around|about|near|approximately) ${NUM} bpm\\b|\\b${NUM} bpm\\b`));
  if (m) { const n = numWord(m[1] ?? m[2]); if (Number.isFinite(n)) add({ field: "tempo", operator: "nearBpm", value: { bpm: n, tolerance: 4, percent: true } }, `BPM near ${n} (±4%)`); }
  m = eat(new RegExp(`\\bbpm (?:above|over|at least|more than|greater than) ${NUM}\\b|\\b(?:faster than) ${NUM} bpm\\b`)); if (m) { const n = numWord(m[1] ?? m[2]); add({ field: "bpm", operator: "gte", value: n }, `BPM ≥ ${n}`); }
  m = eat(new RegExp(`\\bbpm (?:below|under|at most|less than) ${NUM}\\b`)); if (m) { const n = numWord(m[1]); add({ field: "bpm", operator: "lte", value: n }, `BPM ≤ ${n}`); }

  // energy
  m = eat(new RegExp(`\\benergy (?:between|from) ${NUM} (?:and|to) ${NUM}\\b|\\benergy ${NUM} (?:to|-) ${NUM}\\b`));
  if (m) { const a = numWord(m[1] ?? m[3]), b = numWord(m[2] ?? m[4]); add({ field: "energy", operator: "between", value: [Math.min(a, b), Math.max(a, b)] }, `Energy ${Math.min(a, b)}–${Math.max(a, b)}`); }
  const cmp: [RegExp, Condition["operator"], string][] = [
    [new RegExp(`\\benergy (?:above|over|greater than|more than|higher than) ${NUM}\\b`), "gt", ">"], [new RegExp(`\\benergy (?:at least|of at least|${NUM}) ?(?:or more|or higher|\\+)\\b`), "gte", "≥"],
    [new RegExp(`\\benergy (?:below|under|less than|lower than) ${NUM}\\b`), "lt", "<"], [new RegExp(`\\benergy (?:at most|of at most) ${NUM}\\b`), "lte", "≤"], [new RegExp(`\\benergy (?:at least|of) ${NUM}\\b`), "gte", "≥"],
  ];
  for (const [re, op, sym] of cmp) { m = eat(re); if (m) { const n = numWord(m[1]); if (Number.isFinite(n)) add({ field: "energy", operator: op, value: n }, `Energy ${sym} ${n}`); } }
  if (eat(/\b(?:high|big|strong|peak|upbeat|energetic|banger|bangers)(?: energy)?\b(?<! tempo)/) && !conds.some((c) => !isGroup(c) && c.field === "energy")) assume({ field: "energy", operator: "gte", value: 7 }, "Energy ≥ 7", "“High-energy” was read as DJ energy 7 or more.");
  if (eat(/\b(?:low|gentle|chill|chilled|relaxed|relaxing|mellow|laid back)(?: energy)?\b/)) assume({ field: "energy", operator: "lte", value: 4 }, "Energy ≤ 4", "“Low-energy / relaxed” was read as DJ energy 4 or less.");
  if (eat(/\bmedium energy\b|\bmid[ -]?energy\b/)) assume({ field: "energy", operator: "between", value: [4, 6] }, "Energy 4–6", "“Medium energy” was read as 4–6.");

  // decades and years
  const decades: number[] = [];
  while ((m = eat(/\b(?:19|20)?(\d)0 ?s\b/))) { const d = Number(m[1]), full = /\b(?:19|20)\d0 ?s\b/.test(m[0]) ? Number(m[0].replace(/\D/g, "").slice(0, 4)) : d >= 3 ? 1900 + d * 10 : 2000 + d * 10; decades.push(full); }
  for (const [w, y] of Object.entries(DECADE_WORDS)) if (eat(new RegExp(`\\b${w}\\b`))) decades.push(y);
  if (decades.length) { const labels = [...new Set(decades)].sort().map((d) => `${d}s`); add({ field: "decade", operator: labels.length === 1 ? "equals" : "oneOf", value: labels.length === 1 ? labels[0] : labels }, `Decade: ${labels.join(" or ")}`); }
  m = eat(/\b(?:released )?(?:between|from) (19\d\d|20\d\d) (?:and|to|-) (19\d\d|20\d\d)\b/); if (m) add({ field: "year", operator: "between", value: [Math.min(+m[1], +m[2]), Math.max(+m[1], +m[2])] }, `Year ${Math.min(+m[1], +m[2])}–${Math.max(+m[1], +m[2])}`);
  m = eat(/\b(?:after|since|newer than) (19\d\d|20\d\d)\b/); if (m) add({ field: "year", operator: "gt", value: +m[1] }, `Year after ${m[1]}`);
  m = eat(/\b(?:before|older than|prior to) (19\d\d|20\d\d)\b/); if (m) add({ field: "year", operator: "lt", value: +m[1] }, `Year before ${m[1]}`);
  m = eat(/\b(?:released )?in (19\d\d|20\d\d)\b|\bfrom (19\d\d|20\d\d)\b/); if (m) add({ field: "year", operator: "eq", value: +(m[1] ?? m[2]) }, `Year ${m[1] ?? m[2]}`);
  if (eat(/\b(?:old|oldies|oldie|older|retro|vintage)(?: songs| music| tracks)?\b/)) { assume({ field: "year", operator: "lt", value: 1990 }, "Year before 1990", "“Old” was read as released before 1990 — change the year if you mean something else."); clar.push("What counts as “old” for you? I used before 1990."); }
  if (eat(/\b(?:modern|recent|new(?:est)? (?:songs|music|tracks)?|current)\b(?! added)/)) assume({ field: "year", operator: "gte", value: new Date().getFullYear() - 5 }, `Year ≥ ${new Date().getFullYear() - 5}`, "“Modern/recent” was read as the last five years.");

  // genres
  const genres: string[] = [];
  for (const [re, g] of GENRE_WORDS) if (eat(re)) genres.push(g);
  if (genres.length) {
    const xmas = genres.includes("Christmas"), occ = tags.find((t) => t.category === "occasion" && tagKey(t.name) === tagKey("Christmas Party"));
    const gc = genres.map((g) => ({ field: "genre", operator: "contains", value: g.toLocaleLowerCase() } as Condition));
    if (xmas && occ && !used.get("occasion")?.some((t) => t.id === occ.id)) { const other = gc.filter((c) => c.value !== "christmas"); conds.push(...other); other.forEach((c) => chips.push({ text: `Genre: ${c.value}` })); conds.push({ operator: "OR", conditions: [{ field: "genre", operator: "contains", value: "christmas" }, { field: "occasion", operator: "hasAny", value: [occ.id] }] }); chips.push({ text: "Christmas (genre or Christmas Party tag)" }); }
    else if (gc.length === 1) add(gc[0], `Genre: ${genres[0]}`); else add({ operator: "OR", conditions: gc }, `Genre: ${genres.join(" or ")}`);
  }

  // ratings, family, content
  m = eat(new RegExp(`\\b${NUM} ?star(?:s| rated)?(?: or (?:more|better|higher))?\\b`)); if (m) { const n = numWord(m[1]); if (n >= 1 && n <= 5) add({ field: "rating", operator: "gte", value: n }, `Rating ≥ ${n}★`); }
  if (eat(/\b(?:highly rated|top rated|best rated|favou?rites?)\b/)) assume({ field: "rating", operator: "gte", value: 4 }, "Rating ≥ 4★", "“Highly rated” was read as 4 stars or more.");
  if (eat(/\b(?:family|kid|kids|child|children)[ -]?(?:friendly|safe|approved|suitable|appropriate)\b|\bfor (?:a )?(?:family|kids|children)\b|\bschool[- ]safe\b/)) add({ field: "familySuitability", operator: "equals", value: "approved" }, "Family suitability: Approved (never relaxed)", { restriction: true });
  if (eat(/\bclean(?: version| edit| versions| edits)?\b/)) add({ field: "contentStatus", operator: "equals", value: "clean" }, "Content: Clean (never relaxed)", { restriction: true });
  if (eat(/\bexplicit\b/)) add({ field: "contentStatus", operator: "equals", value: "explicit" }, "Content: Explicit");
  if (eat(/\b(?:sing[ -]?alongs?|singalongs?|chant|chants)\b/)) { const t = tags.find((x) => x.category === "set" && tagKey(x.name) === "singalong"); if (t && !used.get("set")?.some((x) => x.id === t.id)) add({ field: "setSuitability", operator: "hasAny", value: [t.id] }, `Set: ${t.name}`); else assume({ field: "singalong", operator: "gte", value: 7 }, "Sing-along ≥ 7", "“Sing-along” was read as a sing-along rating of 7 or more (you have no Sing-Along tag)."); }
  if (eat(/\b(?:familiar|well known|well-known|famous|anthems?|classics?|recognisable|recognizable)\b/)) assume({ field: "familiarity", operator: "gte", value: 7 }, "Familiarity ≥ 7", "“Familiar / classic” was read as your familiarity rating of 7 or more. Familiarity varies by audience.");
  if (eat(/\b(?:danceable|danceability|floor fillers?|dance ?floor)\b/)) assume({ field: "danceability", operator: "gte", value: 7 }, "Danceability ≥ 7", "“Danceable” was read as your danceability rating of 7 or more.");
  if (eat(/\b(?:recently added|newly added|added (?:this|last) week|new additions)\b/)) add({ field: "dateAdded", operator: "withinDays", value: 7 }, "Added in the last 7 days");
  if (eat(/\b(?:added (?:this|last) month)\b/)) add({ field: "dateAdded", operator: "withinDays", value: 30 }, "Added in the last 30 days");

  // missing / needs review
  while ((m = eat(/\b(?:missing|without|lacking|no|unrated|unknown|need(?:s|ing)?|incomplete)\b ?(?:an? )?([a-z -]{3,28}?)(?=\s(?:and|or|with|in|from|for|that|which)\b|\s*$)/))) {
    const phrase = ` ${m[1].trim()} `; let hit = false;
    for (const [re, field, kind] of MISSING_FIELDS) if (new RegExp(`\\b(?:${re.source})\\b`).test(phrase)) { add({ field, operator: kind === "unknown" ? "isUnknown" : "isEmpty" }, `Missing ${FIELD_BY_ID.get(field)?.label.replace(/ \(.*\)/, "").toLowerCase() ?? field}`); hit = true; break; }
    if (!hit) { s += ` ${m[0]} `; break; }
  }
  if (eat(/\b(?:needs? (?:a )?review|unreviewed|metadata review)\b/)) add({ field: "reviewStatus", operator: "oneOf", value: ["needs-review", "unreviewed"] }, "Needs metadata review");
  if (eat(/\bunanalysed|unanalyzed|not analysed|not analyzed\b/)) add({ field: "analysisStatus", operator: "equals", value: "unanalysed" }, "Not analysed");

  const unmatched = normText(s).split(" ").filter((w) => w && !STOP.has(w) && !/^\d+$/.test(w));
  const query: Query = { ...emptyQuery(), conditions: conds, sort: [{ field: "energy", dir: "desc" }, { field: "artist", dir: "asc" }] };
  if (unmatched.length) clar.push(`I did not understand: “${unmatched.join(" ")}”. It was not used — add a condition yourself if it matters.`);
  return { mode: "local", query, chips, unmatched, assumptions, clarifications: clar, dropped: [] };
}

export interface ResolvedAi { interp: Interpretation | null; problems: string[] }
/** Turn a model reply into a validated Interpretation: tag names → ids, unknown things reported, structure re-validated. */
export function resolveAiQuery(reply: unknown, tags: readonly IntelligenceTag[], collectionExists: (id: string) => boolean = () => false, describe: (c: Condition) => string = (c) => `${c.field} ${c.operator}`): ResolvedAi {
  const problems: string[] = [], dropped: string[] = [];
  let root: unknown = reply;
  if (typeof reply === "string") { try { root = extractJson(reply); } catch (e) { return { interp: null, problems: [String(e instanceof Error ? e.message : e)] }; } }
  const o = (root && typeof root === "object" ? root : {}) as { query?: unknown; name?: unknown; description?: unknown; icon?: unknown; color?: unknown; assumptions?: unknown; clarification?: unknown };
  if (!o.query || typeof o.query !== "object") return { interp: null, problems: ["The reply did not contain a query"] };
  const clean = (n: unknown): Condition | Group | null => {
    if (!n || typeof n !== "object") return null;
    if (isGroup(n as Condition | Group)) {
      const g = n as Group, conds = (Array.isArray(g.conditions) ? g.conditions : []).map(clean).filter((x): x is Condition | Group => !!x);
      return { operator: g.operator === "OR" ? "OR" : "AND", conditions: conds, ...(g.negate ? { negate: true } : {}) };
    }
    const c = { ...(n as Condition) };
    const f = FIELD_BY_ID.get(c.field);
    if (!f || f.unsupported) { dropped.push(`“${cleanText(c.field, 30)}” is not a field this library understands${f?.unsupported ? ` (${f.unsupported})` : ""}`); return null; }
    if (f.type === "tags" && c.value !== undefined && ["hasAny", "hasAll", "hasNone"].includes(c.operator)) {
      const names = Array.isArray(c.value) ? c.value : [c.value], ids: string[] = [], missing: string[] = [];
      for (const raw of names) {
        const nm = cleanText(raw, 40), hit = tags.find((t) => (f.tagCategory ? t.category === f.tagCategory : true) && (t.id === raw || tagKey(t.name) === tagKey(nm)));
        if (hit) ids.push(hit.id); else missing.push(nm);
      }
      if (missing.length) dropped.push(`${f.label}: you have no tag called ${missing.map((x) => `“${x}”`).join(", ")}`);
      if (!ids.length) return null;
      c.value = ids;
    }
    if (f.type === "collection" && !(typeof c.value === "string" && collectionExists(c.value))) { dropped.push("A collection filter named a collection that does not exist"); return null; }
    return c;
  };
  const cleaned = clean({ ...(o.query as Group), conditions: (o.query as Group).conditions ?? [] }) as Group | null;
  const sortIn = (o.query as Query).sort, limitIn = (o.query as Query).limit;
  const query: Query = { version: QUERY_VERSION, operator: cleaned?.operator ?? "AND", conditions: cleaned?.conditions ?? [], ...(Array.isArray(sortIn) ? { sort: sortIn as Query["sort"] } : {}), ...(typeof limitIn === "number" ? { limit: limitIn } : {}) };
  const issues = validateQuery(query);
  // Drop whole offending leaves one at a time, reporting each, until the query validates.
  let guard = 0;
  while (issues.length && guard++ < 20) {
    const bad = issues.find((i) => /^\.?conditions\[\d+\]/.test(i.path) || i.path.startsWith("sort") || i.path.startsWith("limit"));
    if (!bad) break;
    dropped.push(bad.message);
    if (bad.path.startsWith("sort")) delete query.sort; else if (bad.path.startsWith("limit")) delete query.limit; else removeAt(query, bad.path);
    issues.length = 0; issues.push(...validateQuery(query));
  }
  if (issues.length) return { interp: null, problems: issues.map((i) => i.message) };
  const chips: Chip[] = []; const walk = (g: Group) => g.conditions.forEach((c) => (isGroup(c) ? walk(c) : chips.push({ text: describe(c) })));
  walk(query);
  const assumptions = Array.isArray(o.assumptions) ? o.assumptions.map((a) => cleanText(a, 200)).filter(Boolean).slice(0, 8) : [];
  const hex = typeof o.color === "string" && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : undefined;
  return { interp: { mode: "ai", query, chips, unmatched: [], assumptions, clarifications: o.clarification ? [cleanText(o.clarification, 200)] : [], dropped, name: cleanText(o.name, 60) || undefined, description: cleanText(o.description, 200) || undefined, icon: cleanText(o.icon, 4) || undefined, color: hex }, problems };
}
function removeAt(q: Query, path: string) {
  const parts = [...path.matchAll(/conditions\[(\d+)\]/g)].map((m) => Number(m[1]));
  let g: Group = q; for (let i = 0; i < parts.length - 1; i++) { const n = g.conditions[parts[i]]; if (!n || !isGroup(n)) return; g = n; }
  g.conditions.splice(parts[parts.length - 1], 1);
}
