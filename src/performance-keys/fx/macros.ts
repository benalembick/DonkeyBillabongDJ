/**
 * Performance macros (WP6): one control (the mod wheel, a knob, or an on-screen slider) moves several parameters together, and can
 * fire staged actions as it passes thresholds. A macro never does anything on its own: it acts only while its amount is above zero or
 * when it is fired. Each parameter has one explicit owner at a time; a second macro that wants the same parameter is reported as a
 * conflict and, if it takes over, the first is told. When a macro lets go, everything it moved is restored (or left, if you chose
 * "hold"). Parameters are changed through the host's `setParam` (Performance Keys parameters) or `dispatch` (existing app actions).
 */
export type Curve = "linear" | "ease-in" | "ease-out" | "s";
export type ReleaseMode = "restore" | "hold" | "spring";
export type Quant = "none" | "beat" | "bar";

export interface MacroTarget {
  /** "pk.*" Performance Keys parameter, or "cmd:<absolute action id>" for an existing 0..1 app action (e.g. cmd:fx.unit1.mix). */
  target: string;
  min: number; max: number; curve: Curve; invert: boolean;
  /** Time constant in ms (0 = instant). */
  smoothing: number;
  /** Value used for restoring a cmd: target, which cannot be read back. Pk parameters are restored to what they were. */
  rest: number;
}
export interface MacroStage { id: string; at: number; /** "cmd:<action id>" (a button), "sound:<transition sound>", "fill:<pattern id>", "drums:on", "drums:off". */ action: string; quant: Quant; label: string }
export interface Macro {
  id: string; name: string; description: string; factory: boolean;
  targets: MacroTarget[]; stages: MacroStage[];
  /** What happens when the control returns to zero / is released. */
  release: ReleaseMode;
  /** The amount must be at least this high before anything happens (a dead zone so a nudged wheel does nothing). */
  activateAbove: number;
  /** Only while this "pk.*" parameter is at or above the value (e.g. only when the beat engine is running). Empty = always. */
  requires: string;
}

export interface MacroHost {
  getParam(id: string): number | null;
  setParam(id: string, v: number): void;
  dispatch(action: string, value: number): void;
  hasCommand(action: string): boolean;
  /** Fire a stage that is not a plain app command (drum fill / drums on/off). */
  special(action: string): void;
  /** Run `fn` on the next beat / bar line; calls it immediately when there is no usable clock. */
  schedule(q: Quant, fn: () => void): void;
  now(): number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export function shape(t: number, c: Curve, invert: boolean): number {
  let x = clamp01(t);
  x = c === "ease-in" ? x * x : c === "ease-out" ? 1 - (1 - x) * (1 - x) : c === "s" ? x * x * (3 - 2 * x) : x;
  return invert ? 1 - x : x;
}
export const targetValue = (t: MacroTarget, amount: number): number => t.min + (t.max - t.min) * shape(amount, t.curve, t.invert);

interface Live { amount: number; shown: Map<string, number>; saved: Map<string, number>; fired: Set<string>; active: boolean }

export class MacroEngine {
  private macros: Macro[] = [];
  private live = new Map<string, Live>();
  private owner = new Map<string, string>();
  private conflictLog: string[] = [];
  private version = 0;
  private listeners = new Set<() => void>();

  constructor(private readonly host: MacroHost, private readonly store: { get(): string | null; set(v: string): boolean } | null = null) { this.macros = factoryMacros(); this.load(); }

