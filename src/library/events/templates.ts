import { emptyPrefs, emptyProfile, defaultRestrictions, newId, type EventDoc, type EventProfile, type Restrictions, type Stage, type StageKind } from "./types";

export interface StageSpec { name: string; minutes: number; min: number; target: number; max: number; kind?: StageKind; color: string; icon: string; count?: number; description?: string; familyOnly?: boolean; optional?: boolean }
export interface EventTemplate { id: string; name: string; description: string; profile: Partial<EventProfile>; restrictions: Partial<Restrictions>; minutes: number; stages: StageSpec[]; pools: string[]; tasks: string[] }

const C = { calm: "#4aa3df", warm: "#2dd4bf", dance: "#ffb347", peak: "#ff5d73", sing: "#b57bff", close: "#8fd14f", other: "#9aa7b4" };
const S = (name: string, minutes: number, min: number, target: number, max: number, color: string, icon: string, count?: number, extra: Partial<StageSpec> = {}): StageSpec => ({ name, minutes, min, target, max, color, icon, count, ...extra });
const NOISE = { kind: "announcement" as StageKind, min: 1, target: 1, max: 10 };

const arrival = S("Arrival & Background", 15, 2, 3, 4, C.calm, "☕", 12), warm = S("Warm Up", 20, 4, 5, 6, C.warm, "☀", 15), dancing = S("Get Them Dancing", 25, 6, 7, 8, C.dance, "💃", 18),
  peak = S("Peak Party", 25, 8, 9, 10, C.peak, "🔥", 20), sing = S("Big Sing-Alongs", 20, 6, 8, 9, C.sing, "🎤", 15), closing = S("Closing Anthems", 15, 4, 6, 8, C.close, "★", 10);
const family = { familyApprovedOnly: true, cleanOnly: true, excludeExplicit: true };

