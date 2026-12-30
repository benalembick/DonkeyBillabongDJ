/**
 * Show control (WP8). Performance Keys can trigger and shape existing lighting and VDJ functions through the application's own command
 * interfaces. It never creates a second show-control path and never touches outputs: arming, disarming and blackout are refused here
 * whatever a preset or mapping says. Everything is off until the user switches it on, and each audiovisual mapping can be turned off
 * on its own without touching the music.
 */
import type { Curve } from "../fx/macros";
import { shape } from "../fx/macros";

export type Quant = "none" | "beat" | "bar";
export type ShowStep =
  | { kind: "cmd"; action: string; value?: number; quant: Quant }
  | { kind: "vdj.look"; id: string; quant: Quant }
  | { kind: "vdj.palette"; id: string; quant: Quant }
  | { kind: "vdj.param"; id: string; value: number; quant: Quant }
  /** A Performance Keys action: "drums:on", "drums:off", "fill:<id>", "sound:<name>", "macro:<id>". */
  | { kind: "pk"; action: string; quant: Quant };
export interface ShowPreset { id: string; name: string; description: string; factory: boolean; steps: ShowStep[] }

/** Actions the show layer will never send, however it is asked: they arm or release real outputs. */
const FORBIDDEN = [/^lighting\.output\./, /^lighting\.blackout/, /^lighting\.reset$/, /^lighting\.desk\.clear$/, /^lighting\.show\.golive$/];
/** Lighting actions that act on the fixtures SELECTED in the Lighting performance surface (so they do nothing until fixtures are selected). Master, sound-to-light and strobe do not. */
export const actsOnSelection = (target: string): boolean => /^(cmd:)?lighting\.(fx\.|dimmer|rgb\.|colour\.|palette\.|param\.|move\.|position\d|fxpreset)/.test(target);
export const isForbiddenAction = (a: string): boolean => FORBIDDEN.some((r) => r.test(a));

export interface VdjPort { selectLook(id: string): { ok: boolean; reason?: string | null }; setPalette(id: string): void; /** v is 0..1 of the parameter's own range. */ setParam01(id: string, v: number): boolean; available(): boolean }
export interface ShowHost {
  dispatch(action: string, value: number): void;
  hasCommand(action: string): boolean;
  vdj: VdjPort | null;
  /** Performance Keys specials (drums, fills, transition sounds, macros). */
  special(action: string): void;
  schedule(q: "beat" | "bar", fn: () => void): void;
  now(): number;
}
export interface ShowEvent { at: number; text: string; ok: boolean }
export interface FireResult { ok: boolean; fired: number; skipped: string[] }

export type MapSource = "velocity" | "pitch" | "bend" | "mod" | "arp-rate" | "drum" | "chord-change" | "key-change";
export interface AvMapping {
  id: string; name: string; enabled: boolean; source: MapSource;
  /** "cmd:<absolute lighting action>" (value 0..1), "vdj:<global param id>" (0..1 of its range), or for pulse sources "cmd:<button action>". */
  target: string;
  min: number; max: number; curve: Curve; invert: boolean; smoothing: number;
  /** At most one message per this many ms. */
  minIntervalMs: number;
  /** Event filter: only react while the source value (0..1) is inside this range (default 0..1). */
  lo?: number; hi?: number;
  /** Pulse sources: wait for the next beat or bar before sending (default none). */
  quant?: Quant;
  /** Continuous sources: "return" (the default) eases back to the lowest value this long after the source goes quiet (for keys: after the last key is released); "stay" holds the last value until the next one. */
  release?: "stay" | "return"; releaseMs?: number;
}
export const MAP_SOURCES: { id: MapSource; label: string; pulse: boolean }[] = [
  { id: "velocity", label: "Note velocity", pulse: false }, { id: "pitch", label: "Note pitch", pulse: false }, { id: "bend", label: "Pitch bend", pulse: false }, { id: "mod", label: "Modulation wheel", pulse: false },
  { id: "arp-rate", label: "Arpeggiator rate", pulse: false }, { id: "drum", label: "Drum hit", pulse: true }, { id: "chord-change", label: "Chord change", pulse: true }, { id: "key-change", label: "Musical key change", pulse: true },
];
const isPulse = (s: MapSource) => MAP_SOURCES.find((m) => m.id === s)?.pulse ?? false;

