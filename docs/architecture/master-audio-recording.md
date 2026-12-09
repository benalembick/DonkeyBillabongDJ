# Master audio recording

The desktop mix recorder taps the existing Web Audio master after the clip guard and before the speaker destination. Headphone cue is a separate graph and is not connected to this tap. Sources are captured only when their existing route reaches the master; microphone monitoring is not changed or implicitly enabled.

`mix-capture-processor.ts` transfers stereo Float32 blocks from an AudioWorklet. `MasterRecorder` converts them to PCM16 outside the audio thread and feeds a bounded 16 MiB renderer queue. The Electron writer has a second 32 MiB bound, writes a `.partial.wav` asynchronously, patches the WAV header, fsyncs, renames atomically and writes a JSON sidecar. Interrupted partials are repaired as `.recovered.wav` at startup. A write or storage failure never stops DJ playback.

Initial format is stereo PCM16 WAV at the running AudioContext sample rate. No MP3 encoder was added. Recording begins only after an explicit user action.

