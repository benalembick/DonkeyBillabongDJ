/**
 * Pad actions for the Performance Keys profile (WP13). Pads only call the PkPadControl port, an adapter over the same Performance
 * Keys services the on-screen keyboard and the UMX25 use, so Smart Play, zones, the beat engine, macros and sessions behave exactly
 * as they do from the keyboard. Nothing here touches lighting outputs, and no second MIDI connection is made.
 */
import { OFF, SEMANTIC, dim, lit, type ActionContext, type PadActionRegistry } from "./registry";

/** What the Launchpad needs from Performance Keys (structural, so tests can fake it). */
export interface PkPadControl {
  noteDown(note: number): void;
  noteUp(note: number): void;
  held(note: number): boolean;
  drumHit(pitch: number): void;
  drumsOn(): boolean;
  setDrums(on: boolean): void;
  fill(id: string): void;
  smartMode(): string;
  setSmartMode(m: string): void;
  rhythmMode(): string;
  setRhythmMode(m: string): void;
  arpMode(): string;
  setArpMode(m: string): void;
  styles(): { id: string; name: string }[];
  styleId(): string;
  setStyle(id: string): void;
  /** What pad N of the active sound set plays (note and name), or null. */
  sample(index: number): { note: number; name: string } | null;
  sessions(): { id: string; name: string; active: boolean }[];
  recallSession(id: string): void;
  instruments(): { id: string; name: string; active: boolean }[];
  selectInstrument(id: string): void;
  macros(): { id: string; name: string; amount: number }[];
  setMacro(id: string, amount: number): void;
  panic(): void;
  on(event: "change", l: () => void): () => void;
}

