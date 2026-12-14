/** Live preferences: toolbar layout, ranking profile, scope, shortcuts. Plain data, persisted by LiveService. */
import { DEFAULT_KEYMAP, WORKSPACE_KEYS, type KeyBinding } from "../../input/keyboard";
import { FACTORS, defaultActionParams, defaultMeaningfulPlay, type ActionId, type LivePrefs, type ToolbarPrefs, type Weights } from "./types";
import { PROFILES } from "./ranking";
import { ACTIONS } from "./recommend";

export const ALL_ACTIONS: ActionId[] = ACTIONS.map((a) => a.id);
export const DEFAULT_VISIBLE: ActionId[] = ["raise", "maintain", "lower", "floor", "singalong", "mixable", "requests", "mustPlay"];
export const defaultToolbar = (): ToolbarPrefs => ({ order: [...DEFAULT_VISIBLE, ...ALL_ACTIONS.filter((a) => !DEFAULT_VISIBLE.includes(a))], hidden: [], favourites: [], mode: "text", collapsed: false, inlineCount: 8 });
export const defaultPrefs = (): LivePrefs => ({ version: 1, profileId: "balanced", customWeights: { ...PROFILES[0]!.weights }, scope: null, referenceMode: "auto", playedPolicy: "deprioritise", params: defaultActionParams(), meaningful: defaultMeaningfulPlay(), toolbar: defaultToolbar(), autoRefresh: false, shortcuts: {} });

/** Tolerant load: unknown/old shapes get defaults, unknown actions are dropped, missing ones appended. */
export function validatePrefs(raw: unknown): LivePrefs {
  const d = defaultPrefs(), r = (raw && typeof raw === "object" ? raw : {}) as Partial<LivePrefs>, t = (r.toolbar ?? {}) as Partial<ToolbarPrefs>;
  const known = (a: unknown): a is ActionId => typeof a === "string" && (ALL_ACTIONS as string[]).includes(a);
  const order = [...new Set((t.order ?? []).filter(known))]; for (const a of d.toolbar.order) if (!order.includes(a)) order.push(a);
  const cw = { ...d.customWeights, ...(r.customWeights ?? {}) } as Weights; for (const f of FACTORS) if (!Number.isFinite(cw[f]) || cw[f] < 0) cw[f] = d.customWeights[f];
  return { ...d, ...r, version: 1, params: { ...d.params, ...(r.params ?? {}) }, meaningful: { ...d.meaningful, ...(r.meaningful ?? {}) }, customWeights: cw, shortcuts: { ...(r.shortcuts ?? {}) },
    toolbar: { order, hidden: (t.hidden ?? []).filter(known), favourites: (t.favourites ?? []).filter(known), mode: t.mode === "icons" ? "icons" : "text", collapsed: !!t.collapsed, inlineCount: Math.max(1, Math.min(15, Number(t.inlineCount) || 8)) } };
}

export const toggleAction = (t: ToolbarPrefs, a: ActionId): ToolbarPrefs => ({ ...t, hidden: t.hidden.includes(a) ? t.hidden.filter((x) => x !== a) : [...t.hidden, a] });
export const toggleFavourite = (t: ToolbarPrefs, a: ActionId): ToolbarPrefs => ({ ...t, favourites: t.favourites.includes(a) ? t.favourites.filter((x) => x !== a) : [...t.favourites, a] });
export function moveAction(t: ToolbarPrefs, a: ActionId, delta: -1 | 1): ToolbarPrefs { const i = t.order.indexOf(a), j = i + delta; if (i < 0 || j < 0 || j >= t.order.length) return t; const order = [...t.order]; [order[i], order[j]] = [order[j]!, order[i]!]; return { ...t, order }; }
/** Visible actions in order (favourites first), split into those shown inline and those in the overflow menu. */
export function layoutToolbar(t: ToolbarPrefs): { inline: ActionId[]; overflow: ActionId[] } {
  const vis = t.order.filter((a) => !t.hidden.includes(a)), fav = vis.filter((a) => t.favourites.includes(a)), rest = vis.filter((a) => !t.favourites.includes(a)), all = [...fav, ...rest];
  return { inline: all.slice(0, t.inlineCount), overflow: [...all.slice(t.inlineCount), ...t.order.filter((a) => t.hidden.includes(a)).slice(0, 0)] };
}

