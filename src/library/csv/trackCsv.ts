/**
 * Spreadsheet round trip for track metadata (pure — no I/O, no UI).
 *
 * `buildCsv` writes one row per track with every field the app wants filled in; `planImport` reads an edited file back and works
 * out exactly which cells differ from what the library holds. Nothing is written here: the plan is shown to the user first and
 * applied through TrackIntelligenceStore (so provenance, Smart Crate refresh and persistence are reused). Audio files and their
 * embedded tags are never touched.
 */
import type { TrackInfo } from "../../core/engine/types";
import type { FieldProvenance, IntelligenceTag, TagCategory, TrackIntelligence } from "../TrackIntelligenceStore";
import { canonicalGenre } from "../assistant/classify";

export type ColumnKind = "info" | "int10" | "year" | "genre" | "text" | "enum" | "tags" | "notes" | "computed";
export interface CsvColumn {
  id: string;
  label: string;
  kind: ColumnKind;
  /** Read-only columns are for orientation: they are ignored on import. */
  editable: boolean;
  /** Counted by the AI Library Assistant as "missing" when blank. */
  needed: boolean;
  category?: TagCategory;
  field?: "genre" | "year" | "energy" | "danceability" | "familiarity" | "singalong" | "trackVersion" | "contentStatus" | "familySuitability" | "notes";
  /** Shown on the download page. */
  explain: string;
  example: string;
  allowed?: string[];
  aliases?: string[];
}

