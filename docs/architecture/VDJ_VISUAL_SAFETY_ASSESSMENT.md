# VDJ Studio — Visual Safety Assessment Harness (V1.3C)

`src/vdj/safety/assess.ts` — offline, deterministic, no DOM/GPU. Input: a sequence of RGBA frames (from synthetic fixtures or a readback of an engineering scene). Output: an `AssessmentResult` recording subject, scene config, algorithm version, standards used, profile, audio input, resolution, fps, frame count, measurements, per-check results, an overall status, **limitations** and **unverified** items.

## Statuses (never "safe")
`passed-implemented-checks` · `failed-implemented-checks` · `requires-review` · `not-assessed` · `unsupported`.

## Implemented checks
1. **General flash** — per-pixel opposing luminance changes ≥ 0.10 with darker state < 0.80, counted over any 1 s window; > 3 flashes (≥ 6 reversals) over more than 25 % of the frame **or** of the worst 341×256-equivalent window ⇒ fail.
2. **Red flash** — saturated-red state changes with u′v′ distance > 0.2, same rate/area test (a red↔grey flash of equal luminance is caught even though the luminance check passes).
3. **Sustained flashing** — repeated flashing over ≥ 25 % of a field for > 5 s ⇒ `review` even if rate-compliant (BT.1702 cumulative caution).
4. **Profile flash rate** and **mean luminance** — VDJ's own stricter limits, reported separately and labelled as engineering limits.
5. **Patterns** — reported `unsupported` (not implemented).

## Fixtures (offline only, never displayed live)
Black/white 1/2/4 Hz toggles, sub-threshold (5 %) and bright-dark (≥ 0.82) modulations, small vs large flash areas, red↔grey at equal luminance, 7 s of 1.5 Hz repeats, and a hostile 10 Hz drive through `FlashGovernor`. Tests: `tests/vdj-safety.test.ts` (23 tests).

## Known limitations
It approximates the published definitions per pixel; it is not a certified analyser (Harding/IRIS-class tools are certified, this is not). It uses relative luminance of sRGB; actual screen luminance, size, distance and ambient light are unknown. Areas use a monitor-like viewing geometry. Flashes shorter than a frame cannot be seen. The harness cannot cover parameters, palettes, audio inputs or quality levels that were not rendered. Future scenes must be assessed across their parameter ranges before any claim is made about them.
