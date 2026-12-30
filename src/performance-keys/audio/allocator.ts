/** Voice allocation (pure): which sounding voices to steal when a new note would exceed the polyphony cap. */
export interface VoiceInfo { id: number; startedAt: number; /** null while the key is held. */ releasedAt: number | null }

/**
 * Returns ids to kill so that `existing.length - victims + incoming <= capacity`. Voices already in their release tail go first
 * (oldest release first — least audible), then the longest-held voice. Never more victims than needed.
 */
export function pickVictims(existing: readonly VoiceInfo[], capacity: number, incoming: number): number[] {
  const over = existing.length + incoming - Math.max(1, capacity);
  if (over <= 0) return [];
  const releasing = existing.filter((v) => v.releasedAt !== null).sort((a, b) => a.releasedAt! - b.releasedAt! || a.id - b.id);
  const held = existing.filter((v) => v.releasedAt === null).sort((a, b) => a.startedAt - b.startedAt || a.id - b.id);
  return [...releasing, ...held].slice(0, over).map((v) => v.id);
}
