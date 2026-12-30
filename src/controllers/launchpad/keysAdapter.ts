/** Adapter: the Performance Keys services behind the Launchpad's PkPadControl port. No behaviour of its own: every call goes to the same service the keyboard uses. */
import type { PkPadControl } from "./keysActions";
import type { SamplerSetup } from "../../performance-keys/sampler/types";

export interface PkPadDeps {
  virtualNote(down: boolean, note: number, velocity?: number): void;
  playDrum(pitch: number): void;
  panic(): void;
  smart: { config(): { mode: string }; update(p: { mode: never }): void; on(e: "change", l: () => void): () => void };
  rhythm: { config(): { mode: string; arpMode: string; styleId: string }; update(p: Record<string, unknown>): void; isDrums(): boolean; setDrums(on: boolean): void; fill(id: string): boolean; on(e: "change", l: () => void): () => void };
  styles: () => { id: string; name: string }[];
  sampler: { active(): SamplerSetup | null; sampleName(id: string | null): string };
  sessions: { list(): { id: string; name: string }[]; activeId(): string | null; activate(id: string, when?: "now"): unknown; on(l: () => void): () => void };
  instruments: { all(): { id: string; name: string }[]; activeId(): string; select(id: string): void };
  macros: { list(): { id: string; name: string }[]; amountOf(id: string): number; set(id: string, v: number): void; on(l: () => void): () => void };
}

const MAX_SESSIONS = 16, MAX_MACROS = 16, MAX_INSTR = 32;
export function createPkPadControl(d: PkPadDeps): PkPadControl {
  const down = new Map<number, number>(); const listeners = new Set<() => void>(); const ping = () => { for (const l of listeners) l(); };
  const offs = [d.smart.on("change", ping), d.rhythm.on("change", ping), d.sessions.on(ping), d.macros.on(ping)];
  void offs;
  return {
    noteDown(n) { down.set(n, (down.get(n) ?? 0) + 1); d.virtualNote(true, n); ping(); },
    noteUp(n) { const c = (down.get(n) ?? 0) - 1; if (c <= 0) down.delete(n); else down.set(n, c); d.virtualNote(false, n); ping(); },
    held: (n) => down.has(n),
    drumHit: (p) => d.playDrum(p), drumsOn: () => d.rhythm.isDrums(), setDrums: (on) => d.rhythm.setDrums(on), fill: (id) => { d.rhythm.fill(id); },
    smartMode: () => d.smart.config().mode, setSmartMode: (m) => d.smart.update({ mode: m as never }),
    rhythmMode: () => d.rhythm.config().mode, setRhythmMode: (m) => d.rhythm.update({ mode: m }),
    arpMode: () => d.rhythm.config().arpMode, setArpMode: (m) => d.rhythm.update({ arpMode: m }),
    styles: () => d.styles().slice(0, 16), styleId: () => d.rhythm.config().styleId, setStyle: (id) => d.rhythm.update({ styleId: id }),
    sample(i) {
      const s = d.sampler.active(); if (!s || i < 0) return null;
      if (s.kind === "kit") { const p = s.pads[i]; return p ? { note: p.note, name: d.sampler.sampleName(p.sampleId) } : null; }
      if (s.kind === "slicer") return i < Math.max(1, s.slices.length) ? { note: s.firstNote + i, name: `Slice ${i + 1}` } : null;
      return { note: s.rootNote - 12 + i, name: d.sampler.sampleName(s.sampleId) };
    },
    sessions: () => d.sessions.list().slice(0, MAX_SESSIONS).map((s) => ({ id: s.id, name: s.name, active: d.sessions.activeId() === s.id })),
    recallSession: (id) => { d.sessions.activate(id, "now"); },
    instruments: () => d.instruments.all().slice(0, MAX_INSTR).map((p) => ({ id: p.id, name: p.name, active: d.instruments.activeId() === p.id })), selectInstrument: (id) => d.instruments.select(id),
    macros: () => d.macros.list().slice(0, MAX_MACROS).map((m) => ({ id: m.id, name: m.name, amount: d.macros.amountOf(m.id) })), setMacro: (id, v) => d.macros.set(id, v),
    panic: () => { down.clear(); d.panic(); ping(); },
    on: (_e, l) => { listeners.add(l); return () => listeners.delete(l); },
  };
}
