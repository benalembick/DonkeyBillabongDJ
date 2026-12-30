/**
 * Pop-out window placement (WP19). Pure geometry so it can be tested without a second monitor: a window remembered on a monitor that is
 * no longer connected is brought back onto a connected one instead of opening off-screen.
 */
export interface Screen { left: number; top: number; width: number; height: number }
export interface Rect { x: number; y: number; w: number; h: number }

const overlap = (r: Rect, s: Screen): number => Math.max(0, Math.min(r.x + r.w, s.left + s.width) - Math.max(r.x, s.left)) * Math.max(0, Math.min(r.y + r.h, s.top + s.height) - Math.max(r.y, s.top));

/** The screen holding most of the rectangle, or -1 when less than a 120×60 px corner of it is visible anywhere. */
export function screenOf(r: Rect, screens: Screen[]): number {
  let best = -1, area = 0;
  screens.forEach((s, i) => { const a = overlap(r, s); if (a > area) { area = a; best = i; } });
  return area >= 120 * 60 ? best : -1;
}

/**
 * Where to open a remembered window. If it is still (mostly) on a connected screen it stays where it was (just kept fully inside that
 * screen); otherwise it moves to the primary (first) screen near its top-left. Size is limited to the screen.
 */
export function fitToScreens(r: Rect, screens: Screen[]): { rect: Rect; moved: boolean } {
  if (!screens.length) return { rect: r, moved: false };
  const i = screenOf(r, screens); const s = screens[i >= 0 ? i : 0]!;
  const w = Math.min(r.w, s.width), h = Math.min(r.h, s.height);
  if (i < 0) return { rect: { x: s.left + 40, y: s.top + 40, w, h }, moved: true };
  const x = Math.max(s.left, Math.min(r.x, s.left + s.width - w)), y = Math.max(s.top, Math.min(r.y, s.top + s.height - h));
  return { rect: { x, y, w, h }, moved: x !== r.x || y !== r.y || w !== r.w || h !== r.h };
}

/** Index of the next screen after the one holding the window's centre (wraps). */
export function nextScreen(r: Rect, screens: Screen[]): number {
  if (screens.length < 2) return 0;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2; let cur = screens.findIndex((s) => cx >= s.left && cx < s.left + s.width && cy >= s.top && cy < s.top + s.height);
  if (cur < 0) cur = Math.max(0, screenOf(r, screens));
  return (cur + 1) % screens.length;
}
