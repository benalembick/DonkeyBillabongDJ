/** What a Performance Session contains, in a form a thumbnail card can draw (WP17B). Pure: reads the session only. */
import type { PerformanceSession } from "./sessions";

export const FACETS = ["smart", "rhythm", "instrument", "sampler", "zones", "macros", "mix", "visuals", "launchpad"] as const;
export type Facet = (typeof FACETS)[number];
export const FACET_LABEL: Record<Facet, string> = { smart: "Smart Play", rhythm: "Rhythm", instrument: "Instrument", sampler: "Sampler", zones: "Zones", macros: "Macros", mix: "Mix", visuals: "Visuals", launchpad: "Launchpad" };
export interface SessionCard { id: string; name: string; tone: "green" | "amber" | "pink" | "blue"; facets: Record<Facet, boolean>; count: number; headline: string; details: string[] }

export function sessionCard(s: PerformanceSession): SessionCard {
  const st = s.state; const l = st.live;
  const facets: Record<Facet, boolean> = {
    smart: !!l.smart && Object.keys(l.smart).length > 0, rhythm: !!l.rhythm && Object.keys(l.rhythm).length > 0, instrument: !!l.instrument, sampler: !!st.sampler, zones: !!st.zones,
    macros: st.macros.length > 0 || !!st.wheelMacro, mix: Object.keys(st.mix).length > 0, visuals: (st.mappings?.length ?? 0) > 0 || st.showEnabled === true, launchpad: !!st.launchpad,
  };
  const rhythmMode = l.rhythm?.mode && l.rhythm.mode !== "off" ? String(l.rhythm.mode) : null;
  const details: string[] = [];
  if (l.smart?.mode) details.push(`Play: ${String(l.smart.mode)}`);
  if (rhythmMode) details.push(`Rhythm: ${rhythmMode}`);
  if (typeof l.rhythm?.manualBpm === "number" && l.rhythm.tempoSource === "manual") details.push(`${Math.round(l.rhythm.manualBpm)} BPM`);
  if (l.manualKey) details.push(`Key ${l.manualKey}`);
  if (st.macros.length) details.push(`${st.macros.length} macro${st.macros.length === 1 ? "" : "s"}`);
  if (st.mappings?.length) details.push(`${st.mappings.length} show mapping${st.mappings.length === 1 ? "" : "s"}`);
  const tone: SessionCard["tone"] = facets.visuals ? "pink" : rhythmMode ? "amber" : facets.smart ? "green" : "blue";
  const count = FACETS.filter((f) => facets[f]).length;
  return { id: s.id, name: s.name, tone, facets, count, headline: details[0] ?? (facets.instrument ? "Instrument setup" : "Mix and settings"), details };
}
