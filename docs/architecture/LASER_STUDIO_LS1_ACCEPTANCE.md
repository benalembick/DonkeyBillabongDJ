# Laser Studio LS1 — acceptance record

Date: 2026-12-20. Work is uncommitted, untagged, unpushed.

## Automated results

| Check | Result |
|---|---|
| `npm run typecheck` | Clean |
| `tests/laser-policy.test.ts` | 28 / 28 |
| `tests/laser-studio.test.ts` | 30 / 30 |
| `tests/lighting.test.ts` (regression) | Pass |
| `tests/perf/laser.perf.test.ts` | 2 / 2 (numbers in LS1B §3) |
| Full suite | 2570 passed, 3 skipped, 1 failed (`tests/keylock.test.ts` timing budget, 0.97 ms vs 0.25 ms) — **flaky**: passes alone (10/10); unrelated code; the user's app was running |
| `npm run build` | Succeeds; Laser Studio ships as a lazy chunk |

Earlier in the session (before Laser Studio code): two perf tests (assistant health, a lighting reactive budget) also failed under load and passed alone.

## Hardware status

| Category | Status |
|---|---|
| Implemented | Gate, profiles, catalogue, preview, diagnostics, verification records |
| Simulated | All connectivity and gate behaviour, with mock bridges/interfaces |
| Actual DMX interface testing | **None** |
| Actual fixture verification | **None** |
| Physical emission acceptance | **None; not possible in this build** |
| Unverified | Every fixture capability; pattern geometry and DMX boundaries; colour variant; head count; multicolour CH1 value 64; all 25 ambiguities |

## Manual checks still needed (not done)

1. Open Lighting → Laser Studio in the built app; confirm sections, previews, saving and restart persistence.
2. With a laser patched and a DMX interface **disconnected from the fixture or the fixture unpowered / its output physically blocked**, confirm Overview shows the gate closed and requests held dark. Do not arm an interface connected to a live laser.
3. Confirm the Virtual Stage preview with a stage laser fixture.
4. Provide the independent assessment's conditions.

## Addendum — 0.1.70 release validation (real Electron, isolated profile)

Driven over CDP against the built `dist/` with a throwaway user-data directory (the live library was not opened). Art-Net was pointed at **127.0.0.1 only**; the test script acted as the DMX analyser. 32 UI/engine checks passed, including: navigation, Overview/hardware panel, 14 virtual and 25 PES patterns, rename/favourite/undo/redo, preview and thumbnail, Virtual Stage preview and clear, saved-preview library, bundle export/import, verification-record editing, diagnostics export, Help article, DMX Desk and Virtual Console still rendering, and **on-the-wire proof: with the Desk requesting 200 on every channel and output armed, laser channels 100–108 were 0 in the ArtDMX packets while conventional channels carried 200.** After restart the pattern name, favourite, saved preview and verification record persisted and the app started disarmed with the gate closed.

**Defect found and fixed:** the main-process document store's id check (`^[a-z]+_[a-z0-9_]+$`) rejected Laser Studio ids, so nothing persisted. Widened to a bounded safe charset (no leading dot, no `..`); regression test `tests/laser-persistence.test.ts` uses the real SQLite layer.

Full suite: 188 files, 2571 passed, 3 skipped, 0 failed (keylock passed this time). Quiet-machine perf: gate overhead ≈ 0.3 µs/tick (earlier 15 µs was load noise), catalogue filter 75 µs, path+transform 8 µs, thumbnail 19 µs.
The unrelated Art-Net status fix was kept out of the release commit.
