/** Editable Smart Crate templates. They are examples, not classifications: nothing is created until the user chooses one. */
import type { TagCategory } from "../TrackIntelligenceStore";
import { emptyQuery, type Condition, type Group, type Query, type SortSpec } from "./model";

export type TagLookup = (category: TagCategory, names: string[]) => string[];
export interface SmartTemplate {
  id: string; group: string; name: string; description: string; color: string; icon: string;
  build: (tags: TagLookup) => { conditions: (Condition | Group)[]; operator?: "AND" | "OR"; sort?: SortSpec[]; needsTags?: { category: TagCategory; names: string[] }[] };
}

const c = (field: string, operator: Condition["operator"], value?: unknown): Condition => ({ field, operator, value });
const or = (...conditions: (Condition | Group)[]): Group => ({ operator: "OR", conditions });
const energy = (lo: number, hi = 10) => c("energy", "between", [lo, hi]);
const byEnergy: SortSpec[] = [{ field: "energy", dir: "desc" }, { field: "artist", dir: "asc" }];
type Build = SmartTemplate["build"];
const tagged = (field: string, category: TagCategory, names: string[], t: TagLookup): Condition | null => { const ids = t(category, names); return ids.length ? c(field, "hasAny", ids) : null; };
const withTags = (category: TagCategory, names: string[], field: string, rest: (Condition | Group)[], sort?: SortSpec[]): Build => (t) => {
  const tag = tagged(field, category, names, t);
  return { conditions: [...(tag ? [tag] : []), ...rest], sort, needsTags: tag ? undefined : [{ category, names }] };
};
const plain = (conditions: (Condition | Group)[], sort?: SortSpec[]): Build => () => ({ conditions, sort });
const decade = (a: number, b: number, extra: (Condition | Group)[] = []) => plain([c("year", "between", [a, b]), ...extra], byEnergy);

const T = (id: string, group: string, name: string, description: string, color: string, icon: string, build: Build): SmartTemplate => ({ id, group, name, description, color, icon, build });