  on(l: () => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  private touch(): void { this.version++; for (const l of this.listeners) l(); }
  list(): Macro[] { return this.macros; }
  get(id: string): Macro | undefined { return this.macros.find((m) => m.id === id); }
  amountOf(id: string): number { return this.live.get(id)?.amount ?? 0; }
  isActive(id: string): boolean { return this.live.get(id)?.active ?? false; }
  ownerOf(target: string): string | null { return this.owner.get(target) ?? null; }
  conflicts(): string[] { return this.conflictLog.slice(-20); }
  stamp(): number { return this.version; }

  // ───────────── editing ─────────────
  /** Targets two macros share (the editor shows this before the player meets it live). */
  sharedTargets(a: Macro, b: Macro): string[] { return a.targets.map((t) => t.target).filter((t) => b.targets.some((x) => x.target === t)); }
  save(m: Macro): Macro | null {
    const c = sanitiseMacro(m); if (!c) return null;
    const i = this.macros.findIndex((x) => x.id === c.id && !x.factory);
    if (i >= 0) this.macros[i] = c; else this.macros.push({ ...c, id: this.macros.some((x) => x.id === c.id) ? `user.${Date.now().toString(36)}` : c.id, factory: false });
    this.persist(); this.touch(); return c;
  }
  duplicate(id: string): Macro | null { const m = this.get(id); if (!m) return null; return this.save({ ...JSON.parse(JSON.stringify(m)) as Macro, id: `user.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`, name: `${m.name} (copy)`, factory: false }); }
  remove(id: string): void { const m = this.get(id); if (!m || m.factory) return; this.release(id); this.macros = this.macros.filter((x) => x.id !== id); this.persist(); this.touch(); }

  // ───────────── playing ─────────────
  /** Set the macro's amount 0..1 (from the wheel or a slider). Targets move toward their values on `tick`. */
  set(id: string, amount: number): void {
    const m = this.get(id); if (!m) return;
    const a = clamp01(amount);
    let l = this.live.get(id); if (!l) { l = { amount: 0, shown: new Map(), saved: new Map(), fired: new Set(), active: false }; this.live.set(id, l); }
    const was = l.amount; l.amount = a;
    if (m.requires && (this.host.getParam(m.requires) ?? 0) < 0.5 && a > 0) { return; }
    if (!l.active && a > m.activateAbove) this.activate(m, l);
    if (l.active) {
      if (a <= m.activateAbove) { this.release(id); return; }
      for (const s of m.stages) {
        if (a >= s.at && !l.fired.has(s.id)) { l.fired.add(s.id); this.fire(s, id); }
        else if (a < s.at - 0.05 && l.fired.has(s.id)) l.fired.delete(s.id); // re-arms with a little hysteresis
      }
      if (was !== a) this.apply(m, l, 0);
    }
    this.touch();
  }
  private activate(m: Macro, l: Live): void {
    for (const t of m.targets) {
      const prev = this.owner.get(t.target);
      const pl = prev && prev !== m.id ? this.live.get(prev) : undefined;
      if (prev && prev !== m.id) { this.conflictLog.push(`“${m.name}” took ${t.target} from “${this.get(prev)?.name ?? prev}”.`); }
      this.owner.set(t.target, m.id);
      // The value to give back is the one from before ANY macro touched it: inherit it from the previous owner when there is one.
      const original = pl?.saved.get(t.target);
      if (pl) { pl.saved.delete(t.target); pl.shown.delete(t.target); }
      if (t.target.startsWith("pk.")) { const cur = original ?? this.host.getParam(t.target); if (cur !== null && cur !== undefined) l.saved.set(t.target, cur); }
      l.shown.set(t.target, l.saved.get(t.target) ?? t.rest);
    }
    l.active = true; l.fired.clear();
  }
  private fire(s: MacroStage, id: string): void {
    const run = () => { try { if (s.action.startsWith("cmd:")) { const a = s.action.slice(4); if (this.host.hasCommand(a)) { this.host.dispatch(a, 1); this.host.dispatch(a, 0); } } else this.host.special(s.action); } catch { /* one failing stage never stops the macro */ } };
    void id;
    if (s.quant === "none") run(); else this.host.schedule(s.quant, run);
  }
  /** Fire a macro's stages directly (a Drop button). Respects each stage's quantisation. */
  trigger(id: string): void { const m = this.get(id); if (!m) return; for (const s of m.stages) this.fire(s, id); this.touch(); }

  /** Move toward targets; call ~every 20–50 ms while any macro is active. dtMs scales the smoothing. */
  tick(dtMs: number): boolean {
    let any = false;
    for (const [id, l] of this.live) { if (!l.active) continue; const m = this.get(id); if (m) { this.apply(m, l, dtMs); any = true; } }
    return any;
  }
  private apply(m: Macro, l: Live, dtMs: number): void {
    for (const t of m.targets) {
      if (this.owner.get(t.target) !== m.id) continue;
      const want = targetValue(t, l.amount); const cur = l.shown.get(t.target) ?? want;
      const k = t.smoothing > 0 && dtMs > 0 ? 1 - Math.exp(-dtMs / t.smoothing) : t.smoothing > 0 ? 0 : 1;
      const next = Math.abs(want - cur) < 0.002 ? want : cur + (want - cur) * k;
      if (next === cur && l.shown.has(t.target)) continue;
      l.shown.set(t.target, next); this.write(t.target, next);
    }
  }
  private write(target: string, v: number): void { try { if (target.startsWith("cmd:")) { const a = target.slice(4); if (this.host.hasCommand(a)) this.host.dispatch(a, clamp01(v)); } else this.host.setParam(target, v); } catch { /* ignore */ } }

  /** Let go: restore (or hold) what this macro moved and give up ownership. */
  release(id: string): void {
    const m = this.get(id), l = this.live.get(id); if (!m || !l || !l.active) return;
    for (const t of m.targets) {
      if (this.owner.get(t.target) !== id) continue;
      if (m.release !== "hold") this.write(t.target, l.saved.get(t.target) ?? t.rest);
      this.owner.delete(t.target);
    }
    l.active = false; l.saved.clear(); l.shown.clear(); l.fired.clear(); l.amount = m.release === "hold" ? l.amount : 0;
    this.touch();
  }
  /** Panic: every macro lets go, restoring what it moved (hold macros are restored too: Panic always returns things). */
  panic(): void {
    for (const [id, l] of this.live) { const m = this.get(id); if (m && l.active) { if (m.release === "hold") for (const t of m.targets) if (this.owner.get(t.target) === id) this.write(t.target, l.saved.get(t.target) ?? t.rest); const hold = m.release; m.release = "restore"; this.release(id); m.release = hold; } }
    this.live.clear(); this.owner.clear(); this.touch();
  }

  // ───────────── storage ─────────────
  private persist(): void { try { this.store?.set(JSON.stringify({ user: this.macros.filter((m) => !m.factory) })); } catch { /* ignore */ } }
  private load(): void {
    try { const raw = this.store?.get(); if (!raw) return; const o = JSON.parse(raw) as { user?: unknown[] }; for (const x of (o.user ?? []).slice(0, 50)) { const m = sanitiseMacro(x); if (m && !this.macros.some((y) => y.id === m.id)) this.macros.push({ ...m, factory: false }); } } catch { /* factory macros only */ }
  }
}

const num = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const CURVES: Curve[] = ["linear", "ease-in", "ease-out", "s"];
export function sanitiseMacro(x: unknown): Macro | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) return null;
  const targets = (Array.isArray(o.targets) ? o.targets : []).slice(0, 16).flatMap((t): MacroTarget[] => {
    if (!t || typeof t !== "object") return []; const r = t as Record<string, unknown>;
    if (typeof r.target !== "string" || !(r.target.startsWith("pk.") || r.target.startsWith("cmd:"))) return [];
    return [{ target: r.target.slice(0, 120), min: num(r.min, 0, 0, 1), max: num(r.max, 1, 0, 1), curve: CURVES.includes(r.curve as Curve) ? (r.curve as Curve) : "linear", invert: r.invert === true, smoothing: num(r.smoothing, 0, 0, 5000), rest: num(r.rest, 0, 0, 1) }];
  });
  const stages = (Array.isArray(o.stages) ? o.stages : []).slice(0, 12).flatMap((s, i): MacroStage[] => {
    if (!s || typeof s !== "object") return []; const r = s as Record<string, unknown>;
    if (typeof r.action !== "string" || !r.action) return [];
    return [{ id: typeof r.id === "string" && r.id ? r.id.slice(0, 20) : `s${i}`, at: num(r.at, 1, 0, 1), action: r.action.slice(0, 120), quant: r.quant === "beat" || r.quant === "bar" ? r.quant : "none", label: typeof r.label === "string" ? r.label.slice(0, 40) : r.action }];
  });
  return { id: o.id.slice(0, 60), name: typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 60) : "Macro", description: typeof o.description === "string" ? o.description.slice(0, 300) : "", factory: false, targets, stages, release: o.release === "hold" || o.release === "spring" ? o.release : "restore", activateAbove: num(o.activateAbove, 0.02, 0, 0.5), requires: typeof o.requires === "string" && o.requires.startsWith("pk.") ? o.requires.slice(0, 60) : "" };
}

