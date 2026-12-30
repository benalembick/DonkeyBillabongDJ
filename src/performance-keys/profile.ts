/**
 * Performance Keys keyboard profiles ("dbdj.pk-profile", schema 1): what a keyboard's controls are and what they drive.
 * Pure data + validation. Selectors use channel 0 = any channel. A control with no selector is "awaiting MIDI Learn".
 */
import type { KeyMsg } from "./midi";

export const PK_SCHEMA = 1;
export const PK_PROFILE_FORMAT = "dbdj.pk-profile";

export type ControlKind = "knob" | "slider" | "button" | "wheel" | "pedal" | "pad" | "octave";
export type Selector =
  | { type: "cc"; channel: number; cc: number }
  | { type: "bend"; channel: number }
  | { type: "note"; channel: number; note: number }
  | { type: "pressure"; channel: number }
  | { type: "program"; channel: number; program: number };

export interface ControlDef {
  id: string;
  label: string;
  kind: ControlKind;
  selector: Selector | null;
  /** "pk.*" parameter/action id from PK_TARGETS, "cmd:<action id>" for an existing app action, or null = unassigned. */
  target: string | null;
  invert?: boolean;
  /** Buttons: momentary (follows the press), toggle (each press flips in software), or latch (the hardware itself latches and sends 0/127 alternately: every message is one press). */
  behaviour?: "momentary" | "toggle" | "latch";
  /** True only once a real message from the physical device has been seen for this control. Factory profiles start false. */
  observed: boolean;
}

export type VelocityCurve = "linear" | "soft" | "hard";

export interface KeyboardProfile {
  format: typeof PK_PROFILE_FORMAT;
  schema: number;
  id: string;
  name: string;
  factory: boolean;
  favourite: boolean;
  /** Regular expressions (case-insensitive) matched against MIDI port names to pick this profile automatically. */
  deviceMatch: string[];
  keyCount: number;
  /** MIDI note of the lowest key at octave offset 0. */
  lowestNote: number;
  /** 0 = omni, otherwise the single channel notes are accepted on. */
  channel: number;
  velocitySensitive: boolean;
  fixedVelocity: number;
  velocityCurve: VelocityCurve;
  /** Software octave shift (−4…+4) and semitone transpose applied to sounding notes. */
  octave: number;
  transpose: number;
  controls: ControlDef[];
  notes?: string;
}

export interface PkTarget { id: string; label: string; kind: "param" | "action"; defaultValue?: number; bypassTakeover?: boolean }
export const PK_TARGETS: readonly PkTarget[] = [
  { id: "pk.filter.cutoff", label: "Filter cutoff", kind: "param", defaultValue: 0.9 },
  { id: "pk.filter.resonance", label: "Filter resonance", kind: "param", defaultValue: 0.2 },
  { id: "pk.attack", label: "Instrument attack", kind: "param", defaultValue: 0.5 },
  { id: "pk.release", label: "Instrument release", kind: "param", defaultValue: 0.5 },
  { id: "pk.reverb", label: "Reverb amount", kind: "param", defaultValue: 0.5 },
  { id: "pk.delay", label: "Delay amount", kind: "param", defaultValue: 0.5 },
  { id: "pk.fx.mix", label: "Performance FX mix", kind: "param", defaultValue: 0 },
  { id: "pk.arp.rate", label: "Arpeggiator rate", kind: "param", defaultValue: 0.5 },
  { id: "pk.volume", label: "Performance volume", kind: "param", defaultValue: 0.5 },
  { id: "pk.bend", label: "Pitch bend", kind: "param", defaultValue: 0.5, bypassTakeover: true },
  { id: "pk.mod", label: "Modulation / expression macro", kind: "param", defaultValue: 0, bypassTakeover: true },
  { id: "pk.sustain", label: "Sustain pedal", kind: "action" },
  { id: "pk.panic", label: "Performance Panic", kind: "action" },
  { id: "pk.octave.up", label: "Octave up (software)", kind: "action" },
  { id: "pk.octave.down", label: "Octave down (software)", kind: "action" },
  { id: "pk.mode.smart", label: "Smart Play", kind: "action" },
  { id: "pk.mode.chords", label: "One-Finger Chords", kind: "action" },
  { id: "pk.mode.remix", label: "Live Remix", kind: "action" },
  { id: "pk.mode.sampler", label: "Sampler and Drums", kind: "action" },
  { id: "pk.mode.fx", label: "DJ FX", kind: "action" },
  { id: "pk.preset.next", label: "Next instrument / preset", kind: "action" },
  { id: "pk.arp.toggle", label: "Arpeggiator toggle", kind: "action" },
];
export const targetMeta = (id: string | null): PkTarget | null => (id ? PK_TARGETS.find((t) => t.id === id) ?? null : null);
export const isCmdTarget = (t: string | null): t is string => !!t && t.startsWith("cmd:");

