/** VML: per-layer colour filters ("looks") applied with the canvas filter list. `amount` 0..1 scales from no change to full strength. Brightness is kept ≤ ~1.2 and the composite guard still limits the final picture. */
export const FILTERS = ["none", "pop", "comic", "neon", "noir", "vintage", "warm", "cool", "dream", "faded", "negative", "blur"] as const;
export type FilterId = (typeof FILTERS)[number];
export const FILTER_LABELS: Record<FilterId, string> = { none: "None", pop: "Pop", comic: "Comic", neon: "Neon", noir: "Noir (B&W)", vintage: "Vintage", warm: "Warm", cool: "Cool", dream: "Dreamy glow", faded: "Faded", negative: "Negative", blur: "Blur" };
export interface LayerFilter { id: FilterId; amount: number }
export const NO_FILTER: LayerFilter = { id: "none", amount: 1 };
const f = (n: number) => n.toFixed(3);
/** Returns CSS filter functions (without leading/trailing spaces), or "" for none. */
export function filterCss(fl: LayerFilter | undefined): string {
  if (!fl || fl.id === "none") return "";
  const a = Math.max(0, Math.min(1, Number.isFinite(fl.amount) ? fl.amount : 1));
  if (a === 0) return "";
  switch (fl.id) {
    case "pop": return `saturate(${f(1 + 1.4 * a)}) contrast(${f(1 + 0.3 * a)}) brightness(${f(1 + 0.06 * a)})`;
    case "comic": return `saturate(${f(1 + 1.0 * a)}) contrast(${f(1 + 0.9 * a)})`;
    case "neon": return `saturate(${f(1 + 2.0 * a)}) contrast(${f(1 + 0.4 * a)}) hue-rotate(${Math.round(25 * a)}deg) brightness(${f(1 + 0.08 * a)})`;
    case "noir": return `grayscale(${f(a)}) contrast(${f(1 + 0.35 * a)})`;
    case "vintage": return `sepia(${f(0.75 * a)}) contrast(${f(1 + 0.1 * a)}) saturate(${f(1 - 0.15 * a)})`;
    case "warm": return `sepia(${f(0.25 * a)}) saturate(${f(1 + 0.3 * a)}) hue-rotate(${Math.round(-12 * a)}deg)`;
    case "cool": return `saturate(${f(1 + 0.1 * a)}) hue-rotate(${Math.round(28 * a)}deg) brightness(${f(1 - 0.03 * a)})`;
    case "dream": return `blur(${f(2.5 * a)}px) brightness(${f(1 + 0.1 * a)}) saturate(${f(1 + 0.3 * a)})`;
    case "faded": return `contrast(${f(1 - 0.2 * a)}) saturate(${f(1 - 0.35 * a)}) brightness(${f(1 + 0.05 * a)})`;
    case "negative": return `invert(${f(a)})`;
    case "blur": return `blur(${f(8 * a)}px)`;
  }
}