export const EVENT_TEMPLATES: EventTemplate[] = [
  { id: "scouts-xmas", name: "Scouts Christmas Disco", description: "Two hours for mixed ages 5–18: family-approved, clean, familiar, upbeat and sing-along music.", minutes: 120,
    profile: { type: "Scouts Disco", audienceType: "Scouts, mixed ages", minAge: 5, maxAge: 18, mixedAge: true, musicalPreferences: "Familiar, upbeat, danceable and sing-along tracks", familiarity: "High" }, restrictions: family,
    stages: [arrival, warm, dancing, peak, sing, closing],
    pools: ["Christmas Music", "Action Dances", "Party Games", "Emergency Floor Fillers", "Audience Requests", "Backup Music", "Last Song Candidates"],
    tasks: ["Review family suitability for every candidate", "Add your Christmas crate as a pool", "Pick a last song"] },
  { id: "kids-disco", name: "Kids Disco", description: "Short, high-participation sets for young children.", minutes: 90, profile: { type: "Kids Disco", audienceType: "Children", minAge: 4, maxAge: 11 }, restrictions: family,
    stages: [S("Arrival", 10, 2, 3, 4, C.calm, "☕", 8), S("Get Them Dancing", 25, 5, 7, 8, C.dance, "💃", 15), S("Action Dances & Games", 20, 6, 8, 9, C.sing, "🎲", 12), S("Peak Party", 20, 7, 9, 10, C.peak, "🔥", 14), S("Wind Down", 15, 3, 5, 6, C.close, "☾", 8)], pools: ["Action Dances", "Party Games", "Backup Music"], tasks: ["Check every track is family approved"] },
  { id: "school-disco", name: "School Disco", description: "Age-banded school event, clean content only.", minutes: 120, profile: { type: "School Disco", audienceType: "School pupils" }, restrictions: family, stages: [arrival, warm, dancing, peak, S("Last Dances", 20, 5, 7, 9, C.close, "★", 12)], pools: ["Requests", "Backup Music", "Last Song Candidates"], tasks: ["Confirm the age range with the organiser"] },
  { id: "scouts-disco", name: "Scouts Disco", description: "A general Scouts evening.", minutes: 120, profile: { type: "Scouts Disco", audienceType: "Scouts", mixedAge: true }, restrictions: family, stages: [arrival, warm, dancing, peak, sing, closing], pools: ["Action Dances", "Backup Music"], tasks: [] },
  { id: "teen-party", name: "Teenage Party", description: "Higher energy, current favourites.", minutes: 150, profile: { type: "Teenage Party", audienceType: "Teenagers", minAge: 13, maxAge: 19 }, restrictions: { excludeExplicit: true, cleanOnly: true }, stages: [warm, dancing, peak, S("Recovery", 15, 4, 5, 6, C.calm, "≈", 10), peak, closing], pools: ["Requests", "Backup Music"], tasks: [] },
  { id: "birthday", name: "Birthday Party", description: "Mixed-age celebration with a birthday moment.", minutes: 150, profile: { type: "Birthday Party", mixedAge: true }, restrictions: { excludeExplicit: true }, stages: [arrival, warm, dancing, S("Birthday Moment", 5, 1, 5, 10, C.sing, "🎂", 2, { ...NOISE, kind: "announcement" }), peak, closing], pools: ["Birthday Songs", "Backup Music"], tasks: ["Add the birthday song as a must-play"] },
  { id: "wedding", name: "Wedding Reception", description: "Dinner, first dance, party and a last song.", minutes: 240, profile: { type: "Wedding Reception", mixedAge: true }, restrictions: { excludeExplicit: true }, stages: [S("Dinner Background", 60, 2, 3, 4, C.calm, "🍽", 25), S("First Dance & Speeches", 20, 1, 4, 10, C.sing, "💍", 3, { ...NOISE }), warm, dancing, peak, S("Recovery", 15, 4, 5, 6, C.calm, "≈", 10), peak, closing], pools: ["First Dance", "Requests", "Backup Music", "Last Song Candidates"], tasks: ["Confirm the first dance and last song"] },
  { id: "christmas", name: "Christmas Party", description: "Festive mixed-age party.", minutes: 150, profile: { type: "Christmas Party", mixedAge: true }, restrictions: { excludeExplicit: true }, stages: [arrival, warm, dancing, peak, sing, closing], pools: ["Christmas Music", "Backup Music"], tasks: [] },
  { id: "nye", name: "New Year's Eve", description: "Long night building to midnight.", minutes: 240, profile: { type: "New Year's Eve" }, restrictions: {}, stages: [warm, dancing, peak, S("Countdown", 10, 1, 6, 10, C.sing, "⏱", 2, { ...NOISE }), peak, sing, closing], pools: ["Midnight Songs", "Backup Music"], tasks: ["Plan the midnight moment"] },
  { id: "family-party", name: "Family Party", description: "All-ages, family-approved.", minutes: 120, profile: { type: "Family Party", mixedAge: true }, restrictions: family, stages: [arrival, warm, dancing, peak, closing], pools: ["Backup Music"], tasks: [] },
  { id: "corporate", name: "Corporate Event", description: "Polished, inoffensive, with announcements.", minutes: 180, profile: { type: "Corporate Event" }, restrictions: { excludeExplicit: true, cleanOnly: true }, stages: [S("Arrival", 30, 2, 3, 4, C.calm, "☕", 15), S("Announcements", 10, 1, 1, 10, C.other, "📣", 0, { ...NOISE }), warm, dancing, closing], pools: ["Backup Music"], tasks: [] },
  { id: "dinner", name: "Dinner and Background Music", description: "Unobtrusive, low energy.", minutes: 120, profile: { type: "Dinner / Background" }, restrictions: { excludeExplicit: true }, stages: [S("Background Music", 120, 1, 3, 4, C.calm, "🍽", 40)], pools: ["Backup Music"], tasks: [] },
  { id: "club", name: "Club Night", description: "Long build with multiple peaks.", minutes: 240, profile: { type: "Club Night" }, restrictions: {}, stages: [warm, dancing, peak, S("Recovery", 20, 5, 6, 7, C.calm, "≈", 12), peak, S("Last Hour", 60, 6, 8, 10, C.close, "★", 30)], pools: ["Backup Music"], tasks: [] },
  { id: "festival", name: "Festival Set", description: "A shorter high-energy slot.", minutes: 90, profile: { type: "Festival Set" }, restrictions: {}, stages: [S("Opening", 20, 6, 7, 8, C.dance, "▶", 12), S("Main", 50, 7, 9, 10, C.peak, "🔥", 25), S("Closer", 20, 7, 9, 10, C.close, "★", 10)], pools: ["Backup Music"], tasks: [] },
  { id: "outdoor", name: "Outdoor Party", description: "Relaxed, daytime feel.", minutes: 180, profile: { type: "Outdoor Party", mixedAge: true }, restrictions: { excludeExplicit: true }, stages: [arrival, warm, dancing, peak, S("Wind Down", 30, 3, 5, 6, C.calm, "☾", 15)], pools: ["Backup Music"], tasks: [] },
  { id: "mixed-age", name: "General Mixed-Age Party", description: "Familiar favourites across generations.", minutes: 150, profile: { type: "Mixed-Age Party", mixedAge: true }, restrictions: { excludeExplicit: true }, stages: [arrival, warm, dancing, peak, sing, closing], pools: ["Backup Music"], tasks: [] },
  { id: "blank", name: "Blank Event", description: "Start from nothing.", minutes: 60, profile: {}, restrictions: {}, stages: [], pools: [], tasks: [] },
];
export const templateById = (id: string | null | undefined) => EVENT_TEMPLATES.find((t) => t.id === id);