const T = (target: string, min: number, max: number, extra: Partial<MacroTarget> = {}): MacroTarget => ({ target, min, max, curve: "linear", invert: false, smoothing: 80, rest: 0, ...extra });
/** Original macros built from the brief. They move Performance Keys parameters and press existing app actions only. */
export function factoryMacros(): Macro[] {
  const base = { factory: true, release: "restore" as ReleaseMode, activateAbove: 0.03, requires: "" };
  return [
    { ...base, id: "macro.buildup", name: "Build-Up", description: "Raise the wheel: filter opens, reverb and delay swell, the arpeggiator speeds up.", targets: [T("pk.filter.cutoff", 0.25, 1, { curve: "ease-in" }), T("pk.reverb", 0.2, 0.85), T("pk.delay", 0.1, 0.7), T("pk.arp.rate", 0.4, 0.9, { curve: "ease-in" })], stages: [{ id: "riser", at: 0.15, action: "sound:riser", quant: "none", label: "Riser sound" }] },
    { ...base, id: "macro.breakdown", name: "Breakdown", description: "Close the sound down and let the ambience take over; drums ease off.", targets: [T("pk.filter.cutoff", 1, 0.3, { curve: "ease-out" }), T("pk.reverb", 0.2, 0.9), T("pk.release", 0.5, 0.9), T("pk.volume", 0.5, 0.4)], stages: [{ id: "drumsoff", at: 0.6, action: "drums:off", quant: "bar", label: "Stop the drums on the next bar" }] },
    { ...base, id: "macro.transition", name: "Transition", description: "Delay and reverb wash for moving between tracks; fires an impact when it reaches the top.", targets: [T("pk.delay", 0.1, 0.8), T("pk.reverb", 0.2, 0.8), T("pk.fx.mix", 0, 0.7), T("pk.filter.cutoff", 1, 0.5, { curve: "s" })], stages: [{ id: "sweep", at: 0.1, action: "sound:sweep", quant: "none", label: "Sweep sound" }, { id: "impact", at: 0.98, action: "sound:impact", quant: "bar", label: "Impact on the next bar" }] },
    { ...base, id: "macro.drop", name: "Drop", description: "Push to the top: a fill leads in, an impact lands on the next bar, the build-up releases.", targets: [T("pk.filter.cutoff", 0.4, 1, { curve: "ease-in", smoothing: 40 }), T("pk.reverb", 0.7, 0.2, { smoothing: 200 })], stages: [{ id: "fill", at: 0.5, action: "fill:fill-snare", quant: "none", label: "Snare fill" }, { id: "impact", at: 0.95, action: "sound:impact", quant: "bar", label: "Impact on the next bar" }, { id: "drumson", at: 0.95, action: "drums:on", quant: "bar", label: "Drums in on the next bar" }] },
  ];
}