const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const QUANTS: Quant[] = ["none", "beat", "bar"];
const q = (v: unknown): Quant => (QUANTS.includes(v as Quant) ? (v as Quant) : "none");
export function sanitiseStep(x: unknown): ShowStep | null {
  if (!x || typeof x !== "object") return null; const o = x as Record<string, unknown>; const s = (k: string) => (typeof o[k] === "string" && o[k] ? (o[k] as string).slice(0, 120) : null);
  switch (o.kind) {
    case "cmd": { const a = s("action"); return a && !isForbiddenAction(a) ? { kind: "cmd", action: a, ...(typeof o.value === "number" ? { value: num(o.value, 1, 0, 1) } : {}), quant: q(o.quant) } : null; }
    case "vdj.look": { const a = s("id"); return a ? { kind: "vdj.look", id: a, quant: q(o.quant) } : null; }
    case "vdj.palette": { const a = s("id"); return a ? { kind: "vdj.palette", id: a, quant: q(o.quant) } : null; }
    case "vdj.param": { const a = s("id"); return a ? { kind: "vdj.param", id: a, value: num(o.value, 0.5, 0, 1), quant: q(o.quant) } : null; }
    case "pk": { const a = s("action"); return a ? { kind: "pk", action: a, quant: q(o.quant) } : null; }
    default: return null;
  }
}
export function sanitisePreset(x: unknown): ShowPreset | null {
  if (!x || typeof x !== "object") return null; const o = x as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id.startsWith("show.")) return null;
  return { id: o.id.slice(0, 60), name: typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 60) : "Show preset", description: typeof o.description === "string" ? o.description.slice(0, 300) : "", factory: false, steps: (Array.isArray(o.steps) ? o.steps : []).slice(0, 24).map(sanitiseStep).filter((s): s is ShowStep => s !== null) };
}
export function sanitiseMapping(x: unknown): AvMapping | null {
  if (!x || typeof x !== "object") return null; const o = x as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id || typeof o.target !== "string" || !(o.target.startsWith("cmd:") || o.target.startsWith("vdj:"))) return null;
  if (o.target.startsWith("cmd:") && isForbiddenAction(o.target.slice(4))) return null;
  const src = MAP_SOURCES.find((m) => m.id === o.source)?.id; if (!src) return null;
  return { id: o.id.slice(0, 60), name: typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 60) : "Mapping", enabled: o.enabled === true, source: src, target: o.target.slice(0, 120), min: num(o.min, 0, 0, 1), max: num(o.max, 1, 0, 1), curve: o.curve === "ease-in" || o.curve === "ease-out" || o.curve === "s" ? o.curve : "linear", invert: o.invert === true, smoothing: num(o.smoothing, 150, 0, 5000), minIntervalMs: num(o.minIntervalMs, 80, 20, 5000), lo: num(o.lo, 0, 0, 1), hi: num(o.hi, 1, 0, 1), quant: q(o.quant), release: o.release === "return" ? "return" : "stay", releaseMs: num(o.releaseMs, 1500, 100, 30000) };
}

