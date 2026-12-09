# Combined audio-visual recording

L6 extends the L5 semantic `CombinedRecorder` with an optional master-WAV reference. Existing event-only sessions remain valid and are labelled as such.

Every sync point uses `performance.now()` and may include recorded file-frame position, AudioContext frame and sample rate. This maps audio samples to DJ events, lighting beats, deck positions, master deck, BPM and Auto DJ state without relying on a UI timer. Lighting remains semantic; raw DMX, arming, blackout release and safety settings are never recorded.

Replay loads the WAV as local bytes and sends the saved lighting show only to isolated preview. Seek maps audio time to the nearest recorded lighting beat. This is logical synchronization, not a claim of sample-accurate physical fixture response.

