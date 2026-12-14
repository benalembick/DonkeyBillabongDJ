import { describe, expect, it } from "vitest";
import type { TrackInfo } from "../src/core/engine/types";
import { resolveTrackIntelligence } from "../src/library/ResolvedTrackIntelligence";
import type { IntelligenceState, TrackIntelligence } from "../src/library/TrackIntelligenceStore";
import type { TrackPreparation } from "../src/preparation/types";

const track = (p: Partial<TrackInfo> = {}): TrackInfo => ({ ref: "a.mp3", title: "A", artist: "DJ", album: "", source: "local", bpm: 124, key: "8A", genre: "Imported House", energy: 2, ...p });
const record = (p: Partial<TrackIntelligence> = {}): TrackIntelligence => ({ ref: "a.mp3", genre: null, year: null, energy: null, danceability: null, familiarity: null, singalong: null, contentStatus: "unverified", familySuitability: "unreviewed", trackVersion: null, color: null, notes: "", reviewNotes: "", reviewStatus: "unreviewed", lastReviewed: null, updatedAt: 10, provenance: {}, tagIds: [], ...p });
const prep = (p: Partial<TrackPreparation> = {}): TrackPreparation => ({ schemaVersion: 1, trackId: "sha256:a", refs: ["a.mp3"], fileSize: 1, title: "A", artist: "DJ", album: "", isrc: null, duration: 300, bpm: 124, key: "8A", keyConfidence: .8, energy: 4, energyConfidence: .7, sections: [], recommendedCues: [], gain: null, analysisVersion: 1, analysedAt: 1, updatedAt: 1, beatGrid: null, cuePoint: 0, cues: [], savedLoops: [], lastLoop: null, intel: { algorithm: "test", version: 1, derivedFrom: 1, computedAt: 1, energy: 6, energyConfidence: .9, danceability: .72, brightness: .4, bassIntensity: .8, percussive: .5, onsetDensity: 2, loudnessDb: -10, vocalPresence: null, vocalSource: null, introSec: 8, outroSec: 16, dropSec: null, breakdownSec: null, moods: ["driving"], moodSource: "rules-v1", genre: "House", subgenre: null, confidence: .75, unsupported: {} }, ...p });
const state = (r?: TrackIntelligence): IntelligenceState => ({ records: r ? { [r.ref]: r } : {}, tags: [{ id: "m1", category: "mood", name: "Driving", color: null, description: "", favorite: false, position: 0, count: 1 }, { id: "s1", category: "subgenre", name: "Deep House", color: null, description: "", favorite: false, position: 0, count: 1 }], loaded: true, revision: 1 });

describe("Resolved Track Intelligence", () => {
  it("keeps manual, legacy and audio energy separate and chooses approved Library energy", () => {
    const out = resolveTrackIntelligence("a.mp3", track(), prep({ setOverrides: { energy: 8, updatedAt: 2 } }), state(record({ energy: 9 })));
    expect(out.energy.manual).toMatchObject({ value: 9, origin: "user-approved" });
    expect(out.energy.legacy).toMatchObject({ value: 8, origin: "legacy-set-override" });
    expect(out.energy.audio).toMatchObject({ value: 6, origin: "audio-analysis", confidence: .9 });
    expect(out.energy.effective).toMatchObject({ value: 9, origin: "user-approved", conflict: { kind: "conflicting-manual", legacy: 8 } });
  });

  it("retains a legacy-only value without labelling it as audio analysis", () => {
    const out = resolveTrackIntelligence("a.mp3", track(), prep({ setOverrides: { energy: 7, updatedAt: 2 } }), state());
    expect(out.energy.effective).toMatchObject({ value: 7, origin: "legacy-set-override", conflict: { kind: "legacy-only" } });
    expect(out.energy.audio).toMatchObject({ value: 6, origin: "audio-analysis" });
  });

  it("keeps audio and DJ danceability as different scales", () => {
    const out = resolveTrackIntelligence("a.mp3", track(), prep(), state(record({ danceability: 8 })));
    expect(out.djDanceability10).toMatchObject({ value: 8, origin: "user-approved" });
    expect(out.audioDanceability01).toMatchObject({ value: .72, origin: "audio-analysis" });
  });

  it("uses stable mood/subgenre tags and preserves unmapped legacy text", () => {
    const out = resolveTrackIntelligence("a.mp3", track(), prep({ setOverrides: { moods: ["Driving", "Warehouse"], subgenre: "Tech House", updatedAt: 2 } }), state(record({ tagIds: ["m1", "s1"] })));
    expect(out.moods.value).toEqual(["Driving"]);
    expect(out.moods.conflict?.kind).toBe("unmapped-legacy");
    expect(out.unmappedLegacyMoods).toEqual(["Warehouse"]);
    expect(out.subgenres).toMatchObject({ value: ["Deep House"], origin: "user-approved" });
  });

  it("flags invalid legacy energy and ambiguous content identity", () => {
    const p = prep({ refs: ["a.mp3", "duplicate.mp3"], setOverrides: { energy: 12, updatedAt: 2 } });
    const r = record();
    const s = state(r); s.records["duplicate.mp3"] = record({ ref: "duplicate.mp3" });
    const out = resolveTrackIntelligence("a.mp3", track(), p, s);
    expect(out.energy.legacy.value).toBeNull();
    expect(out.energy.effective.value).toBe(6);
    expect(out.identityConflict?.kind).toBe("unresolved-identity");
  });
});
