/**
 * Keyboard zones and the DJ FX keyboard (WP6). A split profile divides the keys into zones; each zone plays notes (with its own
 * octave and Smart Play choice), is silent, or turns every key into a DJ effect or motion on a chosen deck. All DJ effects go through
 * the existing application actions (`deckN.fx.echo`, `deckN.motion.brake`, ...), so they obey the same ownership and limits as any
 * controller. The module only decides *which* action a key means; the host dispatches it and releases it on key-up or Panic.
 */
export type ZoneRole = "play" | "off" | "fx" | "show";
export type FxTargetKind = "deck1" | "deck2" | "deck3" | "deck4" | "master" | "other";
export const FX_TARGETS: { id: FxTargetKind; label: string }[] = [
  { id: "master", label: "Master deck" }, { id: "other", label: "The other deck (not master)" },
  { id: "deck1", label: "Deck A" }, { id: "deck2", label: "Deck B" }, { id: "deck3", label: "Deck C" }, { id: "deck4", label: "Deck D" },
];

/** What a key in an FX zone does. `act` is the part after `deckN.`. */
export interface FxKey { id: string; label: string; act: string; group: "effect" | "motion" | "roll" | "pitch" }
export const FX_KEYS: FxKey[] = [
  { id: "echo", label: "Echo", act: "fx.echo", group: "effect" }, { id: "delay", label: "Delay", act: "fx.delay", group: "effect" }, { id: "reverb", label: "Reverb", act: "fx.reverb", group: "effect" },
  { id: "filter", label: "Filter", act: "fx.filter", group: "effect" }, { id: "flanger", label: "Flanger", act: "fx.flanger", group: "effect" }, { id: "phaser", label: "Phaser", act: "fx.phaser", group: "effect" },
  { id: "gate", label: "Gate", act: "fx.gate", group: "effect" }, { id: "crush", label: "Bit crusher", act: "fx.bitcrusher", group: "effect" }, { id: "robot", label: "Robot", act: "fx.robot", group: "effect" },
  { id: "roll1", label: "Beat roll 1", act: "beatloop.roll.1", group: "roll" }, { id: "roll05", label: "Beat roll ½", act: "beatloop.roll.0.5", group: "roll" }, { id: "roll025", label: "Beat roll ¼", act: "beatloop.roll.0.25", group: "roll" },
  { id: "pitchup", label: "Pitch +2", act: "pitchshift.up.2", group: "pitch" }, { id: "pitchdown", label: "Pitch −2", act: "pitchshift.down.2", group: "pitch" },
  { id: "reverse", label: "Reverse", act: "motion.reverse", group: "motion" }, { id: "brake", label: "Brake", act: "motion.brake", group: "motion" }, { id: "tape", label: "Tape stop", act: "motion.tape", group: "motion" },
  { id: "spin", label: "Backspin", act: "motion.spin", group: "motion" }, { id: "scratch", label: "Scratch", act: "motion.scratch", group: "motion" },
];
export const fxKeyById = (id: string): FxKey | undefined => FX_KEYS.find((k) => k.id === id);

export interface Zone {
  id: string; name: string;
  /** First and last physical MIDI note of the zone (inclusive). */
  lo: number; hi: number;
  role: ZoneRole;
  /** play: extra octaves for this zone only (−3…+3). */
  octave: number;
  /** play: false = keys play exactly the note pressed even while Smart Play is on (a bass zone beside a chord zone, for example). */
  smart: boolean;
  /** fx: which effect each key (counting up from `lo`) triggers, and which deck it acts on. show: the show preset ids (show.*) each key fires. */
  fx: string[];
  fxTarget: FxTargetKind;
}
export interface SplitProfile { id: string; name: string; factory: boolean; zones: Zone[] }

export type ZoneHit =
  | { kind: "play"; zone: Zone; shift: number; smart: boolean }
  | { kind: "off"; zone: Zone }
  | { kind: "fx"; zone: Zone; key: FxKey | null }
  | { kind: "show"; zone: Zone; presetId: string | null };

