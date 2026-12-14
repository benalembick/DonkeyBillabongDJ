/**
 * Preparation queue rules.
 *
 * The queue is an ordinary playlist (name below) — staging never touches the Auto DJ queue. These
 * helpers decide the few cases where preparation could still collide with a live performance:
 * the queue being the very playlist Auto DJ is running from (its repeat logic re-reads it), and
 * loading a track onto a deck Auto DJ is driving.
 */
import type { AutoDJState } from "../autodj/AutoDJ";
import { AUTO_DJ_DECKS } from "../autodj/AutoDJ";
import type { Playlist } from "./PlaylistStore";

export const PREPARATION_QUEUE_NAME = "Preparation Queue";

export function findPreparationQueue(playlists: readonly Playlist[]): Playlist | undefined {
  return playlists.find((p) => p.name === PREPARATION_QUEUE_NAME);
}

/** Editing the queue is locked while Auto DJ is running from that same playlist. */
export function queueEditLocked(auto: Pick<AutoDJState, "status" | "playlistId">, queueId: string | undefined): boolean {
  return !!queueId && auto.status !== "OFF" && auto.playlistId === queueId;
}

/** Auto DJ owns decks A and B while it is on; the other decks stay free for manual loading. */
export function deckLockedByAutoDJ(auto: Pick<AutoDJState, "status">, deck: number): boolean {
  return auto.status !== "OFF" && (AUTO_DJ_DECKS as readonly number[]).includes(deck);
}
