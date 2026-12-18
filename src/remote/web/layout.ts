/** Layout classification for the phone/tablet/desktop remote. One codebase, five layouts (Phase R2.2). */
export type LayoutMode = "phone-portrait" | "phone-landscape" | "tablet-portrait" | "tablet-landscape" | "desktop";

/**
 * Pure classifier so it can be unit-tested. `fine` = a precise pointer (mouse/trackpad) is the primary input.
 * - A desktop browser window (fine pointer, >= 900 px wide) is "desktop" however it is shaped.
 * - A short landscape screen (< 520 px high) is a phone held sideways.
 * - Portrait and < 600 px wide is a phone; portrait and wider is a tablet (an iPad in split view is still a tablet layout).
 * - Otherwise landscape and tall enough is a tablet.
 */
export function classify(w: number, h: number, fine: boolean): LayoutMode {
  if (fine && w >= 900) return "desktop";
  const landscape = w > h;
  if (landscape && h < 520) return "phone-landscape";
  if (w < 600) return "phone-portrait";
  return landscape ? "tablet-landscape" : "tablet-portrait";
}

/** Phones and landscape-phones use a compact mixer with a Faders / EQ switch; wider screens show full strips. */
export const isPhone = (m: LayoutMode): boolean => m === "phone-portrait" || m === "phone-landscape";
/** Layouts whose navigation is a vertical rail on the left; the others use a bottom bar. */
export const hasRail = (m: LayoutMode): boolean => m === "phone-landscape" || m === "tablet-landscape" || m === "desktop";
/** Layouts that show the multi-panel workspace (Library, Mixer and Auto DJ beside the decks). */
export const isWorkspace = (m: LayoutMode): boolean => m === "tablet-landscape" || m === "desktop";

/** How many decks to show at once for a layout and the user's preference. */
export function decksShown(mode: LayoutMode, pref: string, deckCount: number, width: number): number {
  if (deckCount <= 1) return Math.max(deckCount, 0);
  if (pref === "single") return 1;
  if (pref === "dual") return Math.min(2, deckCount);
  if (pref === "four") return deckCount;
  if (pref === "performance") return Math.min(2, deckCount); // the Performance view always shows a pair
  if (mode === "phone-portrait") return 1;
  if (mode === "desktop" && width >= 1280 && deckCount >= 4) return 4;
  return Math.min(2, deckCount);
}