export interface DeckResolver { master(): number | null; count(): number }

/** Which deck number (1-based) an FX target means right now, or null when it can't be resolved (never guesses). */
export function resolveDeck(t: FxTargetKind, r: DeckResolver): number | null {
  const n = Math.max(2, r.count());
  if (t === "master") return r.master() === null ? null : r.master()! + 1;
  if (t === "other") { const m = r.master(); if (m === null) return null; const o = m === 0 ? 1 : 0; return o + 1; }
  const d = Number(t.slice(4)); return d >= 1 && d <= n ? d : null;
}
export const fxAction = (key: FxKey, deck: number): string => `deck${deck}.${key.act}`;

const clampi = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
export function sanitiseZone(x: unknown): Zone | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const lo = clampi(o.lo, 0, 0, 127), hi = clampi(o.hi, 127, 0, 127);
  return {
    id: typeof o.id === "string" && o.id ? o.id.slice(0, 40) : "z", name: typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 40) : "Zone", lo: Math.min(lo, hi), hi: Math.max(lo, hi),
    role: o.role === "off" || o.role === "fx" || o.role === "show" ? o.role : "play", octave: clampi(o.octave, 0, -3, 3), smart: o.smart !== false,
    fx: Array.isArray(o.fx) ? o.fx.filter((s): s is string => typeof s === "string" && (!!fxKeyById(s) || /^show\.[\w.-]{1,50}$/.test(s))).slice(0, 64) : [],
    fxTarget: FX_TARGETS.some((t) => t.id === o.fxTarget) ? (o.fxTarget as FxTargetKind) : "master",
  };
}
export function sanitiseSplit(x: unknown): SplitProfile | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id || !Array.isArray(o.zones)) return null;
  const zones = o.zones.slice(0, 16).map(sanitiseZone).filter((z): z is Zone => z !== null);
  return { id: o.id.slice(0, 60), name: typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 60) : "Split", factory: false, zones };
}
/** Overlaps are resolved by order (first zone wins); this reports them so the editor can warn instead of surprising the player. */
export function zoneOverlaps(zones: Zone[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < zones.length; i++) for (let j = i + 1; j < zones.length; j++) { const a = zones[i]!, b = zones[j]!; if (a.lo <= b.hi && b.lo <= a.hi) out.push(`“${a.name}” and “${b.name}” share keys ${Math.max(a.lo, b.lo)}–${Math.min(a.hi, b.hi)}; “${a.name}” wins.`); }
  return out;
}

const Z = (id: string, name: string, lo: number, hi: number, role: ZoneRole, extra: Partial<Zone> = {}): Zone => ({ id, name, lo, hi, role, octave: 0, smart: true, fx: [], fxTarget: "master", ...extra });
/** Original starting layouts for a 25-key (48–72) keyboard. */
export const FACTORY_SPLITS: SplitProfile[] = [
  { id: "split.whole", name: "Whole keyboard plays", factory: true, zones: [] },
  { id: "split.bass-lead", name: "Bass (low) + lead (high)", factory: true, zones: [Z("bass", "Bass", 0, 59, "play", { octave: -1, smart: false }), Z("lead", "Lead", 60, 127, "play")] },
  { id: "split.play-fx", name: "Play + DJ FX keys", factory: true, zones: [Z("play", "Play", 0, 63, "play"), Z("fx", "DJ FX", 64, 72, "fx", { fx: ["echo", "reverb", "filter", "flanger", "crush", "roll05", "roll025", "brake", "reverse"], fxTarget: "master" })] },
  { id: "split.show-keys", name: "Play + show keys", factory: true, zones: [Z("play", "Play", 0, 67, "play"), Z("show", "Show", 68, 71, "show", { fx: ["show.festival-buildup", "show.chord-visualiser", "show.drum-performance", "show.atmospheric-breakdown"] })] },
  { id: "split.fx-all", name: "DJ FX keyboard (all keys)", factory: true, zones: [Z("fx", "DJ FX", 0, 127, "fx", { fx: ["echo", "delay", "reverb", "filter", "flanger", "phaser", "gate", "crush", "robot", "roll1", "roll05", "roll025", "pitchup", "pitchdown", "reverse", "brake", "tape", "spin", "scratch"], fxTarget: "master" })] },
];