export function selectorMatches(sel: Selector, m: KeyMsg): boolean {
  const chOk = (c: number) => sel.channel === 0 || sel.channel === c;
  switch (sel.type) {
    case "cc": return m.t === "cc" && m.cc === sel.cc && chOk(m.ch);
    case "bend": return m.t === "bend" && chOk(m.ch);
    case "note": return (m.t === "noteOn" || m.t === "noteOff") && m.note === sel.note && chOk(m.ch);
    case "pressure": return m.t === "pressure" && chOk(m.ch);
    case "program": return m.t === "program" && m.program === sel.program && chOk(m.ch);
  }
}

/** A selector learned from a message (channel kept exact). Note-offs and non-control messages learn nothing. */
export function selectorFromMessage(m: KeyMsg): Selector | null {
  switch (m.t) {
    case "cc": return { type: "cc", channel: m.ch, cc: m.cc };
    case "bend": return { type: "bend", channel: m.ch };
    case "noteOn": return { type: "note", channel: m.ch, note: m.note };
    case "pressure": return { type: "pressure", channel: m.ch };
    case "program": return { type: "program", channel: m.ch, program: m.program };
    default: return null;
  }
}

export function describeSelector(s: Selector | null): string {
  if (!s) return "not learned";
  const ch = s.channel === 0 ? "any ch" : `ch${s.channel}`;
  switch (s.type) {
    case "cc": return `CC ${s.cc} · ${ch}`;
    case "bend": return `Pitch bend · ${ch}`;
    case "note": return `Note ${s.note} · ${ch}`;
    case "pressure": return `Pressure · ${ch}`;
    case "program": return `Program ${s.program} · ${ch}`;
  }
}

export const selectorKeyOf = (s: Selector): string => {
  switch (s.type) {
    case "cc": return `cc:${s.cc}`;
    case "bend": return "bend";
    case "note": return `note:${s.note}`;
    case "pressure": return "pressure";
    case "program": return `program:${s.program}`;
  }
};

// ───────────────────────────── validation ─────────────────────────────

const int = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
const str = (v: unknown, d: string, max = 80): string => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : d);

function sanitiseSelector(x: unknown): Selector | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const channel = int(o.channel, 0, 0, 16);
  switch (o.type) {
    case "cc": return { type: "cc", channel, cc: int(o.cc, 0, 0, 127) };
    case "bend": return { type: "bend", channel };
    case "note": return { type: "note", channel, note: int(o.note, 0, 0, 127) };
    case "pressure": return { type: "pressure", channel };
    case "program": return { type: "program", channel, program: int(o.program, 0, 0, 127) };
    default: return null;
  }
}

const KINDS: readonly ControlKind[] = ["knob", "slider", "button", "wheel", "pedal", "pad", "octave"];

export type ValidateResult = { ok: true; profile: KeyboardProfile; warnings: string[] } | { ok: false; errors: string[] };

