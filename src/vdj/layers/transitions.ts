/** Scene-change transitions (WP6). The kind rides inside the existing single-number transition field so the audience protocol is unchanged. */
export const TRANSITIONS = ["cut", "fade", "dissolve", "wipe", "slide", "zoom"] as const;
export type TransitionKind = (typeof TRANSITIONS)[number];
export const TRANSITION_LABELS: Record<TransitionKind, string> = { cut: "Cut", fade: "Fade (via black)", dissolve: "Dissolve (crossfade)", wipe: "Wipe", slide: "Slide", zoom: "Zoom" };
/** Fallback thresholds: a transition that dims the picture this much, or costs this much per frame, is replaced by fade-through-black. */
export const FALLBACK_GAIN = 0.8;
export const FALLBACK_FRAME_MS = 45;

const CODES = ["fade", "dissolve", "wipe", "slide", "zoom"] as const;
/** cut → 0 (no transition); otherwise code*10000 + milliseconds (fade is code 0, so plain millisecond values keep their old meaning). */
export function encodeTransition(kind: TransitionKind, ms: number): number {
  if (kind === "cut") return 0;
  return CODES.indexOf(kind) * 10000 + Math.max(100, Math.min(5000, Math.round(ms)));
}
export function decodeTransition(t: number): { kind: TransitionKind; ms: number } {
  if (!Number.isFinite(t) || t <= 0) return { kind: "cut", ms: 0 };
  const code = Math.floor(t / 10000), ms = Math.max(100, Math.min(5000, t % 10000 || 100));
  return { kind: CODES[code] ?? "fade", ms };
}
const ease = (p: number) => p * p * (3 - 2 * p);
export const easedProgress = (elapsed: number, ms: number): number => ease(Math.max(0, Math.min(1, elapsed / Math.max(1, ms))));
