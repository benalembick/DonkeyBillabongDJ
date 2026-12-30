# S02-B0 R1 – are the reported underruns audible? (audio loopback and audibility validation)

Date: 2026-12-28. **Headline: physical audibility could not be validated on this host (loopback capture is non-functional here), so no underrun is classified "confirmed audible". The counter semantics, the numerical signature of the events and the cause analysis (see the key-lock profile) make audible dropouts very likely in the failing cases, but that remains an inference until a physical/external capture is made.** Nothing was remediated. No driver was installed and no audio device, routing or system setting was changed.

## 1. What the counter is
Source: `src/audio/WebAudioEngine.ts` (≈ line 1028) reads Chromium's `AudioContext.playbackStats` (`underrunEvents`, `underrunDuration` s → ms, `totalDuration`); `createApp.ts` (≈ 512) forwards it; `AudioHealthProbe` (`src/vdj/engine/quality.ts`) converts cumulative values to deltas and re-baselines when a counter goes backwards (new AudioContext). Runtime probe (Electron 44.4.5 / Chromium 152): the object exposes `underrunDuration, underrunEvents, totalDuration, averageLatency, minimumLatency, maximumLatency, resetLatency`; `baseLatency = 0.010 s`; `renderCapacity` does not exist.

| Question | Answer |
|---|---|
| What increments it? | The audio **output device callback** found the render pipeline had not delivered a buffer in time (device-level starvation of the single output stream). It is not a JavaScript timer and not a per-deck metric. I could not read Chromium's implementation in this environment; the definition is from the W3C Web Audio draft (`AudioPlaybackStats`) and is **corroborated by measurement** (next row). |
| Is each event one missed deadline? | Measured: `underrunDuration / underrunEvents` = **9.8–10.2 ms in every run** (e.g. 533 events / 5,271 ms; 589 / 5,994; 1,003 / 9,841; 633 / 6,260; 7 / 70) – exactly one 10 ms device period (`baseLatency`). So **one event ≈ one whole 10 ms output buffer that was not delivered**; consecutive events can belong to one longer outage (a 100 ms outage would count as ~10). |
| Accumulated across decks/stages? | No: it is one counter on the output stream of the one AudioContext; the four deck worklets and the master graph all feed it. It cannot say *which* deck/stage was late. |
| Measured or inferred duration? | Reported by the audio stack (the app does not time it); in these data it is simply events × the device period, i.e. quantised. |
| Startup/shutdown? | Included: counters start with the context (`totalDuration`). A start-up burst is real (2,039 events in 21.5 s when 4 key-locked decks + VDJ + audience were all started at once), so measurement windows exclude a settle period. |
| Device change? | A new AudioContext resets the counters; the probe re-baselines (never reports negative). |
| Instrumentation overhead? | Reading the getter every 200 ms from the page is trivially cheap and does not run on the audio thread; its effect cannot be proven zero, but runs with 0 events existed with the poller active. |

## 2. Capture attempts (capture location matters)
| Attempt | Capture point | Result |
|---|---|---|
| A. Throw-away Electron recorder using Chromium `getDisplayMedia({audio:'loopback'})` (separate process, AudioWorklet writing float32) | Windows system render mix (post-app, pre-endpoint) | Capture plumbing works (stream with an audio track, continuous 48 kHz chunks) but **every sample was exactly 0** – including when an independent Chromium process played a 1 kHz tone at gain 0.2 to the default speakers. |
| B. Direct WASAPI shared-mode loopback in PowerShell (COM: `IMMDeviceEnumerator` → default render endpoint → `IAudioClient` with `AUDCLNT_STREAMFLAGS_LOOPBACK` → `IAudioCaptureClient`); `docs/testing/s02/scripts/wasapi_loop.ps1` | same | Initialised correctly (mix format 48 kHz, 2 ch, 32-bit float extensible) but **zero packets were delivered** in three tests, including while the isolated DJ app was rendering (its own underrun counter rising) and while a separate tone was playing. |
| C. In-app internal recording (existing mix recorder / worklet tap) | **Before** the output device | Not run: it sits upstream of the failure point (the audio graph renders correctly; the glitch happens when the *device* is not fed), so it can show graph discontinuities but **cannot** reveal output-device dropouts and would wrongly look "clean". Documented rather than presented as validation. |
| D. External hardware loopback / second recorder | Analogue/digital output | **Not available / not approved**; procedure below. |

