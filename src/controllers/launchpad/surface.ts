/**
 * The Launchpad's physical surface, independent of any MIDI implementation: an 8 × 8 grid of pads,
 * eight round buttons along the top and eight down the right-hand side.
 *
 * Coordinates are as the player sees them: row 0 is the TOP row of pads, column 0 the LEFT column.
 * Side buttons are numbered 0–7 from the top; top buttons 0–7 from the left (Up, Down, Left, Right,
 * Session, User 1, User 2, Mixer on the MK2). Device adapters translate these to and from MIDI.
 */

export const GRID_SIZE = 8;
export const PAD_COUNT = GRID_SIZE * GRID_SIZE;

export type ButtonKind = "pad" | "top" | "side";
/** Stable, serialisable button identifier: "pad:<row>:<col>", "top:<index>" or "side:<index>". */
export type ButtonId = string;

export interface ButtonRef {
  kind: ButtonKind;
  /** pad: 0–7 from the top. top: always 0. side: same as index. */
  row: number;
  /** pad: 0–7 from the left. top: same as index. side: always 0. */
  col: number;
  /** pad: row * 8 + col (0–63). top/side: 0–7. */
  index: number;
}

/** MK2 top-row button names, left to right (Programmer's Reference Manual v1.03, figure 6: CC 104–111). */
export const TOP_BUTTON_NAMES = ["Up", "Down", "Left", "Right", "Session", "User 1", "User 2", "Mixer"] as const;
export const TOP = { up: 0, down: 1, left: 2, right: 3, session: 4, user1: 5, user2: 6, mixer: 7 } as const;

const inRange = (n: number) => Number.isInteger(n) && n >= 0 && n < GRID_SIZE;

export function padId(row: number, col: number): ButtonId {
  return `pad:${row}:${col}`;
}
export function topId(index: number): ButtonId {
  return `top:${index}`;
}
export function sideId(index: number): ButtonId {
  return `side:${index}`;
}

export function parseButtonId(id: string): ButtonRef | null {
  const pad = /^pad:(\d):(\d)$/.exec(id);
  if (pad) {
    const row = Number(pad[1]);
    const col = Number(pad[2]);
    return inRange(row) && inRange(col) ? { kind: "pad", row, col, index: row * GRID_SIZE + col } : null;
  }
  const edge = /^(top|side):(\d)$/.exec(id);
  if (!edge) return null;
  const index = Number(edge[2]);
  if (!inRange(index)) return null;
  return edge[1] === "top" ? { kind: "top", row: 0, col: index, index } : { kind: "side", row: index, col: 0, index };
}

/** All 80 buttons: pads row by row, then top, then side. */
export const ALL_BUTTONS: readonly ButtonId[] = [
  ...Array.from({ length: PAD_COUNT }, (_, i) => padId(Math.floor(i / GRID_SIZE), i % GRID_SIZE)),
  ...Array.from({ length: GRID_SIZE }, (_, i) => topId(i)),
  ...Array.from({ length: GRID_SIZE }, (_, i) => sideId(i)),
];

/** Human label, e.g. "Pad row 3 · col 5", "Session", "Side 2". 1-based for people. */
export function buttonLabel(id: ButtonId): string {
  const r = parseButtonId(id);
  if (!r) return id;
  if (r.kind === "pad") return `Pad row ${r.row + 1} · col ${r.col + 1}`;
  if (r.kind === "top") return TOP_BUTTON_NAMES[r.index];
  return `Side ${r.index + 1}`;
}