export const CSV_COLUMNS: CsvColumn[] = [
  { id: "ref", label: "ref", kind: "info", editable: false, needed: false, explain: "The track's unique identifier (its file location). Used to match each row back to the right track. Do not edit or delete this column.", example: "C:\\Music\\Artist - Title.mp3" },
  { id: "title", label: "title", kind: "info", editable: false, needed: false, explain: "Track title, from the file. For your reference only; changes here are ignored (edit tags in your file manager or the library).", example: "Dancing Queen" },
  { id: "artist", label: "artist", kind: "info", editable: false, needed: false, explain: "Artist, from the file. For your reference only; changes are ignored.", example: "ABBA" },
  { id: "album", label: "album", kind: "info", editable: false, needed: false, explain: "Album, from the file. For your reference only.", example: "Arrival" },
  { id: "duration", label: "duration", kind: "info", editable: false, needed: false, explain: "Length as minutes:seconds. For your reference only.", example: "3:51" },
  { id: "bpm", label: "bpm", kind: "info", editable: false, needed: false, explain: "Tempo found by audio analysis, if the track has been analysed. For your reference only.", example: "100" },
  { id: "musical_key", label: "musical_key", kind: "info", editable: false, needed: false, explain: "Musical key found by audio analysis (Camelot notation). For your reference only.", example: "8A" },
  { id: "energy_audio_estimate", label: "energy_audio_estimate", kind: "info", editable: false, needed: false, explain: "The app's own 1–10 estimate of energy from the audio. Shown so you can judge the track; it is NOT your rating. Put your own rating in the energy column.", example: "6" },
  { id: "missing", label: "missing", kind: "computed", editable: false, needed: false, explain: "A list of the needed columns that are still blank for this track. Filter on this column to see what to fill in. Recalculated by the app, ignored on import.", example: "genre; year; mood" },

  { id: "genre", label: "genre", kind: "genre", editable: true, needed: true, field: "genre", explain: "The main genre. The app's standard list is used for filters and Smart Crates, and common spellings such as “Hip Hop” are matched to it (e.g. Hip-Hop). Any other genre you type is kept exactly as written. Starts with the genre in the file's own tags if it has one.", example: "Disco", aliases: ["genre"] },
  { id: "year", label: "year", kind: "year", editable: true, needed: true, field: "year", explain: "Original release year as four digits, 1900 to next year. Starts with the year in the file's tags if it has one.", example: "1976" },
  { id: "energy", label: "energy", kind: "int10", editable: true, needed: true, field: "energy", explain: "Your DJ energy rating, a whole number from 1 (very calm) to 10 (peak-time). Blank means you have not rated it yet — the audio estimate is shown separately and is not copied here.", example: "7" },
  { id: "danceability", label: "danceability", kind: "int10", editable: true, needed: false, field: "danceability", explain: "How easy the track is to dance to, 1 (hard) to 10 (everyone gets up). Optional.", example: "8" },
  { id: "familiarity", label: "familiarity", kind: "int10", editable: true, needed: true, field: "familiarity", explain: "How well-known the track is to a typical audience, 1 (obscure) to 10 (everyone knows it).", example: "9" },
  { id: "singalong", label: "singalong", kind: "int10", editable: true, needed: true, field: "singalong", explain: "How likely a crowd is to sing along, 1 (never) to 10 (always).", example: "8", aliases: ["sing-along", "sing along"] },
  { id: "track_version", label: "track_version", kind: "text", editable: true, needed: false, field: "trackVersion", explain: "Which version this is. Suggested values: Original, Radio Edit, Clean Edit, Explicit Version, Extended Mix, Remix, Mashup, Live Version, Instrumental, Acapella, Cover, Rework. Optional.", example: "Extended Mix", aliases: ["track version", "version"] },
  { id: "content_status", label: "content_status", kind: "enum", editable: true, needed: true, field: "contentStatus", allowed: ["clean", "explicit", "unverified"], explain: "Whether the lyrics are suitable to play without a warning. Use clean, explicit, or unverified if you have not checked. Event “clean only” rules rely on this, so only mark clean when you are sure.", example: "clean", aliases: ["content status", "content"] },
  { id: "family_suitability", label: "family_suitability", kind: "enum", editable: true, needed: false, field: "familySuitability", allowed: ["approved", "unsuitable", "unreviewed"], explain: "Your own decision about family events: approved, unsuitable, or unreviewed. Family-friendly events only ever include tracks you have marked approved. Optional.", example: "approved", aliases: ["family suitability", "family"] },
  { id: "subgenre", label: "subgenre", kind: "tags", editable: true, needed: false, category: "subgenre", explain: "Finer genre labels. Separate several with a semicolon (;). Optional.", example: "Eurodisco; Nu-Disco", aliases: ["subgenres"] },
  { id: "mood", label: "mood", kind: "tags", editable: true, needed: true, category: "mood", explain: "The feel of the track, for example Happy, Euphoric, Chill, Dark. Separate several with a semicolon (;).", example: "Happy; Feel Good", aliases: ["moods"] },
  { id: "set_suitability", label: "set_suitability", kind: "tags", editable: true, needed: true, category: "set", explain: "Where in a set it works: Arrival, Background, Warm Up, Get Them Dancing, Build Energy, Peak Time, Floor Filler, Sing-Along, Closing Anthem, Wind Down and so on. Separate several with a semicolon (;).", example: "Floor Filler; Peak Time", aliases: ["set suitability", "set"] },
  { id: "audience", label: "audience", kind: "tags", editable: true, needed: true, category: "audience", explain: "Who it suits: Children, Teenagers, Young Adults, Adults, Older Adults, Mixed Ages, Family Audience. Separate several with a semicolon (;).", example: "Adults; Mixed Ages", aliases: ["audiences"] },
  { id: "occasion", label: "occasion", kind: "tags", editable: true, needed: true, category: "occasion", explain: "Events it suits: Wedding, Birthday Party, School Disco, Christmas Party, Club, Corporate Event and so on. Separate several with a semicolon (;).", example: "Wedding; Birthday Party", aliases: ["occasions"] },
  { id: "characteristic", label: "characteristic", kind: "tags", editable: true, needed: false, category: "characteristic", explain: "Useful musical traits: Strong Intro, Big Chorus, Big Drop, Easy to Mix, Anthem and so on. Separate several with a semicolon (;). Optional.", example: "Big Chorus; Anthem", aliases: ["characteristics", "musical characteristics"] },
  { id: "notes", label: "notes", kind: "notes", editable: true, needed: false, field: "notes", explain: "Your free-text notes about the track. Optional.", example: "Great after a slow song" },
];

const EDITABLE = CSV_COLUMNS.filter((c) => c.editable);
export const NEEDED_COLUMNS = CSV_COLUMNS.filter((c) => c.needed);

/* ------------------------------------------------------------------ CSV text ------------------------------------------------------------------ */

const quote = (v: string) => (/[",\r\n]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** RFC 4180 parser. Handles a leading byte-order mark, quoted cells with commas, quotes and line breaks, and CRLF/LF/CR endings. */
export function parseCsv(text: string): string[][] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, rows: string[][] = [];
  let row: string[] = [], cell = "", q = false, i = 0, any = false;
  const endCell = () => { row.push(cell); cell = ""; any = true; };
  const endRow = () => { if (any || cell !== "") { endCell(); rows.push(row); } row = []; any = false; };
  while (i < s.length) {
    const c = s[i]!;
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i += 2; continue; } q = false; i++; continue; }
      cell += c; i++; continue;
    }
    if (c === '"' && cell === "") { q = true; any = true; i++; continue; }
    if (c === ",") { endCell(); i++; continue; }
    if (c === "\r") { endRow(); i += s[i + 1] === "\n" ? 2 : 1; continue; }
    if (c === "\n") { endRow(); i++; continue; }
    cell += c; i++;
  }
  if (any || cell !== "") endRow();
  return rows.filter((r) => r.some((x) => x.trim() !== "") || r.length > 1);
}

