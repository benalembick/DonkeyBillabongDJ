# VDJ Studio — Audio Reactivity foundation (V1.4)

Scope of this checkpoint (VD1C): the **model and runtime** only. The visual reactivity *editor* (section 11 of the V1.4–V1.7 brief) is
deliberately not built until VD1C is approved.

Sources: `src/vdj/presets/mappings.ts`, `src/vdj/presets/runtime.ts`.

## Inputs (all from the existing VisualAudioFrame; nothing new is analysed)
bass, mid, treble, level, peak, beatPulse, onset, energy (track energy). Each is smoothed by the runtime before use. Anything the frame marks
unavailable (`v: null`), or any frame while audio is silent/paused/stopped, contributes **zero** — nothing is invented.

## Mapping
`Mapping { source, target, inMin, inMax, outMin, outMax, amount, attackMs, releaseMs, invert, curve, enabled }`, at most 8 per preset.
Targets: scale, rotation, speed, brightness, distortion, cameraMovement. A preset lists the targets it supports; others are ignored.
Pipeline per mapping: normalise to [inMin,inMax] → curve (linear / easeIn / easeOut / smoothstep) → invert → ×amount → attack/release
smoothing (dt based, so frame-rate independent) → scaled into [outMin,outMax]. Six factory reactivity sets: Balanced, Bass-driven,
Beat-driven, Treble detail, Gentle, High energy.

## Timing modes
* **Free**: uses the estimated beat pulse when present, otherwise nothing.
* **Beat / Bar**: a smooth cosine wave locked to the analysed beat / bar phase, used only while beat confidence ≥ 0.5.
  Below that confidence the runtime falls back to a smooth 2-second free-running wave and reports `timingFallback` — it never snaps to a
  fabricated grid.
* **Phrase**: not offered. No authoritative phrase information exists in the application today.

## Safety path (cannot be bypassed by a mapping)
1. A mapping can only drive the six visual targets above. There is no target for any safety limit, blackout or flash limit.
2. All audio-driven luminance goes through the `FlashGovernor` configured with the active profile's flash-rate, spacing, slew and
   beat-pulse limits, and is multiplied by the profile's beat-pulse cap.
3. The motion cap multiplies animation speed and the motion-like modulations (Reduced Motion ⇒ very little travel).
4. **Profile response limit** (added during the VD1C assessment): every audio smoother has a minimum time constant of
   `0.3 / maxFlashesPerSecond` seconds, so no displayed quantity can swing faster than the profile allows a flash to. Stricter profiles
   (Family, Reduced Motion, Ambient) respond more slowly. This was introduced because the first assessment run showed that spatial motion
   of audio-driven shapes (bar edges, ring edges, particles) produced more local luminance transitions per second than the profile limit.
5. Brightness = `safety.brightness × safety.intensity`, applied once.

## Determinism
No `Math.random`, no wall clock. `dt` is clamped to 0.1 s; a long stall does not cause a catch-up burst.
