# Audio-visual performance replay

Lighting → Performance Studio browses combined sessions, distinguishes WAV-backed and event-only recordings, displays event markers and monotonic sync counts, and plays local WAV data. Lighting replay loads the semantic show into isolated preview. Play, pause, stop and seek use the existing Show Studio transport.

Offline muxed video export is deferred. The current stack has no reliable offline audio/video mux path; adding one requires an approved media/rendering dependency and cancellation architecture. Replay never drives physical output by default.

