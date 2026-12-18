# Remote Phase R2.2: Mobile Interface Redesign (0.1.64)

Status: built, **uncommitted**. Physical iPhone/iPad testing is **outstanding**. R2.3 has not been started.

## 1. Design discovery (what was wrong in 0.1.63)
| Finding | Evidence | Resolution |
|---|---|---|
| Mixer faders hidden behind the fixed nav at scroll 0 on small phones | R2.1 finding | Phone mixer is a Faders view that fits the screen; test asserts every fader and the crossfader are fully visible at scroll 0 |
| Strips 108 px × 5 scrolled sideways on phones; 5 knobs + fader + buttons per strip | R2.1 screenshots | Faders / EQ & filter switch on phones; full strips on tablets and desktop |
| Touch targets under 36 px (cue, assign, small buttons) | R2.1 matrix notes (6 per screen) | ~44 px on coarse pointers; R2.1 matrix now reports no small targets |
| No way to see what is playing away from Decks | – | Persistent now-playing bar |
| Remote audio only visible as a small icon | – | Audio status strip with quick mute on every screen |
| Landscape phones lost 42 px of height to the bottom bar | – | Left navigation rail on short landscape screens |
| Wide screens showed the phone layout stretched | – | Multi-panel workspace (tablet landscape, desktop) |
| Horizontal sliders could change while scrolling the page | touch-action: none | Scroll-safe sliders |
| Deck state relied on colour | chips | Words + glyphs + shapes |
| Zoom disabled (`user-scalable=no`) | index.html | Removed |

## 2. Proposed layouts (implemented as below; screenshots in `docs/remote/screenshots/r22-*`)
```
iPhone portrait          iPhone landscape            iPad portrait         iPad landscape / desktop
+---------------+        +--+------------------+     +----------------+    +--+---------------------+----------+
| top bar       |        |R | top bar          |     | top bar        |    |R | top bar                        |
| [A][B][C][D]  |        |A |------------------|     | audio strip    |    |A | waveform stack      | Library  |
| deck card     |        |I | waveform stack   |     | A deck | B deck|    |I | Deck A  | Deck B   | Mixer    |
| (title,BPM,   |        |L | Deck A | Deck B | M |     | mini mixer     |    |L | mini mixer          | Auto DJ  |
|  position,    |        |  | (compact)       |     | panels (library|    |  |  (collapsible panels)          |
|  CUE/PLAY/    |        |  |                  |     |  mixer, autodj)|    |  | now-playing                    |
|  SYNC, tempo, |        +--+------------------+     | now-playing    |    +--+--------------------------------+
|  8 pads)      |                                      | bottom nav     |
| now-playing*  |   * now-playing shows on every       +----------------+
| bottom nav    |     screen except Decks
+---------------+
```

## 3. Requirements coverage
| Req | Result |
|---|---|
| §23 responsive layouts | `layout.ts` classifies five layouts from one codebase; per-layout deck count, nav and workspace |
| §24 navigation | Bottom bar (portrait phone/tablet) or left rail (landscape phone, tablet landscape, desktop); arrow/Home/End keys; same six sections, room for future sections |
| §25 now-playing | `NowPlaying.tsx`: Auto DJ deck, else on-air deck; title, artist, art, progress, remaining, state word, play/pause if authorised; derived from host state only |
| §26 deck interface | Glyph + word states (◉ ON AIR, ▶ PLAYING, ◌ CUE, ❚❚ PAUSED, ∅ EMPTY, ⏳ LOADING, ⚠ ERROR), ⟳ AUTO DJ tag, ✓ on the selected chip, shapes for empty/cued/on-air decks |
| §27 mixer | Phone Faders and EQ & filter views; strips elsewhere; 44 px targets; same commands |
| §28 audio integration | Audio strip (listening, source, quality, delay, health, quick mute) and top-bar chip; no host output-mode control on the phone |
| §29 waveform foundation | `Waveform.tsx`: `WaveformSlot`, `WaveformStack` (dual/quad) show existing playback progress; no second waveform engine |
| §30 library foundation | `LibraryParts.tsx`: SearchBox, Breadcrumbs, CollectionCard, TrackRow, TrackSheet, LoadMore (auto + button), EmptyState, LoadingState; Library uses them; playlists row from existing data |
| §31 preferences | `prefs.ts`, versioned `dbdj.remote.prefs`: deck, layout, density, start screen, waveform, library list style, audio strip, panels, mixer view. Presentation only; legacy layout key migrated |
| §32 accessibility | See below |
| §33 gate | See section 5 |

Accessibility: ~44 px targets for important controls; slider `aria-valuetext`/orientation and keyboard (arrows, PageUp/Down); seek bar keyboard; focus-visible; reduced-motion already honoured; safe-area insets retained; zoom re-enabled; long titles ellipsised; sheet closes on Escape. Not assessed physically: VoiceOver/TalkBack, text-size scaling, real keyboard overlays.

## 4. Decisions and limitations
- Phone-landscape shows the mini mixer beside the decks (not centred between them); the faders/EQ phone views are the full mixer.
- Scroll-safe sliders: a touch that starts away from the thumb only engages after a deliberate sideways move (>8 px), so tap-to-jump on horizontal sliders is gone by design.
- `Library` is mounted inside workspace panels only while open.
- Waveform slots are containers around the existing progress bar. R3A decides the real content.
- Playwright's iPad (gen 11) viewport is 656×944, so portrait tablet threshold is 600 px.
- The R2.1 screenshots `r21-*.png` were regenerated by the R2.1 matrix against the new UI.
- Not changed: protocol, permissions, command bus, audio engine, host output modes.

## 5. Validation
- Typecheck clean; full suite 2232 passed / 0 failed (3 skipped); new `tests/remote-r22.test.ts` (11).
- `npm run test:remote-layouts` (new): 125 passed, 0 failed — layout classification per device, nav flush on all six screens, no horizontal overflow, now-playing placement and play/pause, mixer reachability at scroll 0, EQ view, touch target sizes, deck switching + remembered preference + preference contents, library parts, touch swipe on a slider does not change it, a deliberate drag does, audio strip and quick mute.
- R2.1 regression: `test:remote-browsers` 69/0, `test:remote-resilience` 27/0 on the new UI.
- Engines: Playwright WebKit (not Safari) and Chromium. Touch gestures via Chromium CDP only.
- Not exercised: R2A audio regression script was not re-run in this phase (no audio code changed; the Audio screen file is untouched).

## 6. Outstanding (physical)
iPhone/iPad Safari: address bar, safe areas, home-screen mode, rotation, one-hand reach, VoiceOver, WebKit touch scrolling on sliders, real Wi-Fi. `docs/remote/PHYSICAL_DEVICE_ACCEPTANCE_TEST.md` still applies; LAY items should be re-run.

## 7. Next-phase readiness
R2.3 (Remote Music Organisation) may build on the library components. Do not start without approval.
