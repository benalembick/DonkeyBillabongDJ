/**
 * VDJ clip/scene launcher model (WP3). Pure data + validation; LayerStudio executes triggers.
 * Grid: 8 columns × 4 rows = 32 slots per bank (matches a Launchpad's 8-wide pad block), up to 4 banks.
 * A slot only REFERENCES a scene or media asset by id. Triggering goes through LayerStudio (prepare / TAKE /
 * layer edits), so the safety guard, blackout and output authorisation always apply.
 */
export const LAUNCHER_KEY = "dbdj.vml.launcher.v1";
export const LAUNCHER_COLS = 8;
export const LAUNCHER_ROWS = 4;
export const SLOTS_PER_BANK = LAUNCHER_COLS * LAUNCHER_ROWS;
export const MAX_BANKS = 4;

export const SLOT_KINDS = ["scene", "video", "image", "overlay", "effect", "playlist"] as const;
export type SlotKind = (typeof SLOT_KINDS)[number];
export const TRIGGER_MODES = ["prepare", "take", "toggle", "oneshot", "loop", "hold"] as const;
export type TriggerMode = (typeof TRIGGER_MODES)[number];
export const SLOT_KIND_LABELS: Record<SlotKind, string> = { scene: "Scene", video: "Video", image: "Image", overlay: "Logo / overlay", effect: "Look (colour filter)", playlist: "Playlist" };
export const MODE_LABELS: Record<TriggerMode, string> = { prepare: "Prepare", take: "Take", toggle: "Toggle", oneshot: "One-shot", loop: "Loop", hold: "Hold" };
export const SLOT_COLOURS = ["#3b82f6", "#f59e0b", "#10b981", "#ef4444", "#a855f7", "#ec4899", "#14b8a6", "#eab308", "#94a3b8"] as const;

export interface Slot { id: string; kind: SlotKind; ref: string; name: string; color: string; mode: TriggerMode }
export interface Bank { name: string; slots: (Slot | null)[] }
export interface LauncherDoc { banks: Bank[] }

export const MODES_BY_KIND: Record<SlotKind, readonly TriggerMode[]> = {
  scene: ["prepare", "take"],
  video: ["prepare", "take", "toggle", "oneshot", "loop", "hold"],
  image: ["prepare", "take", "toggle", "hold"],
  overlay: ["prepare", "take", "toggle", "hold"],
  effect: ["prepare", "take", "toggle", "hold"],
  playlist: ["prepare", "take", "toggle", "loop", "hold"],
};
export const DEFAULT_MODE: Record<SlotKind, TriggerMode> = { scene: "prepare", video: "toggle", image: "toggle", overlay: "toggle", effect: "toggle", playlist: "toggle" };

const emptyBank = (n: number): Bank => ({ name: `Bank ${n}`, slots: Array.from({ length: SLOTS_PER_BANK }, () => null) });
export const emptyLauncher = (): LauncherDoc => ({ banks: [emptyBank(1)] });

const ID = /^[A-Za-z0-9._:-]{1,64}$/;
const COLOUR = /^#[0-9a-fA-F]{6}$/;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

export function sanitiseSlot(x: unknown): Slot | null {
  if (!isObj(x) || typeof x.id !== "string" || !ID.test(x.id) || typeof x.ref !== "string" || !ID.test(x.ref)) return null;
  const kind = (SLOT_KINDS as readonly unknown[]).includes(x.kind) ? (x.kind as SlotKind) : null; if (!kind) return null;
  const mode = (MODES_BY_KIND[kind] as readonly unknown[]).includes(x.mode) ? (x.mode as TriggerMode) : DEFAULT_MODE[kind];
  return { id: x.id, kind, ref: x.ref, name: (typeof x.name === "string" ? x.name : "").slice(0, 40) || "Clip", color: typeof x.color === "string" && COLOUR.test(x.color) ? x.color.toLowerCase() : SLOT_COLOURS[0], mode };
}
export function sanitiseLauncher(x: unknown): LauncherDoc {
  if (!isObj(x) || !Array.isArray(x.banks) || x.banks.length === 0) return emptyLauncher();
  const seen = new Set<string>();
  const banks = x.banks.slice(0, MAX_BANKS).map((b, i): Bank => {
    const src = isObj(b) && Array.isArray(b.slots) ? b.slots : [];
    const slots = Array.from({ length: SLOTS_PER_BANK }, (_, k) => { const s = sanitiseSlot(src[k]); if (!s || seen.has(s.id)) return null; seen.add(s.id); return s; });
    return { name: (isObj(b) && typeof b.name === "string" ? b.name : "").slice(0, 24) || `Bank ${i + 1}`, slots };
  });
  return { banks };
}

let seq = 0;
export const newSlotId = (): string => `k${Date.now().toString(36)}${(seq++ % 1296).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

export function makeSlot(kind: SlotKind, ref: string, name: string, color?: string, mode?: TriggerMode): Slot {
  return { id: newSlotId(), kind, ref, name: name.slice(0, 40) || "Clip", color: color && COLOUR.test(color) ? color : SLOT_COLOURS[0], mode: mode && MODES_BY_KIND[kind].includes(mode) ? mode : DEFAULT_MODE[kind] };
}
export function setSlotAt(d: LauncherDoc, bank: number, index: number, slot: Slot | null): LauncherDoc {
  if (bank < 0 || bank >= d.banks.length || index < 0 || index >= SLOTS_PER_BANK) return d;
  return { banks: d.banks.map((b, i) => (i === bank ? { ...b, slots: b.slots.map((s, k) => (k === index ? slot : s)) } : b)) };
}
/** Move a slot to another cell, swapping with whatever is there. */
export function moveSlot(d: LauncherDoc, bank: number, from: number, to: number): LauncherDoc {
  const b = d.banks[bank]; if (!b || from === to || from < 0 || to < 0 || from >= SLOTS_PER_BANK || to >= SLOTS_PER_BANK) return d;
  const slots = b.slots.slice(); [slots[from], slots[to]] = [slots[to], slots[from]];
  return { banks: d.banks.map((x, i) => (i === bank ? { ...x, slots } : x)) };
}
export function duplicateSlot(d: LauncherDoc, bank: number, index: number): LauncherDoc {
  const b = d.banks[bank], s = b?.slots[index]; if (!b || !s) return d;
  const free = b.slots.findIndex((x, i) => x === null && i > index) >= 0 ? b.slots.findIndex((x, i) => x === null && i > index) : b.slots.indexOf(null);
  if (free < 0) return d;
  return setSlotAt(d, bank, free, { ...s, id: newSlotId(), name: `${s.name} 2`.slice(0, 40) });
}
export function addBank(d: LauncherDoc): LauncherDoc { return d.banks.length >= MAX_BANKS ? d : { banks: [...d.banks, emptyBank(d.banks.length + 1)] }; }
export function renameBank(d: LauncherDoc, bank: number, name: string): LauncherDoc { return { banks: d.banks.map((b, i) => (i === bank ? { ...b, name: name.slice(0, 24) || b.name } : b)) }; }
export function findSlot(d: LauncherDoc, id: string): Slot | null { for (const b of d.banks) for (const s of b.slots) if (s?.id === id) return s; return null; }
export function slotAt(d: LauncherDoc, bank: number, index: number): Slot | null { return d.banks[bank]?.slots[index] ?? null; }
/** Layer id used when a slot places media into the program. */
export const slotLayerId = (s: Slot): string => `lc-${s.id}`.slice(0, 64);

export type SlotState = "empty" | "available" | "prepared" | "active" | "unavailable";