Likely reasons for A/B (not established): the default render endpoint is a virtual or policy-restricted endpoint in this session, or the audio driver does not feed shared-mode loopback. Cause undetermined; **no system setting was changed to find out.** A separate observation: the default endpoint enumerates as "Speakers (4- Realtek(R) Audio)".

Analysis tooling prepared and checked against the captured-silence case only: `r1_analyse.mjs` (narrow-band demodulation per deck tone, 1 ms hop: envelope drop-outs < 50 % for ≥ 2 ms, phase second-difference jumps, digital-silence runs, correlation with counter increases). **It has not been validated on a real capture**, so it must not be read as proof of anything yet.

## 3. Classification of results (as required)
| Class | Result |
|---|---|
| Confirmed audible interruption | **None confirmed** (no listening, no capture) |
| Confirmed captured signal discontinuity | **None** (capture unavailable) |
| Diagnostic events without a detected interruption | **Cannot be claimed** (no detector had data) |
| Inconclusive | All audibility questions |
| Unavailable measurement | System/loopback capture on this host; per-deck deadline times (`renderCapacity`) |

## 4. Indirect evidence that the events are real glitches
* Event duration = exactly one device period (10 ms), the signature of whole buffers being missed rather than a counting artefact.
* A demonstrated sufficient cause for one regime (see `S02_B0_KEY_LOCK_PROFILE.md`): with four key-locked decks whose grain boundaries were forced to coincide, events ≈ 600–1,000 per 30 s ≈ 20–33 per second, of the order of the grain-boundary rate (47/s); with key lock off or boundaries spread: 0. Failures that occur with *natural* starts (3 of 14 trials) are **not** explained by this and remain unattributed.
* The same runs showed 4–8 main-thread clock stalls (> 30 ms) – the whole app was starved, not just the counter.
* A silence of one 10 ms buffer repeated tens of times per second would be heard as a buzz/crackle; at 2–5 events per minute (typical quiet runs) it would be a rare tick. **Both are predictions, not captures.**

## 5. Physical validation procedure (needs the user; ~15 minutes, no software installed)
1. Reproduce a failing and a clean case with the isolated build (I can provide it) – or, in the installed app, load four tracks and enable key lock on all four decks with a single action while all four play.
2. Record the speaker/headphone output with an **independent device** (phone voice-recorder app placed at the speaker, or a laptop line-in / USB interface from the DDJ-SB headphone/master out) for 60 s per case. Use the generated tones (`docs/testing/s02/scripts/tone.mjs`: 500/740/1090/1570 Hz, one per deck) so gaps are measurable.
3. Note the app's counter before/after (Settings → Diagnostics, or `window.dbdj.audio.getPerformance().playbackStats`).
4. Listen first (buzz/ticks?), then open the recordings in any editor (e.g. Audacity, spectrogram view): dropouts show as 10 ms-wide breaks in each tone line. I can run `r1_analyse.mjs` on a WAV/raw export to quantify.
5. Optional hardware loopback (output → input of an interface) gives sample-accurate capture with no acoustic noise.

## 6. Recommended remediation options (none approved or implemented)
* **R1b** – obtain one physical capture (above) to turn the inference into a measurement.
* **KL-A** – decorrelate the decks' key-lock grain clocks (see key-lock profile): removes the demonstrated failure mode at no CPU cost.
* **R2** (not approved): larger `latencyHint` would add slack for any deadline miss but adds output latency; evidence now points at a specific burst, so it is the weaker lever.
* **R3** (not approved): shader pre-compilation targets the start-up/look-switch clusters seen earlier; not addressed by these experiments.
* **R6** – keep the counter in the diagnostics UI and document the semantics above (events × 10 ms; one counter for the whole output).