const K = (ctx: ActionContext) => ctx.host.keys ?? null;
const num = (ctx: ActionContext, k: string, d: number) => { const n = Number(ctx.params[k]); return Number.isFinite(n) ? n : d; };
const str = (ctx: ActionContext, k: string) => String(ctx.params[k] ?? "");
const none = "Performance Keys isn't available";
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteLabel = (n: number): string => `${NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
export const SMART_MODES = ["traditional", "scale-lock", "easy-play", "pentatonic", "root", "chord-tone", "one-finger", "progression"] as const;
export const RHYTHM_MODES = ["off", "arp", "pattern", "accompaniment"] as const;
export const ARP_MODES = ["up", "down", "updown", "downup", "random", "played", "chord", "octaves"] as const;
const SMART_LABEL: Record<string, string> = { traditional: "Normal", "scale-lock": "Scale", "easy-play": "Easy", pentatonic: "Penta", root: "Root", "chord-tone": "Chord tn", "one-finger": "1-finger", progression: "Prog" };
const ARP_LABEL: Record<string, string> = { up: "Up", down: "Down", updown: "Up-Dn", downup: "Dn-Up", random: "Rand", played: "Played", chord: "Chord", octaves: "Octs" };
const RHYTHM_LABEL: Record<string, string> = { off: "Beat off", arp: "Arp", pattern: "Pattern", accompaniment: "Backing" };
const PINK = "#e040a0";

function choiceAction(registry: PadActionRegistry, id: string, label: string, choices: readonly string[], labels: Record<string, string>, cur: (k: PkPadControl) => string, set: (k: PkPadControl, v: string) => void, colour: string): void {
  registry.register({
    id, label, group: "Performance Keys", description: `${label}: press to switch. The lit pad is the one in use.`,
    params: [{ key: "value", label, kind: "choice", choices, labels, default: choices[0]! }], behaviour: "press",
    padLabel: (ctx) => labels[str(ctx, "value")] ?? str(ctx, "value"), availability: (ctx) => (K(ctx) ? null : none),
    feedback: (ctx) => { const k = K(ctx); if (!k) return OFF; return cur(k) === str(ctx, "value") ? lit(colour) : dim(colour, 0.35); },
    press: (ctx) => { const k = K(ctx); if (k) set(k, str(ctx, "value")); },
  });
}

export function registerKeysActions(registry: PadActionRegistry): void {
  registry.register({
    id: "pk.note", label: "Play a key", group: "Performance Keys", description: "Plays one note through Smart Play and the keyboard zones, like pressing that key. Held while the pad is down.",
    params: [{ key: "note", label: "MIDI note", kind: "choice", choices: Array.from({ length: 128 }, (_, i) => i), default: 60 }], behaviour: "momentary",
    padLabel: (ctx) => noteLabel(num(ctx, "note", 60)), availability: (ctx) => (K(ctx) ? null : none),
    feedback: (ctx) => { const k = K(ctx); if (!k) return OFF; const n = num(ctx, "note", 60); return k.held(n) ? lit(SEMANTIC.playing) : lit(ctx.colour ?? ([1, 3, 6, 8, 10].includes(n % 12) ? "#3a3a60" : "#8c8cc8")); },
    press: (ctx) => K(ctx)?.noteDown(num(ctx, "note", 60)), release: (ctx) => K(ctx)?.noteUp(num(ctx, "note", 60)),
  });
  registry.register({
    id: "pk.drum", label: "Drum hit", group: "Performance Keys", description: "Hits one sound of the drum kit (General MIDI note numbers), at any time, on top of the beat engine.",
    params: [{ key: "pitch", label: "Drum note", kind: "choice", choices: Array.from({ length: 48 }, (_, i) => 36 + i), default: 36 }], behaviour: "press",
    padLabel: (ctx) => { const p = num(ctx, "pitch", 36); return ({ 36: "Kick", 38: "Snare", 39: "Clap", 42: "Hat", 46: "Open", 49: "Crash", 51: "Ride", 37: "Rim", 41: "Tom L", 45: "Tom M", 48: "Tom H", 56: "Cowbell", 70: "Shaker" } as Record<number, string>)[p] ?? noteLabel(p); },
    availability: (ctx) => (K(ctx) ? null : none), feedback: (ctx) => (K(ctx) ? lit(ctx.colour ?? "#ff8040") : OFF), press: (ctx) => K(ctx)?.drumHit(num(ctx, "pitch", 36)),
  });
  registry.register({
    id: "pk.drums", label: "Drum machine on / off", group: "Performance Keys", description: "Starts or stops the drum machine pattern. It never starts by itself.",
    params: [], behaviour: "press", padLabel: () => "DRUMS", availability: (ctx) => (K(ctx) ? null : none),
    feedback: (ctx) => { const k = K(ctx); return !k ? OFF : k.drumsOn() ? lit(SEMANTIC.playing, "pulse") : dim("#ff8040", 0.4); }, press: (ctx) => { const k = K(ctx); if (k) k.setDrums(!k.drumsOn()); },
  });
  registry.register({
    id: "pk.fill", label: "Drum fill", group: "Performance Keys", description: "Plays a drum fill at the next bar (the drum machine must be on).",
    params: [{ key: "fill", label: "Fill", kind: "choice", choices: ["fill-snare", "fill-toms", "fill-sync"], labels: { "fill-snare": "Snare", "fill-toms": "Toms", "fill-sync": "Sync" }, default: "fill-snare" }], behaviour: "press",
    padLabel: (ctx) => `Fill ${({ "fill-snare": "snr", "fill-toms": "tom", "fill-sync": "syn" } as Record<string, string>)[str(ctx, "fill")] ?? ""}`, availability: (ctx) => (K(ctx)?.drumsOn() ? null : "The drum machine is off"),
    feedback: (ctx) => (K(ctx)?.drumsOn() ? lit("#ffc040") : dim("#ffc040", 0.15)), press: (ctx) => K(ctx)?.fill(str(ctx, "fill")),
  });
  registry.register({
    id: "pk.sample", label: "Sample pad", group: "Performance Keys", description: "Plays pad N of the active sound set (a kit pad, a pitched note or a slice) through the keys.",
    params: [{ key: "index", label: "Pad", kind: "choice", choices: Array.from({ length: 32 }, (_, i) => i + 1), default: 1 }], behaviour: "momentary",
    padLabel: (ctx) => K(ctx)?.sample(num(ctx, "index", 1) - 1)?.name.slice(0, 8) ?? `S${num(ctx, "index", 1)}`,
    availability: (ctx) => { const k = K(ctx); return !k ? none : k.sample(num(ctx, "index", 1) - 1) ? null : "No sound on this pad: pick a sound set in the Keys → Sampler panel"; },
    feedback: (ctx) => { const k = K(ctx), s = k?.sample(num(ctx, "index", 1) - 1); return !k || !s ? lit(SEMANTIC.empty) : k.held(s.note) ? lit(SEMANTIC.playing) : lit(ctx.colour ?? "#ffb020"); },
    press: (ctx) => { const s = K(ctx)?.sample(num(ctx, "index", 1) - 1); if (s) K(ctx)!.noteDown(s.note); }, release: (ctx) => { const s = K(ctx)?.sample(num(ctx, "index", 1) - 1); if (s) K(ctx)!.noteUp(s.note); },
  });
  choiceAction(registry, "pk.smartmode", "Playing mode", SMART_MODES, SMART_LABEL, (k) => k.smartMode(), (k, v) => k.setSmartMode(v), "#40c0ff");
  choiceAction(registry, "pk.rhythmmode", "Beat engine mode", RHYTHM_MODES, RHYTHM_LABEL, (k) => k.rhythmMode(), (k, v) => k.setRhythmMode(v), PINK);
  choiceAction(registry, "pk.arpmode", "Arpeggio pattern", ARP_MODES, ARP_LABEL, (k) => k.arpMode(), (k, v) => k.setArpMode(v), "#a070ff");
  registry.register({
    id: "pk.style", label: "Backing style", group: "Performance Keys", description: "Picks the Nth backing style (house, disco, trance…) for accompaniment.",
    params: [{ key: "index", label: "Style", kind: "choice", choices: Array.from({ length: 16 }, (_, i) => i + 1), default: 1 }], behaviour: "press",
    padLabel: (ctx) => K(ctx)?.styles()[num(ctx, "index", 1) - 1]?.name.slice(0, 8) ?? "—", availability: (ctx) => (K(ctx)?.styles()[num(ctx, "index", 1) - 1] ? null : "No such style"),
    feedback: (ctx) => { const k = K(ctx), s = k?.styles()[num(ctx, "index", 1) - 1]; return !k || !s ? OFF : s.id === k.styleId() ? lit(PINK) : dim(PINK, 0.3); }, press: (ctx) => { const s = K(ctx)?.styles()[num(ctx, "index", 1) - 1]; if (s) K(ctx)!.setStyle(s.id); },
  });
  registry.register({
    id: "pk.session", label: "Recall a session", group: "Performance Keys", description: "Recalls the Nth saved session on the next beat boundary of your choice is set in the Keys panel; here it switches at once. Held notes and running patterns are released first.",
    params: [{ key: "index", label: "Session", kind: "choice", choices: Array.from({ length: 16 }, (_, i) => i + 1), default: 1 }], behaviour: "press",
    padLabel: (ctx) => K(ctx)?.sessions()[num(ctx, "index", 1) - 1]?.name.slice(0, 8) ?? "—", availability: (ctx) => (K(ctx)?.sessions()[num(ctx, "index", 1) - 1] ? null : "No such session"),
    feedback: (ctx) => { const s = K(ctx)?.sessions()[num(ctx, "index", 1) - 1]; return !s ? OFF : s.active ? lit("#40e0a0") : dim("#40e0a0", 0.35); }, press: (ctx) => { const s = K(ctx)?.sessions()[num(ctx, "index", 1) - 1]; if (s) K(ctx)!.recallSession(s.id); },
  });
  registry.register({
    id: "pk.instrument", label: "Choose an instrument", group: "Performance Keys", description: "Selects the Nth instrument sound.",
    params: [{ key: "index", label: "Instrument", kind: "choice", choices: Array.from({ length: 32 }, (_, i) => i + 1), default: 1 }], behaviour: "press",
    padLabel: (ctx) => K(ctx)?.instruments()[num(ctx, "index", 1) - 1]?.name.slice(0, 8) ?? "—", availability: (ctx) => (K(ctx)?.instruments()[num(ctx, "index", 1) - 1] ? null : "No such instrument"),
    feedback: (ctx) => { const s = K(ctx)?.instruments()[num(ctx, "index", 1) - 1]; return !s ? OFF : s.active ? lit("#ffd040") : dim("#ffd040", 0.3); }, press: (ctx) => { const s = K(ctx)?.instruments()[num(ctx, "index", 1) - 1]; if (s) K(ctx)!.selectInstrument(s.id); },
  });
  registry.register({
    id: "pk.macro", label: "Macro (hold)", group: "Performance Keys", description: "Raises the Nth macro to full while held; letting go returns it to zero, restoring whatever it moved.",
    params: [{ key: "index", label: "Macro", kind: "choice", choices: Array.from({ length: 16 }, (_, i) => i + 1), default: 1 }], behaviour: "momentary",
    padLabel: (ctx) => K(ctx)?.macros()[num(ctx, "index", 1) - 1]?.name.slice(0, 8) ?? "—", availability: (ctx) => (K(ctx)?.macros()[num(ctx, "index", 1) - 1] ? null : "No such macro"),
    feedback: (ctx) => { const m = K(ctx)?.macros()[num(ctx, "index", 1) - 1]; return !m ? OFF : m.amount > 0.02 ? lit("#ff6040", "pulse") : dim("#ff6040", 0.35); },
    press: (ctx) => { const m = K(ctx)?.macros()[num(ctx, "index", 1) - 1]; if (m) K(ctx)!.setMacro(m.id, 1); }, release: (ctx) => { const m = K(ctx)?.macros()[num(ctx, "index", 1) - 1]; if (m) K(ctx)!.setMacro(m.id, 0); },
  });
  registry.register({
    id: "pk.panic", label: "Keys panic", group: "Performance Keys", description: "Releases every held note and restores every macro. Always safe to press.",
    params: [], behaviour: "press", padLabel: () => "PANIC", availability: (ctx) => (K(ctx) ? null : none), feedback: (ctx) => (K(ctx) ? lit(SEMANTIC.warning) : OFF), press: (ctx) => K(ctx)?.panic(),
  });
}