export class ZoneEngine {
  private zones: Zone[] = [];
  private id = "split.whole";
  private user: SplitProfile[] = [];
  constructor(private readonly store: { get(): string | null; set(v: string): boolean }, private readonly decks: DeckResolver, private readonly onChange: () => void = () => undefined) { this.load(); }
  private load(): void {
    try {
      const raw = this.store.get(); if (!raw) return;
      const o = JSON.parse(raw) as { active?: string; user?: unknown[] };
      this.user = (o.user ?? []).map(sanitiseSplit).filter((s): s is SplitProfile => s !== null).slice(0, 50);
      if (typeof o.active === "string") this.select(o.active, false);
    } catch { /* a bad store means the plain keyboard */ }
  }
  private save(): void { this.store.set(JSON.stringify({ active: this.id, user: this.user })); }
  all(): SplitProfile[] { return [...FACTORY_SPLITS, ...this.user]; }
  activeId(): string { return this.id; }
  active(): SplitProfile { return this.all().find((s) => s.id === this.id) ?? FACTORY_SPLITS[0]!; }
  select(id: string, persist = true): boolean { const s = this.all().find((x) => x.id === id); if (!s) return false; this.id = id; this.zones = s.zones.map((z) => ({ ...z })); if (persist) this.save(); this.onChange(); return true; }
  /** Save the current zones as a named profile (a copy of a factory one is made the first time it is edited). */
  saveAs(name: string, zones: Zone[]): SplitProfile {
    const s: SplitProfile = { id: `user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: name.trim().slice(0, 60) || "My split", factory: false, zones: zones.map(sanitiseZone).filter((z): z is Zone => z !== null).slice(0, 16) };
    this.user.push(s); this.select(s.id); return s;
  }
  update(zones: Zone[]): boolean { const a = this.active(); if (a.factory) return false; a.zones = zones.map(sanitiseZone).filter((z): z is Zone => z !== null).slice(0, 16); this.zones = a.zones.map((z) => ({ ...z })); this.save(); this.onChange(); return true; }
  /** Install a profile under its own id (package import). Factory profiles are never overwritten. */
  put(p: unknown): boolean { const c = sanitiseSplit(p); if (!c || FACTORY_SPLITS.some((f) => f.id === c.id)) return false; const n = { ...c, factory: false }; const i = this.user.findIndex((x) => x.id === n.id); if (i >= 0) this.user[i] = n; else this.user.push(n); this.save(); return true; }
  remove(id: string): void { this.user = this.user.filter((s) => s.id !== id); if (this.id === id) this.select("split.whole"); else this.save(); }
  current(): Zone[] { return this.zones; }
  /** What a physical key means now. With no zones every key plays normally. */
  resolve(note: number): ZoneHit | null {
    const z = this.zones.find((x) => note >= x.lo && note <= x.hi);
    if (!z) return this.zones.length ? { kind: "off", zone: { id: "none", name: "No zone", lo: note, hi: note, role: "off", octave: 0, smart: true, fx: [], fxTarget: "master" } } : null;
    if (z.role === "off") return { kind: "off", zone: z };
    if (z.role === "show") { const id = z.fx[note - z.lo]; return { kind: "show", zone: z, presetId: id && id.startsWith("show.") ? id : null }; }
    if (z.role === "fx") { const k = z.fx[note - z.lo]; return { kind: "fx", zone: z, key: k ? fxKeyById(k) ?? null : null }; }
    return { kind: "play", zone: z, shift: 12 * z.octave, smart: z.smart };
  }
  /** The action for an FX key, or null when its target deck can't be resolved. */
  actionFor(hit: Extract<ZoneHit, { kind: "fx" }>): string | null {
    if (!hit.key) return null;
    const d = resolveDeck(hit.zone.fxTarget, this.decks); return d === null ? null : fxAction(hit.key, d);
  }
}