/** Accepts the current schema (and rejects newer ones: refusing is safer than guessing). Unknown fields are dropped. */
export function validateProfile(raw: unknown): ValidateResult {
  if (!raw || typeof raw !== "object") return { ok: false, errors: ["Not a profile object"] };
  const o = raw as Record<string, unknown>;
  const schema = typeof o.schema === "number" ? o.schema : 1;
  if (schema > PK_SCHEMA) return { ok: false, errors: [`Profile schema ${schema} is newer than this app understands (${PK_SCHEMA})`] };
  if (typeof o.id !== "string" || !o.id) return { ok: false, errors: ["Profile has no id"] };
  const warnings: string[] = [];
  const controls: ControlDef[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(o.controls)) return { ok: false, errors: ["Profile has no controls list"] };
  for (const c of o.controls.slice(0, 128)) {
    if (!c || typeof c !== "object") { warnings.push("Skipped a malformed control"); continue; }
    const r = c as Record<string, unknown>;
    const id = str(r.id, "", 40);
    if (!id || seen.has(id)) { warnings.push(`Skipped a control with a missing or duplicate id (${id || "?"})`); continue; }
    seen.add(id);
    const target = typeof r.target === "string" && r.target ? r.target.slice(0, 120) : null;
    controls.push({
      id, label: str(r.label, id, 40), kind: KINDS.includes(r.kind as ControlKind) ? (r.kind as ControlKind) : "knob",
      selector: sanitiseSelector(r.selector), target, invert: r.invert === true, behaviour: r.behaviour === "toggle" ? "toggle" : r.behaviour === "latch" ? "latch" : "momentary", observed: r.observed === true,
    });
  }
  const patterns = Array.isArray(o.deviceMatch) ? o.deviceMatch.filter((p): p is string => typeof p === "string").slice(0, 8) : [];
  const good: string[] = [];
  for (const p of patterns) { try { new RegExp(p, "i"); good.push(p); } catch { warnings.push(`Ignored invalid device pattern "${p}"`); } }
  const curve: VelocityCurve = o.velocityCurve === "soft" || o.velocityCurve === "hard" ? o.velocityCurve : "linear";
  return {
    ok: true, warnings,
    profile: {
      format: PK_PROFILE_FORMAT, schema: PK_SCHEMA, id: o.id.slice(0, 80), name: str(o.name, "Untitled profile"), factory: o.factory === true, favourite: o.favourite === true,
      deviceMatch: good, keyCount: int(o.keyCount, 25, 1, 128), lowestNote: int(o.lowestNote, 48, 0, 127), channel: int(o.channel, 0, 0, 16),
      velocitySensitive: o.velocitySensitive !== false, fixedVelocity: int(o.fixedVelocity, 100, 1, 127), velocityCurve: curve,
      octave: int(o.octave, 0, -4, 4), transpose: int(o.transpose, 0, -12, 12), controls, ...(typeof o.notes === "string" ? { notes: o.notes.slice(0, 600) } : {}),
    },
  };
}

// ───────────────────────────── factory profiles ─────────────────────────────

const C = (id: string, label: string, kind: ControlKind, selector: Selector | null, target: string | null, extra: Partial<ControlDef> = {}): ControlDef => ({ id, label, kind, selector, target, observed: false, ...extra });
const seen = (c: ControlDef): ControlDef => ({ ...c, observed: true });

// Observed on a real UMX25 (port "UMX 25", Windows, 2026-12-29), all on MIDI channel 1.
const UMX25_KNOBS: [string, number, string][] = [["r1", 91, "pk.filter.cutoff"], ["r2", 93, "pk.filter.resonance"], ["r3", 74, "pk.attack"], ["r4", 71, "pk.release"], ["r5", 73, "pk.reverb"], ["r6", 75, "pk.delay"], ["r7", 72, "pk.fx.mix"], ["r8", 10, "pk.arp.rate"]];
// B1–B6 latch in hardware (0/127 alternate). B7 sends CC 7 = 0 and B8 sends CC 10 = 64 every press: those share numbers with the slider and
// knob R8, so they cannot be told apart and are left unassigned (re-program them with the unit's ASSIGN mode, then Learn).
const UMX25_BUTTONS: [string, number | null, string][] = [["b1", 97, "pk.mode.smart"], ["b2", 96, "pk.mode.chords"], ["b3", 66, "pk.mode.remix"], ["b4", 67, "pk.mode.sampler"], ["b5", 64, "pk.mode.fx"], ["b6", 65, "pk.preset.next"], ["b7", null, "pk.arp.toggle"], ["b8", null, "pk.panic"]];