/** Excel-friendly: UTF-8 with a byte-order mark and CRLF line endings. */
export const toCsvText = (rows: string[][]) => "\uFEFF" + rows.map((r) => r.map(quote).join(",")).join("\r\n") + "\r\n";

/* ------------------------------------------------------------------ export ------------------------------------------------------------------ */

export interface IntelLike { get(ref: string): TrackIntelligence; getState(): { tags: IntelligenceTag[] } }

const clock = (ms?: number) => { if (!ms || ms <= 0) return ""; const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** The value a track currently shows for each editable column (stored value, falling back to the file's own tag for genre/year). */
export function currentValues(t: TrackInfo, rec: TrackIntelligence, tagNames: Map<string, IntelligenceTag>): Record<string, string> {
  const byCat = (cat: TagCategory) => rec.tagIds.map((id) => tagNames.get(id)).filter((x): x is IntelligenceTag => !!x && x.category === cat).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)).map((x) => x.name).join("; ");
  const v: Record<string, string> = {
    genre: rec.genre ?? t.genre ?? "", year: String(rec.year ?? t.year ?? "").replace(/^0$/, ""),
    energy: rec.energy == null ? "" : String(rec.energy), danceability: rec.danceability == null ? "" : String(rec.danceability),
    familiarity: rec.familiarity == null ? "" : String(rec.familiarity), singalong: rec.singalong == null ? "" : String(rec.singalong),
    track_version: rec.trackVersion ?? "", content_status: rec.contentStatus, family_suitability: rec.familySuitability, notes: rec.notes ?? "",
  };
  for (const c of EDITABLE) if (c.kind === "tags" && c.category) v[c.id] = byCat(c.category);
  return v;
}

export function missingColumns(values: Record<string, string>): string[] {
  return NEEDED_COLUMNS.filter((c) => (c.id === "content_status" ? values[c.id] === "unverified" || !values[c.id] : !values[c.id]?.trim())).map((c) => c.label);
}

export function buildCsv(tracks: TrackInfo[], intel: IntelLike, opts: { onlyMissing?: boolean } = {}): { text: string; rows: number; total: number } {
  const tags = new Map(intel.getState().tags.map((t) => [t.id, t]));
  const out: string[][] = [CSV_COLUMNS.map((c) => c.label)];
  let n = 0;
  for (const t of tracks) {
    const rec = intel.get(t.ref), cur = currentValues(t, rec, tags), miss = missingColumns(cur);
    if (opts.onlyMissing && !miss.length) continue;
    const info: Record<string, string> = { ref: t.ref, title: t.title, artist: t.artist, album: t.album, duration: clock(t.durationMs), bpm: t.bpm ? String(Math.round(t.bpm * 10) / 10) : "", musical_key: t.camelot ?? t.key ?? "", energy_audio_estimate: t.energy != null ? String(Math.round(t.energy)) : "", missing: miss.join("; ") };
    out.push(CSV_COLUMNS.map((c) => (c.editable ? cur[c.id] ?? "" : info[c.id] ?? "")));
    n++;
  }
  return { text: toCsvText(out), rows: n, total: tracks.length };
}

/* ------------------------------------------------------------------ import ------------------------------------------------------------------ */