export const TEMPLATE_GROUPS = ["Genre & decade", "Energy", "Audience & occasion", "Performance", "Library maintenance"] as const;
export const SMART_TEMPLATES: SmartTemplate[] = [
  T("disco-70s", "Genre & decade", "70s Disco Classics", "1970–1979, Disco genre", "#e0a030", "✦", decade(1970, 1979, [c("genre", "contains", "disco")])),
  T("party-80s", "Genre & decade", "80s Party Anthems", "1980–1989, energy 6+", "#d060c0", "✦", decade(1980, 1989, [c("energy", "gte", 6)])),
  T("dance-90s", "Genre & decade", "90s Dance Anthems", "1990–1999, Dance genre, energy 7+", "#4aa3ff", "✦", decade(1990, 1999, [c("genre", "contains", "dance"), c("energy", "gte", 7)])),
  T("club-00s", "Genre & decade", "2000s Club Classics", "2000–2009, energy 7+", "#8f7cff", "✦", decade(2000, 2009, [c("energy", "gte", 7)])),
  T("hits-10s", "Genre & decade", "2010s Party Hits", "2010–2019, energy 6+", "#3dd6a0", "✦", decade(2010, 2019, [c("energy", "gte", 6)])),
  T("modern-pop", "Genre & decade", "Modern Pop", "Pop, released 2015 or later", "#ff7ab0", "✦", plain([c("genre", "contains", "pop"), c("year", "gte", 2015)], byEnergy)),
  T("classic-rock", "Genre & decade", "Classic Rock Anthems", "Rock, released before 2000", "#ff6a4a", "✦", plain([c("genre", "contains", "rock"), c("year", "lte", 1999)], byEnergy)),
  T("house", "Genre & decade", "House Music", "House genre or subgenre", "#4ad0ff", "✦", plain([or(c("genre", "contains", "house"))], byEnergy)),
  T("dnb", "Genre & decade", "Drum & Bass", "Drum & Bass genre", "#7aff7a", "✦", plain([c("genre", "contains", "drum")], byEnergy)),
  T("xmas-dance", "Genre & decade", "Christmas Dance Party", "Christmas genre or occasion, energy 5+", "#ff5a5a", "✦", (t) => { const o = tagged("occasion", "occasion", ["Christmas Party"], t); return { conditions: [or(c("genre", "contains", "christmas"), ...(o ? [o] : [])), c("energy", "gte", 5)], sort: byEnergy }; }),

  T("arrival", "Energy", "Arrival and Background", "Energy 1–4", "#5aa0d0", "◔", plain([energy(1, 4)], byEnergy.slice().reverse())),
  T("warm-up", "Energy", "Warm-Up Music", "Energy 3–5 with a Happy or Feel Good mood", "#e0b84a", "◔", withTags("mood", ["Happy", "Feel Good"], "mood", [energy(3, 5)])),
  T("get-dancing", "Energy", "Get Them Dancing", "Energy 5–7, danceability 6+", "#e08a4a", "◑", plain([energy(5, 7), c("danceability", "gte", 6)], byEnergy)),
  T("build", "Energy", "Build the Energy", "Energy 6–8", "#e0604a", "◑", plain([energy(6, 8)], byEnergy.slice().reverse())),
  T("peak", "Energy", "Peak-Time Bangers", "Energy 8–10, danceability 7+", "#ff4a4a", "●", plain([energy(8), c("danceability", "gte", 7)], byEnergy)),
  T("recovery", "Energy", "Energy Recovery", "Energy 4–6, familiarity 7+", "#4ac0a0", "◔", plain([energy(4, 6), c("familiarity", "gte", 7)], byEnergy)),
  T("closing", "Energy", "Closing Anthems", "Closing Anthem tag, or familiarity 8+ with sing-along 8+", "#d06ae0", "●", (t) => { const x = tagged("setSuitability", "set", ["Closing Anthem"], t); return { conditions: [or(...(x ? [x] : []), { operator: "AND", conditions: [c("familiarity", "gte", 8), c("singalong", "gte", 8)] })], sort: byEnergy }; }),
  T("last-song", "Energy", "Last Song of the Night", "Last Song tag", "#a06ae0", "●", withTags("set", ["Last Song"], "setSuitability", [])),

  T("family-ok", "Audience & occasion", "Family-Approved Party Music", "Family approved and content clean", "#3dd68c", "⌂", plain([c("familySuitability", "equals", "approved"), c("contentStatus", "equals", "clean")], byEnergy)),
  T("kids", "Audience & occasion", "Kids Disco", "Children audience, family approved", "#ffb84a", "⌂", withTags("audience", ["Children"], "audience", [c("familySuitability", "equals", "approved")])),
  T("teen", "Audience & occasion", "Teenage Party", "Teenagers audience, energy 6+", "#4a9bff", "⌂", withTags("audience", ["Teenagers"], "audience", [energy(6)])),
  T("mixed-age", "Audience & occasion", "Mixed-Age Party", "Mixed Ages audience", "#7ad0a0", "⌂", withTags("audience", ["Mixed Ages", "Family Audience"], "audience", [])),
  T("wedding", "Audience & occasion", "Wedding Dance Floor", "Wedding occasion, energy 6+", "#ff9ad0", "♥", withTags("occasion", ["Wedding"], "occasion", [energy(6)])),
  T("xmas-party", "Audience & occasion", "Christmas Party", "Christmas Party occasion", "#ff5a5a", "❄", withTags("occasion", ["Christmas Party"], "occasion", [])),
  T("action-dances", "Audience & occasion", "Action Dances", "Action Dance characteristic", "#ffd84a", "✺", withTags("characteristic", ["Action Dance"], "characteristic", [])),
  T("party-games", "Audience & occasion", "Party Games", "Party Game characteristic", "#ffd84a", "✺", withTags("characteristic", ["Party Game"], "characteristic", [])),
  T("corporate-bg", "Audience & occasion", "Corporate Background Music", "Corporate Event or Background Music, energy ≤ 5, content clean", "#9aa6b8", "▭", (t) => { const x = tagged("occasion", "occasion", ["Corporate Event", "Background Music"], t); return { conditions: [...(x ? [x] : []), c("energy", "lte", 5), c("contentStatus", "equals", "clean")], needsTags: x ? undefined : [{ category: "occasion", names: ["Corporate Event", "Background Music"] }] }; }),

  T("sing-alongs", "Performance", "Guaranteed Sing-Alongs", "Familiarity 8+, sing-along 8+", "#ffcf4a", "♪", plain([c("familiarity", "gte", 8), c("singalong", "gte", 8)], [{ field: "singalong", dir: "desc" }])),
  T("floor-fillers", "Performance", "Emergency Floor Fillers", "Floor Filler tag, or familiarity 8+ with energy 7+ and danceability 7+", "#ff6a4a", "⚡", (t) => { const x = tagged("setSuitability", "set", ["Floor Filler"], t); return { conditions: [or(...(x ? [x] : []), { operator: "AND", conditions: [c("familiarity", "gte", 8), energy(7), c("danceability", "gte", 7)] })], sort: byEnergy }; }),
  T("highly-familiar", "Performance", "Highly Familiar Tracks", "Familiarity 8+", "#4ac0ff", "◎", plain([c("familiarity", "gte", 8)], [{ field: "familiarity", dir: "desc" }])),
  T("fav-dance", "Performance", "Favourite Dance Tracks", "4★ or higher, danceability 7+", "#ffd84a", "★", plain([c("rating", "gte", 4), c("danceability", "gte", 7)], [{ field: "rating", dir: "desc" }])),
  T("big-drops", "Performance", "Big Drops", "Big Drop characteristic", "#ff4a9a", "▼", withTags("characteristic", ["Big Drop"], "characteristic", [])),
  T("strong-intros", "Performance", "Strong Intros", "Strong Intro characteristic", "#4aa3ff", "▶", withTags("characteristic", ["Strong Intro"], "characteristic", [])),
  T("easy-mix", "Performance", "Easy-to-Mix Tracks", "Easy to Mix tag, or analysed with beat-grid confidence 0.7+", "#3dd6a0", "⇄", (t) => { const x = tagged("characteristic", "characteristic", ["Easy to Mix"], t); return { conditions: [or(...(x ? [x] : []), { operator: "AND", conditions: [c("analysisStatus", "equals", "analysed"), c("gridReliability", "gte", 0.7)] })] }; }),
  T("closing-sing", "Performance", "Closing Sing-Alongs", "Sing-along 8+ and energy 6+", "#d06ae0", "♪", plain([c("singalong", "gte", 8), energy(6)], [{ field: "singalong", dir: "desc" }])),

  T("recent", "Library maintenance", "Recently Added", "Added within the last 30 days", "#4aa3ff", "＋", plain([c("dateAdded", "withinDays", 30)], [{ field: "dateAdded", dir: "desc" }])),
  T("uncategorised", "Library maintenance", "Uncategorised Tracks", "No tags at all", "#9aa6b8", "?", plain([c("tags", "isEmpty")])),
  T("missing-energy", "Library maintenance", "Missing Energy", "Effective energy unknown", "#e0a030", "?", plain([c("energy", "isUnknown")])),
  T("missing-genre", "Library maintenance", "Missing Genre", "Genre unknown", "#e0a030", "?", plain([c("genre", "isEmpty")])),
  T("missing-metadata", "Library maintenance", "Missing Metadata", "Genre, year or energy unknown", "#e0a030", "?", plain([or(c("genre", "isEmpty"), c("year", "isUnknown"), c("energy", "isUnknown"))])),
  T("needs-review", "Library maintenance", "Needs Review", "Review status: needs review", "#ff8a4a", "!", plain([c("reviewStatus", "equals", "needs-review")])),
  T("unverified", "Library maintenance", "Unverified Content", "Content status unverified", "#e0a030", "✓", plain([c("contentStatus", "equals", "unverified")])),
  T("family-unreviewed", "Library maintenance", "Unreviewed Family Suitability", "Family suitability unreviewed", "#e0a030", "⌂", plain([c("familySuitability", "equals", "unreviewed")])),
  T("unavailable", "Library maintenance", "Unavailable Audio Files", "Tracks flagged as needing a reconnect", "#ff5a5a", "✕", plain([c("availability", "equals", "unavailable")])),
  T("unanalysed", "Library maintenance", "Unanalysed Tracks", "No BPM and key analysis yet", "#9aa6b8", "◌", plain([c("analysisStatus", "equals", "unanalysed")])),
  T("bad-grids", "Library maintenance", "Unreliable Beat Grids", "Analysed, beat-grid confidence below 0.6", "#e0a030", "▦", plain([c("analysisStatus", "equals", "analysed"), c("gridReliability", "lt", 0.6)])),
];

/** Templates that need playback history are withheld until it is recorded (Phase 8). */
export const WITHHELD_TEMPLATES = [
  { name: "Forgotten Favourites", reason: "needs “last played”, which isn’t recorded yet" },
  { name: "Never Played", reason: "needs play history, which isn’t recorded yet" },
];

export function buildTemplate(tpl: SmartTemplate, tags: TagLookup): { query: Query; missing: { category: TagCategory; names: string[] }[] } {
  const b = tpl.build(tags), q = emptyQuery();
  q.operator = b.operator ?? "AND"; q.conditions = b.conditions; if (b.sort) q.sort = b.sort;
  return { query: q, missing: b.needsTags ?? [] };
}
