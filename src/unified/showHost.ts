/**
 * Executes the lighting-side clips of the Unified Show Designer. It only calls the existing lighting performance
 * layer and UnifiedControl (never DMX, never arm, never blackout release, never a laser). Movement clips run only on
 * heads that are calibrated and compatible; others are skipped with a reason. A rehearsal (preview) never drives an
 * ARMED output.
 */
import type { LxEvent } from "../vdj/show/visualShow";

export interface ShowLxDeps {
  unified: { takeCoordinated(id: string): string[]; recallScene(id: string, mode: "take" | "prepare"): string[]; hasScene(id: string): boolean; usePalette(id: string): void; hasPalette(id: string): boolean };
  lx: {
    fixtures(): { id: string; type: string }[];
    groups(): { id: string; name: string; fixtureIds: string[] }[];
    scenes(): { id: string; slot: number; name: string }[];
    effectPresets(): { id: string; name: string; type: string }[];
    launchScene(slot: number): string | null;
    automate(plan: { fixtureIds: string[]; effectPreset?: string | null; dimmer?: number | null; fadeMs: number }): string | null;
    setGroupLevel(groupId: string, v: number): string | null;
    /** Why a fixture cannot move (null = it can). */
    moveReason(fixtureId: string): string | null;
    isMovement(presetType: string): boolean;
    isArmed(): boolean;
  };
  /** Performance Keys. These change what the keyboard plays, never lighting; a rehearsal only logs them. */
  pk?: {
    has(kind: "session" | "pattern" | "macro" | "instrument", id: string): boolean;
    session(id: string): string;
    /** Starts (on) or stops (off) a pattern on the beat engine. */
    pattern(id: string, on: boolean): string;
    macro(id: string): string;
    instrument(id: string): string;
  };
}

export function lxHas(d: ShowLxDeps, kind: string, ref: string): boolean {
  switch (kind) {
    case "uscene": return d.unified.hasScene(ref);
    case "lscene": return d.lx.scenes().some((s) => s.id === ref);
    case "leffect": case "move": return d.lx.effectPresets().some((p) => p.id === ref && d.lx.isMovement(p.type) === (kind === "move"));
    case "palette": return d.unified.hasPalette(ref);
    case "intensity": return d.lx.groups().some((g) => g.id === ref);
    case "pksession": return d.pk?.has("session", ref) ?? false;
    case "pkpattern": return d.pk?.has("pattern", ref) ?? false;
    case "pkmacro": return d.pk?.has("macro", ref) ?? false;
    case "pkinstrument": return d.pk?.has("instrument", ref) ?? false;
    default: return false;
  }
}

export function applyLx(d: ShowLxDeps, e: LxEvent, mode: "preview" | "live"): string {
  if (e.op === "pksession" || e.op === "pkpattern" || e.op === "pkmacro" || e.op === "pkinstrument") {
    const what = e.op === "pksession" ? "session" : e.op === "pkpattern" ? (e.value > 0 ? "pattern start" : "pattern stop") : e.op === "pkmacro" ? "macro" : "instrument";
    if (mode === "preview") return `rehearsal: would run keys ${what} “${e.ref}”; the keys were not touched.`;
    if (!d.pk) return "Performance Keys is not available: skipped.";
    if (e.op === "pksession") return d.pk.session(e.ref); if (e.op === "pkpattern") return d.pk.pattern(e.ref, e.value > 0); if (e.op === "pkmacro") return d.pk.macro(e.ref); return d.pk.instrument(e.ref);
  }
  const armed = d.lx.isArmed();
  if (mode === "preview") {
    if (e.op === "uscene") { d.unified.recallScene(e.ref, "prepare"); return "rehearsal: visual prepared in Next; lights untouched."; }
    if (armed) return "rehearsal only: output is ARMED, so lighting clips are logged, not run (disarm to rehearse them on the Virtual Stage).";
  }
  switch (e.op) {
    case "uscene": { const n = d.unified.takeCoordinated(e.ref); return n[0] ?? "combined scene taken."; }
    case "lscene": { const s = d.lx.scenes().find((x) => x.id === e.ref); if (!s) return "lighting scene no longer exists: skipped."; return d.lx.launchScene(s.slot) ?? `launched “${s.name}”.`; }
    case "palette": d.unified.usePalette(e.ref); return "shared palette applied to colour sync.";
    case "intensity": { const err = d.lx.setGroupLevel(e.ref, e.value); return err ?? `group level ${Math.round(e.value * 100)}%.`; }
    case "leffect": {
      const ids = d.lx.fixtures().filter((f) => f.type !== "laser").map((f) => f.id); if (!ids.length) return "no fixtures: skipped.";
      return d.lx.automate({ fixtureIds: ids, effectPreset: e.ref, fadeMs: e.fadeMs }) ?? "effect started.";
    }
    case "move": {
      const heads = d.lx.fixtures().filter((f) => f.type !== "laser" && d.lx.moveReason(f.id) === null).map((f) => f.id);
      if (!heads.length) return "no calibrated moving heads: movement skipped (nothing was moved).";
      return d.lx.automate({ fixtureIds: heads, effectPreset: e.ref, fadeMs: e.fadeMs }) ?? `movement started on ${heads.length} head(s).`;
    }
  }
}