export interface CellChange { column: string; from: string; to: string; note?: string }
export interface RowPlan { ref: string; label: string; changes: CellChange[]; fields: Record<string, string | number>; tagEdits: { category: TagCategory; names: string[] }[] }
export interface ImportIssue { line: number; label: string; column?: string; message: string }
export interface ImportPlan {
  rows: RowPlan[];
  /** Tracks in the file that changed nothing. */
  unchanged: number;
  /** Rows that could not be matched to a track. */
  unmatched: ImportIssue[];
  /** Cells that were rejected, with the reason. The rest of that row is still applied. */
  rejected: ImportIssue[];
  /** Columns in the file that the app does not use. */
  ignoredColumns: string[];
  /** Needed columns that are missing from the file entirely. */
  missingColumns: string[];
  newTags: { category: TagCategory; name: string }[];
  changedCells: number;
  fatal: string | null;
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLocaleLowerCase();
const COLUMN_BY_KEY = new Map<string, CsvColumn>(CSV_COLUMNS.flatMap((c) => [[key(c.id), c] as const, ...(c.aliases ?? []).map((a) => [key(a), c] as const)]));

export const splitTags = (cell: string) => {
  const seen = new Set<string>(), out: string[] = [];
  for (const raw of cell.split(/[;|\n]/)) { const n = raw.trim().replace(/\s+/g, " ").slice(0, 60); if (n && !seen.has(norm(n))) { seen.add(norm(n)); out.push(n); } }
  return out;
};

export function planImport(text: string, tracks: TrackInfo[], intel: IntelLike, thisYear = new Date().getFullYear()): ImportPlan {
  const plan: ImportPlan = { rows: [], unchanged: 0, unmatched: [], rejected: [], ignoredColumns: [], missingColumns: [], newTags: [], changedCells: 0, fatal: null };
  const table = parseCsv(text);
  if (table.length < 2) return { ...plan, fatal: table.length ? "The file has a header row but no tracks." : "The file is empty." };
  const header = table[0]!.map((h) => h.trim()), cols: (CsvColumn | null)[] = header.map((h) => COLUMN_BY_KEY.get(key(h)) ?? null);
  plan.ignoredColumns = header.filter((h, i) => h && !cols[i]);
  const idx = new Map<string, number>();
  cols.forEach((c, i) => { if (c && !idx.has(c.id)) idx.set(c.id, i); });
  if (!idx.has("ref") && !(idx.has("title") && idx.has("artist"))) return { ...plan, fatal: "The file needs a “ref” column (or both “title” and “artist” columns) so each row can be matched to a track. Re-download the file and keep those columns." };
  if (![...idx.keys()].some((id) => EDITABLE.some((c) => c.id === id))) return { ...plan, fatal: "None of the columns in this file are fields the app uses. Re-download the file to get the right column names." };
  plan.missingColumns = NEEDED_COLUMNS.filter((c) => !idx.has(c.id)).map((c) => c.label);

  const byRef = new Map(tracks.map((t) => [t.ref, t])), byName = new Map<string, TrackInfo[]>();
  for (const t of tracks) { const k = `${norm(t.artist)}\u0000${norm(t.title)}`; byName.set(k, [...(byName.get(k) ?? []), t]); }
  const tagList = intel.getState().tags, tagById = new Map(tagList.map((t) => [t.id, t])), tagByName = new Map(tagList.map((t) => [`${t.category}\u0000${norm(t.name)}`, t]));
  const newTagKeys = new Set<string>(), seenRefs = new Set<string>();

  for (let r = 1; r < table.length; r++) {
    const cells = table[r]!, line = r + 1, get = (id: string) => (idx.has(id) ? (cells[idx.get(id)!] ?? "").trim() : "");
    const label = [get("artist"), get("title")].filter(Boolean).join(" – ") || get("ref") || `row ${line}`;
    let track = get("ref") ? byRef.get(get("ref")) : undefined;
    if (!track) {
      const cand = byName.get(`${norm(get("artist"))}\u0000${norm(get("title"))}`) ?? [];
      if (cand.length === 1 && (get("artist") || get("title"))) track = cand[0];
      else { plan.unmatched.push({ line, label, message: cand.length > 1 ? "Several tracks share this artist and title and the ref did not match, so it was skipped." : "No track in the library matches this row (it may have been removed or moved)." }); continue; }
    }
    if (seenRefs.has(track.ref)) { plan.unmatched.push({ line, label, message: "This track appears more than once in the file; only the first row was used." }); continue; }
    seenRefs.add(track.ref);

    const rec = intel.get(track.ref), cur = currentValues(track, rec, tagById), row: RowPlan = { ref: track.ref, label: `${track.artist ? track.artist + " – " : ""}${track.title}`, changes: [], fields: {}, tagEdits: [] };
    const reject = (c: CsvColumn, message: string) => plan.rejected.push({ line, label, column: c.label, message });

    for (const c of EDITABLE) {
      if (!idx.has(c.id)) continue;
      const raw = get(c.id);
      if (raw === "") continue; // blank never clears anything
      const before = cur[c.id] ?? "";
      if (c.kind !== "tags" && raw === before) continue; // untouched cell
      if (c.kind === "tags") {
        const names = splitTags(raw), have = splitTags(before);
        if (names.length === have.length && names.every((n) => have.some((h) => norm(h) === norm(n)))) continue;
        for (const n of names) {
          const existing = tagByName.get(`${c.category}\u0000${norm(n)}`);
          if (!existing && !newTagKeys.has(`${c.category}\u0000${norm(n)}`)) { newTagKeys.add(`${c.category}\u0000${norm(n)}`); plan.newTags.push({ category: c.category!, name: n }); }
        }
        row.tagEdits.push({ category: c.category!, names });
        row.changes.push({ column: c.label, from: before, to: names.join("; ") });
        continue;
      }
      let value: string | number = raw, note: string | undefined;
      if (c.kind === "int10") { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > 10) { reject(c, `“${raw}” is not a whole number from 1 to 10.`); continue; } value = n; }
      else if (c.kind === "year") { const n = Number(raw); if (!Number.isInteger(n) || n < 1900 || n > thisYear + 1) { reject(c, `“${raw}” is not a year between 1900 and ${thisYear + 1}.`); continue; } value = n; }
      else if (c.kind === "enum") { const v = raw.toLowerCase(); if (!c.allowed!.includes(v)) { reject(c, `“${raw}” is not one of: ${c.allowed!.join(", ")}.`); continue; } value = v; }
      else if (c.kind === "genre") { const g = canonicalGenre(raw); value = g ? g.genre : raw.replace(/\s+/g, " ").slice(0, 60); if (g && g.genre !== raw) note = `read as ${g.genre}`; }
      else if (c.kind === "text") value = raw.replace(/\s+/g, " ").slice(0, 60);
      else if (c.kind === "notes") value = raw.slice(0, 2000);
      if (String(value) === before || (c.kind === "genre" && norm(String(value)) === norm(before))) continue;
      row.fields[c.field!] = value;
      row.changes.push({ column: c.label, from: before, to: String(value), note });
    }
    if (row.changes.length) { plan.rows.push(row); plan.changedCells += row.changes.length; } else plan.unchanged++;
  }
  return plan;
}