export const UMX25_PROFILE_ID = "factory.behringer-umx25";
export const GENERIC_PROFILE_ID = "factory.generic-keyboard";

export function factoryProfiles(): KeyboardProfile[] {
  const umx: KeyboardProfile = {
    format: PK_PROFILE_FORMAT, schema: PK_SCHEMA, id: UMX25_PROFILE_ID, name: "Behringer U-Control UMX25", factory: true, favourite: false,
    deviceMatch: ["UMX\\s?25", "U-?CONTROL"], keyCount: 25, lowestNote: 48, channel: 0, velocitySensitive: true, fixedVelocity: 100, velocityCurve: "linear", octave: 0, transpose: 0,
    notes: "Captured from a real UMX25 on Windows (port name \"UMX 25\", channel 1; notes 48–72). Pitch bend is 14-bit; mod wheel CC 1; slider CC 7; 8 knobs and 6 latching buttons send the CCs shown. Buttons B7 (CC 7) and B8 (CC 10) share numbers with the slider and knob R8, so they are unassigned: there is no hardware Panic button by default (use the on-screen PANIC or re-program B8 with the unit's ASSIGN mode). The octave buttons send NO MIDI: they shift the note numbers inside the keyboard, so the app cannot see the hardware octave. No sustain pedal default (B5 uses CC 64).",
    controls: [
      seen(C("bend", "Pitch bend wheel", "wheel", { type: "bend", channel: 0 }, "pk.bend")),
      seen(C("mod", "Modulation wheel", "wheel", { type: "cc", channel: 0, cc: 1 }, "pk.mod")),
      seen(C("slider", "Slider (volume)", "slider", { type: "cc", channel: 0, cc: 7 }, "pk.volume")),
      C("oct-down", "Octave down (internal to keyboard; sends no MIDI)", "octave", null, null),
      C("oct-up", "Octave up (internal to keyboard; sends no MIDI)", "octave", null, null),
      ...UMX25_KNOBS.map(([id, ccNum, t], i) => seen(C(id, `Rotary ${i + 1}`, "knob", { type: "cc", channel: 0, cc: ccNum }, t))),
      ...UMX25_BUTTONS.map(([id, ccNum, t], i) => { const c = C(id, `Button ${i + 1}`, "button", ccNum === null ? null : { type: "cc", channel: 0, cc: ccNum }, t, { behaviour: ccNum === null ? "momentary" : "latch" }); return ccNum === null ? c : seen(c); }),
    ],
  };
  const generic: KeyboardProfile = {
    format: PK_PROFILE_FORMAT, schema: PK_SCHEMA, id: GENERIC_PROFILE_ID, name: "Generic MIDI keyboard", factory: true, favourite: false,
    deviceMatch: [], keyCount: 61, lowestNote: 36, channel: 0, velocitySensitive: true, fixedVelocity: 100, velocityCurve: "linear", octave: 0, transpose: 0,
    notes: "Standard General-MIDI-style controls: pitch bend, mod wheel CC 1, volume CC 7, sustain CC 64. Extra knobs and buttons: use MIDI Learn.",
    controls: [
      C("bend", "Pitch bend", "wheel", { type: "bend", channel: 0 }, "pk.bend"),
      C("mod", "Modulation wheel", "wheel", { type: "cc", channel: 0, cc: 1 }, "pk.mod"),
      C("volume", "Volume (CC 7)", "slider", { type: "cc", channel: 0, cc: 7 }, "pk.volume"),
      C("sustain", "Sustain pedal", "pedal", { type: "cc", channel: 0, cc: 64 }, "pk.sustain"),
    ],
  };
  return [umx, generic];
}

export const cloneProfile = (p: KeyboardProfile): KeyboardProfile => JSON.parse(JSON.stringify(p)) as KeyboardProfile;