// ── keyboard shortcuts ────────────────────────────────────────────────────────────────────
export type LiveCommand = `live.action.${ActionId}` | "live.focusSearch" | "live.refresh" | "live.toggleHidePlayed" | "live.stage.next" | "live.stage.previous" | "live.openPreparationQueue" | "live.expandScope" | "live.toggleToolbar";
export const SHORTCUT_COMMANDS: { id: LiveCommand; label: string; combo: string }[] = [
  { id: "live.focusSearch", label: "Focus track search", combo: "Ctrl+Alt+KeyF" },
  { id: "live.action.raise", label: "Raise energy", combo: "Ctrl+Alt+ArrowUp" },
  { id: "live.action.maintain", label: "Maintain energy", combo: "Ctrl+Alt+Equal" },
  { id: "live.action.lower", label: "Lower energy", combo: "Ctrl+Alt+ArrowDown" },
  { id: "live.action.mixable", label: "Show compatible tracks", combo: "Ctrl+Alt+KeyM" },
  { id: "live.action.requests", label: "Show requests", combo: "Ctrl+Alt+KeyR" },
  { id: "live.action.mustPlay", label: "Show must-play tracks", combo: "Ctrl+Alt+KeyU" },
  { id: "live.toggleHidePlayed", label: "Hide / show played tracks", combo: "Ctrl+Alt+KeyH" },
  { id: "live.stage.next", label: "Select next event stage", combo: "Ctrl+Alt+ArrowRight" },
  { id: "live.stage.previous", label: "Select previous event stage", combo: "Ctrl+Alt+ArrowLeft" },
  { id: "live.openPreparationQueue", label: "Open Preparation Queue", combo: "Ctrl+Alt+KeyP" },
  { id: "live.refresh", label: "Refresh recommendations", combo: "Ctrl+Alt+KeyG" },
  { id: "live.expandScope", label: "Expand search scope", combo: "Ctrl+Alt+KeyE" },
];
export const comboOf = (b: Pick<KeyBinding, "code" | "ctrl" | "alt" | "shift">) => [b.ctrl ? "Ctrl" : "", b.alt ? "Alt" : "", b.shift ? "Shift" : "", b.code].filter(Boolean).join("+");
const existing = (): Map<string, string> => { const m = new Map<string, string>(); for (const b of [...DEFAULT_KEYMAP, ...WORKSPACE_KEYS]) m.set(comboOf(b), b.action); return m; };
export function effectiveShortcuts(overrides: Record<string, string | null>): Map<string, LiveCommand> {
  const m = new Map<string, LiveCommand>();
  for (const c of SHORTCUT_COMMANDS) { const combo = c.id in overrides ? overrides[c.id] : c.combo; if (combo) m.set(combo, c.id); }
  return m;
}
/** Conflicts: a combo bound twice inside the live set, or already used by an existing deck / mixer / workspace shortcut. */
export function shortcutConflicts(overrides: Record<string, string | null>): { combo: string; with: string }[] {
  const out: { combo: string; with: string }[] = [], seen = new Map<string, string>(), ex = existing();
  for (const c of SHORTCUT_COMMANDS) { const combo = c.id in overrides ? overrides[c.id] : c.combo; if (!combo) continue; if (seen.has(combo)) out.push({ combo, with: seen.get(combo)! }); else seen.set(combo, c.id); if (ex.has(combo)) out.push({ combo, with: ex.get(combo)! }); }
  return out;
}
/** Never fire a performance shortcut while the user is typing. */
export function isTypingTarget(el: { tagName?: string; isContentEditable?: boolean; getAttribute?: (n: string) => string | null } | null | undefined): boolean {
  if (!el) return false; const tag = (el.tagName ?? "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el.isContentEditable || el.getAttribute?.("role") === "textbox";
}
export function commandForEvent(e: { code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; target?: unknown }, overrides: Record<string, string | null>): LiveCommand | null {
  if (isTypingTarget(e.target as never)) return null;
  return effectiveShortcuts(overrides).get(comboOf({ code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey })) ?? null;
}