const P = (id: string, name: string, description: string, steps: ShowStep[]): ShowPreset => ({ id, name, description, factory: true, steps });
const c = (action: string, quant: Quant = "none", value?: number): ShowStep => ({ kind: "cmd", action, quant, ...(value !== undefined ? { value } : {}) });
const k = (action: string, quant: Quant = "none"): ShowStep => ({ kind: "pk", action, quant });
/** Original combined presets built from the brief. Steps whose actions don't exist in this install are skipped and reported, never faked. */
export const FACTORY_SHOW_PRESETS: ShowPreset[] = [
  P("show.festival-buildup", "Festival Build-Up", "A riser and rising reverb, a warmer lighting palette and faster visuals.", [k("macro:macro.buildup"), k("sound:riser"), c("lighting.palette.festival", "bar"), { kind: "vdj.param", id: "gSpeed", value: 0.6, quant: "bar" }]),
  P("show.chord-visualiser", "Musical Chord Visualiser", "Lights follow the music: a cool palette and lively visuals while a chord plays.", [c("lighting.palette.neon"), { kind: "vdj.param", id: "gReactivity", value: 0.7, quant: "none" }]),
  P("show.drum-performance", "Drum Performance", "Drums in, a lighting accent and a visual pulse.", [k("drums:on", "bar"), c("lighting.fx.dropAccent", "bar"), { kind: "vdj.param", id: "gBass", value: 0.9, quant: "bar" }]),
  P("show.atmospheric-breakdown", "Atmospheric Breakdown", "Drums stop, the sound opens into ambience, lighting and visuals calm down.", [k("drums:off", "bar"), k("macro:macro.breakdown"), c("lighting.palette.cool-ambient", "bar"), { kind: "vdj.param", id: "gSpeed", value: 0.2, quant: "bar" }]),
];
export const FACTORY_MAPPINGS: AvMapping[] = [
  { id: "map.velocity-intensity", name: "Note velocity → lighting effect intensity", enabled: false, source: "velocity", target: "cmd:lighting.fx.set.intensity", min: 0.2, max: 1, curve: "linear", invert: false, smoothing: 200, minIntervalMs: 100 },
  { id: "map.mod-visual-speed", name: "Modulation wheel → visual speed", enabled: false, source: "mod", target: "vdj:gSpeed", min: 0.2, max: 0.8, curve: "ease-in", invert: false, smoothing: 300, minIntervalMs: 100 },
  { id: "map.arp-visual-speed", name: "Arpeggiator rate → visual speed", enabled: false, source: "arp-rate", target: "vdj:gSpeed", min: 0.2, max: 0.8, curve: "linear", invert: false, smoothing: 300, minIntervalMs: 100 },
  { id: "map.velocity-brightness", name: "Note velocity → fixture brightness (lights follow your playing)", enabled: false, source: "velocity", target: "cmd:lighting.dimmer", min: 0, max: 1, curve: "linear", invert: false, smoothing: 120, minIntervalMs: 60, release: "return", releaseMs: 300 },
  { id: "map.velocity-master", name: "Note velocity → lighting master brightness", enabled: false, source: "velocity", target: "cmd:lighting.master", min: 0.3, max: 1, curve: "linear", invert: false, smoothing: 250, minIntervalMs: 100, release: "stay" },
  { id: "map.mod-stl-brightness", name: "Modulation wheel → sound-to-light brightness", enabled: false, source: "mod", target: "cmd:lighting.sound.brightness", min: 0.1, max: 1, curve: "linear", invert: false, smoothing: 200, minIntervalMs: 100, release: "stay" },
  { id: "map.drum-accent", name: "Drum hit → lighting drop accent", enabled: false, source: "drum", target: "cmd:lighting.fx.dropAccent", min: 0, max: 1, curve: "linear", invert: false, smoothing: 0, minIntervalMs: 400 },
];

export class ShowBridge {
  private enabledFlag = false;
  private user: ShowPreset[] = [];
  private mappings: AvMapping[] = FACTORY_MAPPINGS.map((m) => ({ ...m }));
  private log: ShowEvent[] = [];
  private listeners = new Set<() => void>();
  private shown = new Map<string, number>(); private sentAt = new Map<string, number>(); private lastSent = new Map<string, number>();
  constructor(private readonly host: ShowHost, private readonly store: { get(): string | null; set(v: string): boolean } | null = null) { this.load(); }

