/** Reload the window after a deliberate mode switch (the window is built for one mode at boot). The start-up question is skipped once, because the person just answered it. */
export const SKIP_CHOOSER_KEY = "dbdj.dist.skipChooser";
export function reloadForMode(): void {
  try { sessionStorage.setItem(SKIP_CHOOSER_KEY, "1"); } catch { /* storage unavailable: the question may appear once more */ }
  window.location.reload();
}
export function consumeSkipChooser(): boolean {
  try { const v = sessionStorage.getItem(SKIP_CHOOSER_KEY) === "1"; if (v) sessionStorage.removeItem(SKIP_CHOOSER_KEY); return v; } catch { return false; }
}