export interface ApplyDeps {
  intel: IntelLike & {
    createTag(category: TagCategory, name: string): Promise<IntelligenceTag>;
    setFieldsMany(changes: { ref: string; fields?: Record<string, { value: unknown; provenance: FieldProvenance | null }>; addTagIds?: string[]; removeTagIds?: string[] }[]): Promise<number>;
  };
  now?: () => number;
  onProgress?: (done: number, total: number) => void;
  yieldFn?: () => Promise<void>;
}

/** Commit a plan in chunks (one transactional write each). Returns how many tracks were updated. */
export async function applyImport(plan: ImportPlan, deps: ApplyDeps, chunk = 500): Promise<{ updated: number; tagsCreated: number }> {
  const now = (deps.now ?? Date.now)(), prov = (): FieldProvenance => ({ source: "user-assigned", timestamp: now, confidence: null, verified: false });
  const tagId = new Map<string, string>();
  for (const t of deps.intel.getState().tags) tagId.set(`${t.category}\u0000${norm(t.name)}`, t.id);
  let created = 0;
  for (const n of plan.newTags) { const k = `${n.category}\u0000${norm(n.name)}`; if (!tagId.has(k)) { const t = await deps.intel.createTag(n.category, n.name); tagId.set(k, t.id); created++; } }
  const allTags = deps.intel.getState().tags;
  let updated = 0;
  for (let i = 0; i < plan.rows.length; i += chunk) {
    const batch = plan.rows.slice(i, i + chunk).map((row) => {
      const fields: Record<string, { value: unknown; provenance: FieldProvenance | null }> = {};
      for (const [f, v] of Object.entries(row.fields)) fields[f] = { value: v, provenance: prov() };
      const rec = deps.intel.get(row.ref), add: string[] = [], remove: string[] = [];
      for (const e of row.tagEdits) {
        const want = new Set(e.names.map((n) => tagId.get(`${e.category}\u0000${norm(n)}`)).filter((x): x is string => !!x));
        for (const id of want) add.push(id);
        for (const id of rec.tagIds) { const t = allTags.find((x) => x.id === id); if (t && t.category === e.category && !want.has(id)) remove.push(id); }
      }
      return { ref: row.ref, fields, addTagIds: add, removeTagIds: remove };
    });
    updated += await deps.intel.setFieldsMany(batch);
    deps.onProgress?.(Math.min(plan.rows.length, i + chunk), plan.rows.length);
    if (deps.yieldFn) await deps.yieldFn();
  }
  return { updated, tagsCreated: created };
}
