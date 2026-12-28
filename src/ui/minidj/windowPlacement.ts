/** Pure window placement helpers (unit-tested; used by the Electron main process for the detached console). */
export interface Rect { x: number; y: number; width: number; height: number }
export const DEFAULT_SIZE = { width: 760, height: 620 };
export const MIN = { width: 420, height: 260 };
/** Pure: is at least a usable part of `b` visible on some display work area? */
export function visibleOn(b: Rect, areas: Rect[], minW = 200, minH = 120): boolean {
  return areas.some((a) => Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) >= minW && Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y) >= minH);
}
/** Pure: bounds to use: the saved ones if still on a connected display, else centred on `primary`. */
export function placeBounds(saved: Rect | null, areas: Rect[], primary: Rect): Rect {
  const ok = saved && [saved.x, saved.y, saved.width, saved.height].every(Number.isFinite) && saved.width >= MIN.width && saved.height >= MIN.height;
  if (ok && visibleOn(saved as Rect, areas)) return saved as Rect;
  const w = Math.min(DEFAULT_SIZE.width, primary.width), h = Math.min(DEFAULT_SIZE.height, primary.height);
  return { x: primary.x + Math.round((primary.width - w) / 2), y: primary.y + Math.round((primary.height - h) / 2), width: w, height: h };
}
