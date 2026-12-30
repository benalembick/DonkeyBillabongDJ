/**
 * The mapping workspace's ear: a VisualAudioAdapter on the app's shared analysis (one FFT read per tap however many are
 * listening) plus the master deck's beat grid. It listens only while the workspace is open.
 */
import type { VisualAudioAdapter } from "../vdj/audio/VisualAudioAdapter";
import type { VisualAudioFrame } from "../vdj/contracts/audioFrame";
import { SILENT, type MusicInput } from "./music";

export interface DeckBeat { deck: number; beat: number; bpm: number; phraseAnchorBeat: number; title: string }
export interface MappingMusic { start(): void; stop(): void; read(): MusicInput & { phraseAnchorBeat: number; track: string }; frame(): VisualAudioFrame | null }

export function mappingMusicSource(adapter: VisualAudioAdapter, deckBeat: () => DeckBeat | null): MappingMusic {
  return {
    start: () => adapter.start(),
    stop: () => adapter.stop(),
    frame: () => adapter.latest(),
    read() {
      const f = adapter.latest(), b = deckBeat();
      const beat = { beat: b?.beat ?? null, bpm: b?.bpm ?? null, phraseAnchorBeat: b?.phraseAnchorBeat ?? 0, track: b?.title ?? "" };
      if (!f || f.playback !== "playing" || f.silent) return { ...SILENT, ...beat };
      return { ...beat, bass: f.bass.v ?? 0, mid: f.mid.v ?? 0, treble: f.treble.v ?? 0, level: f.level.v ?? 0, onsetPulse: f.transient, spectrum: f.spectrum, energy: f.trackEnergy.v, silent: false };
    },
  };
}