export function stageFrom(spec: Partial<StageSpec> & { name: string }): Stage {
  const min = clampE(spec.min ?? 1), max = Math.max(min, clampE(spec.max ?? 10)), target = Math.min(max, Math.max(min, clampE(spec.target ?? Math.round((min + max) / 2))));
  return { id: newId("stg"), name: spec.name, description: spec.description ?? "", kind: spec.kind ?? "music", color: spec.color ?? "#9aa7b4", icon: spec.icon ?? "♪", optional: !!spec.optional, minutes: Math.max(0, Math.round(spec.minutes ?? 15)), minMinutes: null, maxMinutes: null, energy: { min, target, max }, mood: "", audience: "", characteristics: "", prefs: emptyPrefs(), familyOnly: !!spec.familyOnly, pools: [], selected: [], locked: [], excluded: [], playlistId: null, setProjectId: null, notes: "", instructions: "", suggestedCount: spec.count ?? null };
}
export const clampE = (n: number) => Math.min(10, Math.max(1, Math.round(Number.isFinite(n) ? n : 5)));

/** A new event from a template. No pools, tracks or crates are created: templates only suggest shape and restrictions. */
export function eventFromTemplate(name: string, templateId: string | null, now = Date.now()): EventDoc {
  const t = templateById(templateId);
  return {
    id: newId("evt"), schemaVersion: 1, name: name.trim() || t?.name || "New event", status: "draft", favorite: false, createdAt: now, updatedAt: now, lastOpened: now, templateId: t?.id ?? null,
    profile: { ...emptyProfile(), ...(t?.profile ?? {}) }, restrictions: { ...defaultRestrictions(), ...(t?.restrictions ?? {}) },
    targetMinutes: t?.minutes ?? 120, coverageMultiplier: 2.5, pools: [], stages: (t?.stages ?? []).map(stageFrom), mustPlay: [], doNotPlay: [], requests: [], staged: [],
    prepNotes: t?.tasks.length ? `Suggested preparation:\n${t.tasks.map((x) => `• ${x}`).join("\n")}\nSuggested music pools to create: ${t.pools.join(", ")}` : "",
  };
}
