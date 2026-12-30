/**
 * Musical layers (Phase T3a): which parts of the sound are present, bar by bar. Two honest sources:
 *  - frequency bands (always available once a reference is analysed): low end, kick-region hits, mids, highs/hats;
 *  - separated stems (when the library has a complete STEMS render): drums, bass, vocals, instruments.
 * These are activity measurements, not instrument recognition: "low end" means energy below 200 Hz, not "a bass guitar".
 */
import { percentile } from "../../production/drums/dsp";
import type { ReferenceAnalysis, ReferenceLayers, ReferenceSection } from "../types";

export type LayerId = "low" | "kick" | "mid" | "high" | "drums" | "bass" | "vocals" | "instruments";
export type StemPartId = "drums" | "bass" | "vocals" | "instruments";
export const STEM_LAYERS: readonly StemPartId[] = ["drums", "bass", "vocals", "instruments"];
export const LAYER_INFO: Record<LayerId, { label: string; source: "bands" | "stems"; hint: string }> = {
  low: { label: "Low end", source: "bands", hint: "Energy below 200 Hz (kick and bass together)" },
  kick: { label: "Kick-region hits", source: "bands", hint: "Low-frequency transients: a steady kick shows as constant activity" },
  mid: { label: "Mids", source: "bands", hint: "200 Hz – 2.5 kHz: body of synths, vocals, snares and claps" },
  high: { label: "Highs / hats", source: "bands", hint: "Transient energy above 2.5 kHz: hats, shakers, air" },
  drums: { label: "Drums (stem)", source: "stems", hint: "Level of the separated drums stem" },
  bass: { label: "Bass (stem)", source: "stems", hint: "Level of the separated bass stem" },
  vocals: { label: "Vocals (stem)", source: "stems", hint: "Level of the separated vocals stem" },
  instruments: { label: "Instruments (stem)", source: "stems", hint: "Everything that is not drums, bass or vocals" },
};
export const BAND_LAYERS: readonly LayerId[] = ["low", "kick", "mid", "high"];

export interface LayerSeries { id: LayerId; /** one value per bar */ values: number[]; present: boolean[]; /** Presence threshold used, same units as values. */ threshold: number }


const mean = (a: ArrayLike<number>, i0: number, i1: number): number => { let s = 0, n = 0; for (let i = i0; i < Math.min(i1, a.length); i++) { s += a[i]; n++; } return n ? s / n : 0; };

/** Presence: above a point 30% of the way up from the quiet to the loud end of the layer's own range (and above an absolute floor for dB series). */
export function presenceOf(values: number[], floor = -Infinity): { present: boolean[]; threshold: number } {
  if (!values.length) return { present: [], threshold: 0 };
  const lo = percentile(values, .1), hi = percentile(values, .95); const threshold = Math.max(floor, lo + (hi - lo) * .3);
  const flat = hi - lo < 1e-6; return { present: values.map((v) => !flat && v > threshold && v > floor), threshold };
}

/** Per-bar series from the T2 analysis curves (no new audio analysis). */
export function bandLayers(a: ReferenceAnalysis): LayerSeries[] {
  const bars = a.novelty.length; const per = a.beatsPerBar; const c = a.curves;
  const src: Record<string, number[]> = { low: c.low, kick: c.fluxLow, mid: c.mid, high: c.fluxHigh };
  return BAND_LAYERS.map((id) => {
    const values = Array.from({ length: bars }, (_, b) => mean(src[id], b * per, (b + 1) * per));
    return { id, values, ...presenceOf(values) };
  });
}

export function stemLayers(l: ReferenceLayers): LayerSeries[] {
  return STEM_LAYERS.map((id) => { const values = l.stems[id]; return { id, values, ...presenceOf(values, -55) }; });
}

export interface SectionLayerRow { id: LayerId; /** fraction of the section's bars the layer is present in */ share: number; enters: boolean; leaves: boolean }
export interface SectionLayers { sectionId: string; name: string; rows: SectionLayerRow[] }

/** For each section: how much of it each layer is present in, and what enters or leaves against the previous section. */
export function sectionLayers(series: LayerSeries[], sections: ReferenceSection[], t0: number, bar: number): SectionLayers[] {
  const list = sections.filter((s) => s.review !== "rejected").sort((a, b) => a.start - b.start); const out: SectionLayers[] = []; let prev: SectionLayers | null = null;
  for (const s of list) {
    const b0 = Math.max(0, Math.round((s.start - t0) / bar)), b1 = Math.max(b0 + 1, Math.round((s.end - t0) / bar));
    const rows = series.map((l): SectionLayerRow => { let on = 0, n = 0; for (let b = b0; b < Math.min(b1, l.present.length); b++) { n++; if (l.present[b]) on++; } const share = n ? on / n : 0; const before = prev?.rows.find((r) => r.id === l.id)?.share; return { id: l.id, share, enters: before !== undefined && before < .3 && share >= .5, leaves: before !== undefined && before >= .5 && share < .3 }; });
    const row = { sectionId: s.id, name: s.name, rows }; out.push(row); prev = row;
  }
  return out;
}

/**
 * Stem levels per bar from the cache's Int16 interleaved PCM [vL vR dL dR bL bR]. "Instruments" is the original minus the
 * three stems when the decoded original is given (otherwise it is left out). Async so a long track never blocks the UI.
 */
export async function stemBarLevels(raw: Int16Array, frames: number, rate: number, t0: number, bar: number, bars: number, original?: { left: Float32Array; right: Float32Array; rate: number }, signal?: AbortSignal): Promise<Record<StemPartId, number[]>> {
  const out: Record<StemPartId, number[]> = { drums: [], bass: [], vocals: [], instruments: [] }; const I16 = 1 / 32768; const db = (x: number) => 20 * Math.log10(Math.max(1e-9, x));
  const ratio = original ? original.rate / rate : 1;
  for (let b = 0; b < bars; b++) {
    if (signal?.aborted) throw Object.assign(new Error("Cancelled"), { name: "AbortError" });
    const i0 = Math.max(0, Math.floor((t0 + b * bar) * rate)), i1 = Math.min(frames, Math.floor((t0 + (b + 1) * bar) * rate)); const n = Math.max(1, i1 - i0);
    let v = 0, d = 0, ba = 0, ins = 0;
    for (let i = i0; i < i1; i++) {
      const j = i * 6; const vl = raw[j] * I16, vr = raw[j + 1] * I16, dl = raw[j + 2] * I16, dr = raw[j + 3] * I16, bl = raw[j + 4] * I16, br = raw[j + 5] * I16;
      v += (vl * vl + vr * vr) / 2; d += (dl * dl + dr * dr) / 2; ba += (bl * bl + br * br) / 2;
      if (original) { const k = Math.min(original.left.length - 1, Math.floor(i * ratio)); const il = original.left[k] - (vl + dl + bl), ir = original.right[k] - (vr + dr + br); ins += (il * il + ir * ir) / 2; }
    }
    out.vocals.push(db(Math.sqrt(v / n))); out.drums.push(db(Math.sqrt(d / n))); out.bass.push(db(Math.sqrt(ba / n))); out.instruments.push(original ? db(Math.sqrt(ins / n)) : -120);
    if (b % 8 === 7) await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}