  on(l: () => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  private touch(): void { for (const l of this.listeners) l(); }
  private note(text: string, ok: boolean): void { this.log.push({ at: this.host.now(), text, ok }); if (this.log.length > 60) this.log.splice(0, this.log.length - 60); }
  events(): ShowEvent[] { return this.log; }
  isEnabled(): boolean { return this.enabledFlag; }
  setEnabled(on: boolean): void { this.enabledFlag = on; this.note(on ? "Show control switched on" : "Show control switched off", true); this.persist(); this.touch(); }
  presets(): ShowPreset[] { return [...FACTORY_SHOW_PRESETS, ...this.user]; }
  preset(id: string): ShowPreset | undefined { return this.presets().find((p) => p.id === id); }
  maps(): AvMapping[] { return this.mappings; }

  savePreset(p: ShowPreset): ShowPreset | null { const c2 = sanitisePreset(p); if (!c2) return null; const i = this.user.findIndex((x) => x.id === c2.id); if (i >= 0) this.user[i] = c2; else this.user.push(c2); this.persist(); this.touch(); return c2; }
  newPreset(name: string, steps: ShowStep[]): ShowPreset | null { return this.savePreset({ id: `show.u${Date.now().toString(36)}`, name, description: "", factory: false, steps }); }
  removePreset(id: string): void { this.user = this.user.filter((p) => p.id !== id); this.persist(); this.touch(); }
  updateMapping(id: string, patch: Partial<AvMapping>): void { const m = this.mappings.find((x) => x.id === id); if (!m) return; const n = sanitiseMapping({ ...m, ...patch }); if (n) Object.assign(m, n); this.persist(); this.touch(); }
  addMapping(m: Omit<AvMapping, "id">): AvMapping | null { const n = sanitiseMapping({ ...m, id: `map.u${Date.now().toString(36)}` }); if (!n) return null; this.mappings.push(n); this.persist(); this.touch(); return n; }
  /** Install a mapping under its own id (package import); a forbidden action is refused. */
  putMapping(m: unknown): boolean { const n = sanitiseMapping(m); if (!n) return false; const i = this.mappings.findIndex((x) => x.id === n.id); if (i >= 0) this.mappings[i] = n; else this.mappings.push(n); this.persist(); this.touch(); return true; }
  removeMapping(id: string): void { this.mappings = this.mappings.filter((m) => m.id !== id || FACTORY_MAPPINGS.some((f) => f.id === id)); this.persist(); this.touch(); }
  /** Anything an unavailable action would do is reported, so a preset never silently does nothing. */
  availability(p: ShowPreset): string[] {
    const out: string[] = [];
    for (const s of p.steps) {
      if (s.kind === "cmd" && !this.host.hasCommand(s.action)) out.push(`Action ${s.action} is not available`);
      if ((s.kind === "vdj.look" || s.kind === "vdj.palette" || s.kind === "vdj.param") && !this.host.vdj?.available()) out.push("VDJ Studio is not available");
    }
    return [...new Set(out)];
  }

  // ───────────── presets ─────────────
  fire(id: string): FireResult {
    const p = this.preset(id); if (!p) return { ok: false, fired: 0, skipped: ["Unknown show preset"] };
    if (!this.enabledFlag) { this.note(`“${p.name}” not sent: show control is off`, false); this.touch(); return { ok: false, fired: 0, skipped: ["Show control is switched off"] }; }
    const skipped: string[] = []; let fired = 0;
    for (const s of p.steps) {
      const run = () => this.runStep(s, skipped);
      if (s.quant === "none") { if (run()) fired++; } else { this.host.schedule(s.quant, () => { const sk: string[] = []; if (this.runStep(s, sk)) this.note(`${p.name}: ${describeStep(s)} (on the ${s.quant})`, true); else this.note(`${p.name}: ${sk.join("; ")}`, false); this.touch(); }); fired++; }
    }
    this.note(`${p.name}: ${fired} step(s) sent${skipped.length ? `, ${skipped.length} skipped` : ""}`, skipped.length === 0); this.touch();
    return { ok: true, fired, skipped };
  }
  private runStep(s: ShowStep, skipped: string[]): boolean {
    try {
      switch (s.kind) {
        case "cmd": {
          if (isForbiddenAction(s.action)) { skipped.push(`${s.action} is never sent from the keyboard`); return false; }
          if (!this.host.hasCommand(s.action)) { skipped.push(`${s.action} is not available`); return false; }
          if (s.value !== undefined) this.host.dispatch(s.action, s.value); else { this.host.dispatch(s.action, 1); this.host.dispatch(s.action, 0); } return true;
        }
        case "vdj.look": { const v = this.host.vdj; if (!v?.available()) { skipped.push("VDJ Studio is not available"); return false; } const r = v.selectLook(s.id); if (!r.ok) skipped.push(r.reason ?? "That look can't be used now"); return r.ok; }
        case "vdj.palette": { const v = this.host.vdj; if (!v?.available()) { skipped.push("VDJ Studio is not available"); return false; } v.setPalette(s.id); return true; }
        case "vdj.param": { const v = this.host.vdj; if (!v?.available()) { skipped.push("VDJ Studio is not available"); return false; } if (!v.setParam01(s.id, s.value)) { skipped.push(`VDJ parameter ${s.id} is not available`); return false; } return true; }
        case "pk": this.host.special(s.action); return true;
      }
    } catch (e) { skipped.push(String(e)); return false; }
  }

  // ───────────── musical audiovisual mapping ─────────────
  /** Feed a musical value (0..1) or event (any value) from the keys. Rate limited, smoothed and individually switchable. */
  feed(source: MapSource, value01: number): void {
    if (!this.enabledFlag) return;
    const now = this.host.now();
    for (const m of this.mappings) {
      if (!m.enabled || m.source !== source) continue;
      const v01 = Math.max(0, Math.min(1, value01)); if (v01 < (m.lo ?? 0) || v01 > (m.hi ?? 1)) continue;
      const last = this.sentAt.get(m.id) ?? -1e9; if (now - last < m.minIntervalMs) continue;
      this.heard.set(m.id, now);
      if (isPulse(source)) { this.sentAt.set(m.id, now); if (m.quant === "beat" || m.quant === "bar") this.host.schedule(m.quant, () => { if (this.enabledFlag && m.enabled) this.send(m, 1, true); }); else this.send(m, 1, true); continue; }
      const want = m.min + (m.max - m.min) * shape(Math.max(0, Math.min(1, value01)), m.curve, m.invert);
      const cur = this.shown.get(m.id) ?? want; const k = m.smoothing > 0 ? 1 - Math.exp(-Math.max(1, now - (this.sentAt.get(m.id) ?? now - 100)) / m.smoothing) : 1;
      const next = cur + (want - cur) * k; this.shown.set(m.id, next);
      if (Math.abs(next - (this.lastSent.get(m.id) ?? -1)) < 0.01) continue;
      this.sentAt.set(m.id, now); this.lastSent.set(m.id, next); this.send(m, next, false);
    }
  }
  private send(m: AvMapping, v: number, pulse: boolean): void {
    const rec = (text: string, ok: boolean): void => { this.result.set(m.id, { at: this.host.now(), text, ok }); };
    try {
      if (m.target.startsWith("vdj:")) { if (this.host.vdj?.available()) { this.host.vdj.setParam01(m.target.slice(4), v); rec(`sent ${Math.round(v * 100)}% to VDJ`, true); } else rec("VDJ Studio is not available", false); return; }
      const a = m.target.slice(4);
      if (isForbiddenAction(a)) { rec(`${a} is never sent from the keyboard`, false); return; }
      if (!this.host.hasCommand(a)) { rec(`${a} is not available in this app`, false); return; }
      if (pulse) { this.host.dispatch(a, 1); this.host.dispatch(a, 0); rec("sent", true); } else { this.host.dispatch(a, v); rec(`sent ${Math.round(v * 100)}%`, true); }
    } catch (e) { rec(`failed: ${String(e)}`, false); /* a failing show target never affects the music */ }
  }
  private heard = new Map<string, number>();
  private result = new Map<string, { at: number; text: string; ok: boolean }>();
  private keysHeld = 0;
  /** How many keys are held right now. Mappings driven by key velocity or pitch do not start easing back while a key is down; the release time counts from the last key up. */
  setKeysHeld(n: number): void {
    const was = this.keysHeld; this.keysHeld = Math.max(0, n);
    if (was > 0 && this.keysHeld === 0) { const t = this.host.now(); for (const m of this.mappings) if (m.source === "velocity" || m.source === "pitch") this.heard.set(m.id, t); }
  }
  /** What a mapping last did, for the screen: nothing yet, or sent / could not send and why. */
  status(id: string): { heardAt: number | null; sentAt: number | null; last: { at: number; text: string; ok: boolean } | null } { return { heardAt: this.heard.get(id) ?? null, sentAt: this.sentAt.get(id) ?? null, last: this.result.get(id) ?? null }; }
  /** Send one test value through a mapping the same way a key would (the high end, then back to the low end after a moment). Respects the show-control switch and the forbidden list. */
  test(id: string): { ok: boolean; text: string } {
    const m = this.mappings.find((x) => x.id === id); if (!m) return { ok: false, text: "Unknown mapping" };
    if (!this.enabledFlag) { const text = "Show control is off: switch it on first"; this.result.set(id, { at: this.host.now(), text, ok: false }); this.touch(); return { ok: false, text }; }
    const pulse = isPulse(m.source); this.send(m, m.max, pulse);
    if (!pulse) setTimeout(() => { if (this.enabledFlag) this.send(m, m.min, false); }, 1200);
    this.touch(); const r = this.result.get(id)!; return { ok: r.ok, text: r.text };
  }
  /** Call about every 100 ms: mappings set to "return" ease back to their lowest value once their source has been quiet for the release time. */
  tick(): void {
    if (!this.enabledFlag) return; const now = this.host.now();
    for (const m of this.mappings) {
      if (!m.enabled || m.release !== "return" || isPulse(m.source)) continue;
      if (this.keysHeld > 0 && (m.source === "velocity" || m.source === "pitch")) continue;
      const heard = this.heard.get(m.id); if (heard === undefined || now - heard < (m.releaseMs ?? 1500)) continue;
      const cur = this.shown.get(m.id); if (cur === undefined || Math.abs(cur - m.min) < 0.01) { this.heard.delete(m.id); continue; }
      const next = cur + (m.min - cur) * 0.2; this.shown.set(m.id, next); this.lastSent.set(m.id, next); this.send(m, next, false);
    }
  }
  reset(): void { this.heard.clear(); this.shown.clear(); this.sentAt.clear(); this.lastSent.clear(); }

  // ───────────── storage ─────────────
  private persist(): void { try { this.store?.set(JSON.stringify({ enabled: this.enabledFlag, presets: this.user, mappings: this.mappings })); } catch { /* ignore */ } }
  private load(): void {
    try {
      const raw = this.store?.get(); if (!raw) return; const o = JSON.parse(raw) as { enabled?: unknown; presets?: unknown[]; mappings?: unknown[] };
      this.enabledFlag = o.enabled === true; this.user = (o.presets ?? []).slice(0, 50).map(sanitisePreset).filter((p): p is ShowPreset => p !== null);
      const saved = (o.mappings ?? []).slice(0, 50).map(sanitiseMapping).filter((m): m is AvMapping => m !== null);
      this.mappings = [...FACTORY_MAPPINGS.map((f) => ({ ...(saved.find((s) => s.id === f.id) ?? f) })), ...saved.filter((s) => !FACTORY_MAPPINGS.some((f) => f.id === s.id))];
    } catch { /* defaults: show control off */ }
  }
}
export function describeStep(s: ShowStep): string {
  switch (s.kind) { case "cmd": return s.action; case "vdj.look": return `VDJ look ${s.id}`; case "vdj.palette": return `VDJ palette ${s.id}`; case "vdj.param": return `VDJ ${s.id} = ${Math.round(s.value * 100)}%`; case "pk": return s.action; }
}
