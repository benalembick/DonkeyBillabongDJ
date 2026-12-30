/** Colours for the address map and patch list: one per fixture profile, in patch order; lasers are always orange. */
const PALETTE = ["#35a854", "#3a7bd5", "#9b59d0", "#17a2b0", "#d0507f", "#b89a2b", "#c9503f", "#6470d6", "#6f9e3a", "#a86b3c"];
const LASER = "#d9822b";

export function fixtureColours(fixtures: readonly { defId: string; universe: number; address: number }[], isLaser: (defId: string) => boolean): Map<string, string> {
  const map = new Map<string, string>();
  let next = 0;
  for (const f of [...fixtures].sort((a, b) => a.universe - b.universe || a.address - b.address)) {
    if (!map.has(f.defId)) map.set(f.defId, isLaser(f.defId) ? LASER : PALETTE[next++ % PALETTE.length]);
  }
  return map;
}
