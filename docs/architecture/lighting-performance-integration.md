# Lighting Performance Integration — Architecture (Phases L1, L2 and L3)

Status: **Phases L1, L2 and L3 implemented** (December 2026): Launchpad MK2 control of the existing DJ Lighting module,
advanced performance (L2) and intelligent music-reactive lighting (L3, at the end of this document). L4 is in [lighting-show-studio.md](lighting-show-studio.md) and L5 in [dj-lighting-integration.md](dj-lighting-integration.md); L6 is planned only — see [the lighting roadmap](../roadmaps/lighting-development-roadmap.md). User guide:
[docs/user-guides/launchpad-lighting-guide.md](../user-guides/launchpad-lighting-guide.md). Physical acceptance:
[checklist §J](../testing/launchpad-hardware-test-checklist.md). The DJ Lighting module itself: [docs/LIGHTING.md](../LIGHTING.md).
The Launchpad layer: [launchpad-performance-integration.md](launchpad-performance-integration.md).

The Launchpad becomes a lighting controller; the DDJ-SB keeps playing and mixing. Nothing new talks to fixtures:
every lighting change goes through the **existing** `DmxEngine` and the **existing** output loop and adapters.

---

## 1. Existing DJ Lighting architecture (assessment before L1)

| Area | Found | L1 |
|---|---|---|
| Engine | `DmxEngine`: universes × 512, **layers** (desk, sound, input) HTP-merged, **claims** (LTP, used by movement), grand master on light-output channels only (mask from channel types), non-destructive **blackout**, output inversion | Reused. Added a `perform` layer and an `identify` layer, **claim priority** (perform beats sound links; identify beats both) and **freeze** |
| Outputs | Art-Net (UDP, ArtPoll "connected" = a node answered), sACN/E1.31 (multicast/unicast, never "connected"), USB DMX Enttec Pro / Open DMX (Web Serial). 40 Hz loop, change-only + 1 s keep-alive. Exit behaviour: zero or hold | Reused unchanged; added an **arming gate** in the loop. No new protocol |
| Fixtures | Typed channels (intensity, red…uv, strobe, pan/tilt (+fine), speed, colour wheel, gobo, macro, laser, unknown, generic); generic library + QLC+ import; overlap checks | Reused; the registry **derives** from it |
| Groups | Desk channel selection only (transient) | **New** persisted fixture groups |
| Scenes, colour presets, palettes, chases, effects engine | None ("next steps" in LIGHTING.md) | **New** scenes / colours / palettes as stored performance-layer states; **no** new effects engine |
| Music-reactive | Sound-to-light (bands, grid beats, beat flash, downbeat accent, movement, channel links, per-fixture looks, strobe on drops + manual strobe ≤ 12 Hz) | Exposed as existing effects (toggles, brightness, speed). Not extended |
| Catalogue actions | `lighting.blackout` (toggle), `lighting.master`, `lighting.desk.clear`, `lighting.sound.*`, `lighting.strobe(.toggle)` | Kept; added explicit and performance actions (§5) |
| Preview / arming / ownership | None (output transmits from start; HTP between sources) | **New**: preview copy, output arming, ownership via claims |
| Persistence | `lighting.json` (desktop) / localStorage, one `LightingConfig` | Extended with `performance`, `safety`, `armAtStart` (backward-compatible migration) |
| UI | Lighting area: Virtual Console · DMX Desk · Fixtures · Inputs/Outputs; Lighting bar with MASTER + BLACKOUT | Added a Performance tab, a collapsible Launchpad strip, state chips |

**Directly exposable:** blackout, master, sound-to-light on/off/beat flash/downbeat accent/movement/brightness/speed, strobe.
**Minor extensions:** claim priority, freeze, arming gate, output limit, rapid-flashing switch, colour conversion shared.
**Future architecture (not L1):** effect generators (chase, rainbow, sweep, bounce, sparkle), colour-wheel colour mapping,
zoom/focus/prism/colour-temperature channel types, pan/tilt control from the Launchpad, show timelines. No blocker for L1.

## 2. Components

```
Launchpad pads ─┐  (lightingActions.ts)            Lighting → Performance tab, Launchpad strip
Virtual pads ───┤                                           │
Catalogue (MIDI Learn, DDJ-SB mappings, keyboard) ──────────┤
                ▼                                           ▼
        LightingPerformance (src/lighting/performance/LightingPerformance.ts)
          selection · live PerformState ──render──► DmxEngine layer "perform" (+ claims)
                      preview PerformState (never rendered)          │ existing HTP merge / claims (priority) / freeze
          scenes · colours · palettes · groups (config)              │ grand master ≤ max output · blackout
          scheduler (shared) · ownership · identify ──► layer "identify"
                ▼                                                    ▼
        LightingService (existing) ── tick 40 Hz ── armed? ──► Art-Net / sACN / USB DMX (existing adapters)
```

| File | Role |
|---|---|
| `src/lighting/performance/types.ts` | Groups, colours, palettes, scenes, settings, safety; `PerformState` |
| `src/lighting/performance/registry.ts` | Capability-aware fixture registry (derived, never stored) |
| `src/lighting/performance/colours.ts` | 32 built-in colours, 14 palettes, palette assignment order |
| `src/lighting/performance/LightingPerformance.ts` | The controller (selection, looks, groups, scenes, preview, ownership, timing, identify, bus actions) |
| `src/controllers/launchpad/lightingActions.ts` | Launchpad pad actions + LED feedback |
| `src/controllers/launchpad/profiles.ts` | The five lighting factory profiles |
| `src/ui/lighting/LightingPerformanceTab.tsx` | Performance tab, Launchpad strip, state chips |
| `src/ui/launchpad/LaunchpadLightingPanel.tsx` | Tools → Launchpad → Lighting readout |
| `src/ui/help/LaunchpadLightingHelpArticle.tsx` | In-app Help article |

## 3. Fixture registry

`describeFixtures()` builds `FixtureInfo` per patched fixture on demand (cached until the config or an output status
changes): id, name, type (definition category), manufacturer/model, mode, protocol, universe, address, channels,
**capabilities** (from channel types only), groups, warnings, and four honest connectivity levels:

| Level | Meaning |
|---|---|
| configured | patched (always true) |
| enabled | its universe has an output protocol |
| output | that output's link state (Art-Net "connected" = a node answered ArtPoll; sACN / Open DMX only "sending"; USB Pro "connected" = the interface answered) |
| confirmed | **always false** — DMX has no per-fixture acknowledgement |

Capabilities: dimmer, red, green, blue, white, amber, uv, colourWheel, pan, tilt, gobo, shutter (strobe), speed,
effects (macro), laser, generic, unknown — from definitions. **colourTemperature, zoom, focus, prism** are listed but no
fixture reports them: the definition format has no such channel types yet (L2). L1 controls dimmer, red, green, blue,
white (derived) and generic. Excluded from performance control: **lasers** (never) and fixtures **without a definition**.
Warnings: no definition, address conflict, past channel 512, universe without output, output error.

## 4. Performance state, rendering and ownership

`PerformState = { looks: fixtureId → { colour?: RGB 0..1, dimmer?: 0..1 }, muted: groupIds }`. Runtime only — **never
persisted**, so a restart never brings a look back by itself (only scenes, which must be launched).

Rendering (`render()`), per fixture with a look or in a dark group, skipping excluded and automation-owned fixtures:
* intensity / generic channel ← dimmer (0 when dark).
* red/green/blue/white/amber/uv ← `colourComponent()` — **the same conversion sound-to-light uses** (white = min(R,G,B),
  amber/UV 0) — × dimmer only when the fixture has no dimmer channel (0 when dark and no dimmer).
* Every written channel is **claimed** (LTP), so a chosen colour is exactly that colour, not HTP-mixed with the desk or
  sound. Releasing (AUTO / release) removes looks and claims; the desk / sound show again. Position, strobe, effect,
  colour-wheel, gobo and laser channels are never written.

**Brightness calculation:** `output = fixture level (performance look, else whatever the desk/sound gives) × grand master`,
where the grand master is `min(master, maxOutput)` and applies to light-output channels of every layer. Group faders
**set the members' own levels** (no group multiplier), so a fixture in several groups is never multiplied twice. Groups
differ → "mixed" (fader shows the range). **Dark groups:** a fixture is dark if *any* of its groups is dark (levels kept).

**Ownership:** sound-to-light owns a fixture's colour/level when sound is on and the fixture is in its list. Colour /
level / dark / scene writes skip owned fixtures (pads violet, message) unless **MANUAL** override is on; with MANUAL the
perform layer's claims (priority 10) beat sound's (0). MANUAL off drops the looks of owned fixtures (automation back).
Unrelated fixtures and parameters stay available. Blackout and the output limit apply regardless of owner. Auto DJ owns no
lighting in L1 (L5). The pattern (refuse + explicit override + violet) mirrors the Phase 2C mixer, without coupling audio
automation to lighting.

## 5. Actions

Pad actions: `lighting.colour`, `lighting.palette`, `lighting.group`, `lighting.level`, `lighting.fader`,
`lighting.groupMute`, `lighting.scene` (launch / preview / alt = capture-if-empty-else-preview), `lighting.effect`
(momentary for strobe), `lighting.quantize`, `lighting.control` (22 global controls), `lighting.fixture` (diagnostics).

Catalogue (MIDI Learn, DDJ-SB mappings, keyboard, Launchpad "application action"):
`lighting.blackout.on|off`, `lighting.output.arm|disarm`, `lighting.freeze`, `lighting.master.up|down`, `lighting.manual`,
`lighting.release(.all)`, `lighting.preview(.apply)`, `lighting.select.all|clear`, `lighting.group.bank.next|prev`,
`lighting.groupN.select|toggle|mute|dimmer` (N = group pad 1–16), `lighting.dimmer(.up|.down)`, `lighting.rgb.red|green|blue`,
`lighting.colour.<id>` (32), `lighting.palette.<id>` (14), `lighting.sceneN` (1–64), `lighting.scene.next|prev|restore`.
Existing `lighting.*` actions unchanged. No DDJ-SB factory mapping changed.

Conceptual names from the spec map as: fixture.select → `lighting.fixture`/group pads; colour.setRGB → `lighting.rgb.*`;
colour.setPreset → `lighting.colour.*`; colour.setPalette → `lighting.palette.*`; colour.reset → release; dimmer.* →
`lighting.dimmer*`; master.* → `lighting.master*`; group.toggleMute → `lighting.groupN.mute`; scene.* → `lighting.scene*`,
capture via pad "alt" / UI; effect.* → existing sound-to-light actions; blackout/freeze/manualOverride/preview/output → as above.
Not exposed (no implementation): colour.setWhite as a separate channel control, colour.setTemperature, effect.setSpeed for
effects other than sound-to-light.

## 6. Groups, colours, palettes, scenes

* **Groups** (`LightingGroup`): stable id, name, colour, members (overlap allowed), **pad slot** 1–64 that stays with the
  group (pads reference slots, not list positions). Delete leaves fixtures and looks untouched; selection falls back to All.
  "All" is built in. Banks of 7 (`lighting.group.bank.*`).
* **Colours**: 32 built-ins + saved colours (`#rrggbb`). Colour-wheel-only fixtures are refused (L2 will map wheel slots).
* **Palettes**: 14 built-ins + saved; **assignment order** = target fixtures sorted by universe, then address; colour n mod
  count. Only colour channels change.
* **Scenes** (`LightingScene`): slot 1–128, name, category (Ambient … Custom), colour, **kind** full (fixtures not in it are
  released) or partial (only stored parameters change), looks, dark groups, optional existing-effect switches
  (sound / beat pulse / accent / movement — never strobe), fade 0–10 s. Capture = current performance state. Safety: an empty
  pad press never creates a scene; capture from a pad only into an **empty** slot (Mixer + pad); replace / delete only in the
  UI with confirmation. Restore previous = the live state before the last launch. Import/export `dbdj.lighting-scenes/1`:
  invalid scenes rejected, unknown fixture references dropped and reported, values clamped, imports never change output.
  Example scenes are not auto-created (no fixture can be assumed); "+ Capture" makes them from your own looks.
* **Fades**: interpolation of the performance look per 40 Hz tick (colour and level); fixtures that had no performance
  look switch at the start. Setting `fadeMs` applies to colours, palettes, levels; scenes carry their own.

## 7. Blackout, freeze, master

* **Blackout** = the existing engine blackout (compute returns zeros; layers untouched). Highest priority — above claims,
  freeze, identify and every queued action (they change state, never output). Survives profile changes, Launchpad
  disconnect/reconnect. Not persisted across restarts (runtime, as before). Never touches decks or the audio mixer.
  Launchpad: **press = on**, **Mixer + press = release** (all five profiles: side 8 + Lighting Performance pad 64).
  `lighting.blackout` (toggle) is kept for existing mappings.
* **Freeze**: the engine snapshots the merged look; master, inversion and blackout still apply on top.
* **Master / output limit**: `safety.maxOutput` caps the grand master for every source (scenes, sound-to-light, desk). The
  master fader's top pad = the limit. Master never rewrites stored levels.

## 8. Preview and output arming

* **Preview**: actions write a cloned `PerformState` that is never rendered to the engine; the 2D rig preview (Performance
  tab) shows live and preview swatches. Leaving preview discards it (and its "last applied" marks); **GO LIVE** (Mixer +
  PREVIEW / button) applies it explicitly. Effects can't be previewed (sound-to-light writes the live layer) — refused.
* **Arming**: `LightingService.armed` gates transmission in the existing 40 Hz loop (the look is still computed for the UI).
  Disarm with exit behaviour "blackout" sends one dark frame per output, then nothing; "hold" just stops. Arming only by an
  explicit action (Mixer + OUTPUT, UI button with confirmation, `lighting.output.arm`). Controller connection, opening or
  switching profiles, reconnects, importing scenes/profiles and loading the config never arm.
* **Migration** (`armAtStart`): configs saved before L1 have no field → **armed at start (their existing behaviour)**; new
  configs → disarmed. Users change it in Performance → Output & Safety. Documented here and in the user guide.

## 9. Timing

Colours, palettes and scenes can launch on the **shared `ActionScheduler`** (immediate, next beat, bar, 2/4/8 bars) against
the **master deck** (the `PerformanceClock` rule; no separate clock). They are `audioScheduled: false` (run on the JS timer at
the boundary) and never touch the audio scheduler's worklet path. No master/grid → refused (not run early) unless
"no grid → now". Second press cancels; key `light:<kind>:<id>`; conflict group `lighting:look` (newer replaces); validation
at execution (scene still exists, targets still patched); discontinuities and master changes re-anchor; owner
`launchpad:hardware` → cancelled on disconnect. Blackout / disarm protection is structural (they gate output, not state).
Accuracy: JS-timer jitter (typically 1–16 ms) **plus** network / USB transport and the fixture's own processing — not
measured on physical fixtures; never sample-accurate.

## 10. Identification (Diagnostics)

`identify(fixture)`: refused unless **armed**; refused during blackout; writes a separate `identify` layer (claims, priority
20) with a steady low level (20 % default, clamped 5–30 %) in a soft cyan on that fixture's light channels only — never
position, strobe or reset; ends after 15 s, on a second press or ID OFF. The app never claims it worked.

## 11. Launchpad profiles (final mapping)

Lighting Performance (single bank):

| Row | Pads 1–8 |
|---|---|
| 1 | Red, Orange, Yellow, Green, Cyan, Blue, Purple, White |
| 2 | Warm, Cool, Pastel, Neon, Sunset, Ocean, Fire, saved palette 1 |
| 3 | group pads 1–7 (bank-relative), All · Mixer + pad = add/remove |
| 4 | Static (sound off), Sound-to-light, Beat pulse, Downbeat accent, Movement, Brightness −, Brightness +, *(dark — L2 effects)* |
| 5 | Timing: Now, Beat, Bar, 2 bars, 4 bars, 8 bars · Speed −, Speed + |
| 6 | Level 0, 15, 30, 45, 60, 75, 90, 100 % |
| 7 | Scenes 1–8 (Mixer + empty pad = capture; Mixer + scene = preview) |
| 8 | Manual, Auto (release; Mixer: all), Restore, Preview (Mixer: go live), Output (press disarm; Mixer arm), Freeze, Fade (Mixer: timing cycle), Blackout (press on; Mixer release) |
| Side | Restore, Group bank ▶ (Mixer ◀), Select all, Clear, Master −, Master +, Release (Mixer: all), Blackout |

Deviations from the proposed layout: row 4 Chase / Fade / Rainbow / Sweep / Bounce / Sparkle don't exist → existing effects
or dark; row 5 note values (⅛ … 16 beats) → launch timing (the spec's §18 options) + speed; row 8 "Auto" = release to
automation, "Beat Sync" dropped (sound-to-light already beat-syncs from the grid).

Lighting Colours: rows 1–4 the 32 colours (red … deep blue, UV purple (RGB), off); rows 5–6 Fire, Ocean, Neon, Sunset, Ice,
Tropical, Underground, Festival, Warm Ambient, Cool Ambient, Monochrome, Warm, Cool, Pastel, saved palettes 1–2; row 7 groups
1–7 + All; row 8 Fade (Mixer: timing), Warm white, Cool white, Auto, Restore, Preview, Manual, Blackout; side 1–6 saved colours
1–6, side 7 group bank, side 8 blackout.

Lighting Dimmer: four banks — groups 1–7, groups 8–14, fixtures 1–7, fixtures 8–14 (patch order) — 7 faders + the master
column; 0/15/30/45/60/75/90/100 %; Mixer + pad = 1/64 step; side 1–7 group dark (fixture banks: select); side 8 blackout.
Mixed groups: amber cap at the highest member, amber span down to the lowest.

Lighting Scenes: two banks of 64 (1–64, 65–128); side: previous, next, restore, preview (Mixer go live), timing cycle, freeze,
release all, blackout.

Lighting Diagnostics: two banks of 64 fixtures (patch order); press = select (no output change), Mixer + press = identify;
side 1 ID off, 2 Output (press disarm / Mixer arm), 3 clear selection, 8 blackout.

Navigation unchanged (▲▼ banks, ◀▶ profiles, Session selector, User 1/2, Mixer). Category **Lighting**; selector page 2
ends with Hardware + Lighting Diagnostics, page 3 = Lighting Performance, Colours, Dimmer, Scenes. Optional studio following:
Lighting area → a chosen profile (off by default; respects the lock). No favourites/recents feature exists to extend.

## 12. LED feedback

| State | LED |
|---|---|
| Colour / palette | its colour (dim 40 %); bright = last applied (palette: pulsing) |
| Group | group colour dim; bright = selected; red = dark |
| Scene | colour dim; bright = active; amber flashing = queued; dim red = refers to missing fixtures; near-black = empty |
| Effect | effect colour; bright = on; dim grey in preview |
| Automation-owned selection | violet |
| Blackout | red, pulsing while active |
| Output | green = armed; dim neutral = disarmed; red flashing = output error |
| Preview | cyan, pulsing while on |
| Manual / freeze | orange / light blue when on |
| Unsupported / unavailable | dark |

Launchpad brightness (software RGB scaling) is a separate setting from the lighting master. LEDs come from state; frames
are diffed by the existing MK2 session (only changes sent). No lighting LED animates by itself (flash/pulse use the unit's
own modes), so lighting profiles add no steady MIDI traffic.

## 13. Safety

* Strobe never on a factory pad; global **Disable rapid flashing** blocks manual strobe and strobe-on-drops (also from
  scenes — scenes can't store strobe). Existing strobe cap 12 Hz unchanged. Default off (existing behaviour).
* No movement, reset, lamp or calibration commands from the Launchpad; lasers excluded; unknown channels never written.
* Values clamped; unsupported parameter writes impossible (channel-type driven); fixture/scene references validated.
* Output never armed as a side effect; output failures shown (diagnostics pad red, OUTPUT pad red flashing).
* Entertainment lighting only — **not** an emergency, exit or safety lighting system; blackout doesn't control emergency lighting.

## 14. Performance (simulated: fake bridge, 64 fixtures over 2 universes; serial perf group)

| Measurement | Result |
|---|---|
| Colour pad press, end to end | 88 µs |
| Level change, 64 fixtures (state + layer render) | 78 µs |
| Scene recall, 64 fixtures | 97 µs |
| Output tick (compute 2 universes, diff, send) incl. a level change | 80 µs (0.32 % of the 25 ms tick) |
| LED frame, lighting profiles | 112–249 µs |
| Audio worklet | unchanged (lighting never runs on the audio thread) |

Stem/keylock worklet figures were noisy on this machine during L1 (the user's DBDJ app was running): the 4-deck + key lock
benchmark measured 1674–1793 µs against its 1600 µs limit (also failing in the pre-L1 baseline run); 2-deck and no-key-lock
were faster than the quiet Phase 2B figures. Thresholds unchanged. Physical fixture response times not measured.

## 15. Tests

`tests/lightingPerformance.test.ts` (45) — registry, groups, colours/palettes/levels, master + limit, scenes, ownership,
effects, blackout, freeze, preview, arming + migration, identification, quantised launching, catalogue.
`tests/launchpad-lighting.test.ts` (21) — the five profiles through `input()`, LEDs, gestures, navigation, momentary release,
parity, persistence/validation, DDJ-SB isolation. `tests/perf/lighting.perf.test.ts` (5, serial). Rig:
`tests/helpers/lightingHarness.ts` (real LightingService + fake bridge). Existing `tests/lighting.test.ts` unchanged and passing.

## 16. Known limitations (L1 — see §L2.12 for what Phase L2 changed)

L1 as shipped: colour-wheel fixtures couldn't take colours; amber/UV/colour temperature weren't driven; no effect generators;
fades started from the performance layer only; preview couldn't include effects; fixture faders/diagnostics addressed fixtures
by patch order; catalogue group/scene actions covered group pads 1–16 and scene pads 1–64. Still true: group "level" is the
highest member level; one USB DMX interface (existing); physical output and timing unmeasured.

---

# Phase L2 — Advanced Lighting Performance

L2 extends the same controller, the same `DmxEngine` performance layer, the same 40 Hz tick and the same shared scheduler.
There is no second clock, no second output path and no new dependency. Blackout, the output limit, freeze and output arming
are unchanged and still applied downstream of everything below.

## L2.1 Repository findings (before L2)

* Fixture definitions typed channels (`ChannelType`) and, for QLC+ imports, kept capability ranges (`ChannelCapability`) but
  not slot colours, reversed ranges or pan/tilt-speed hints; zoom, focus, iris, frost, prism, gobo rotation, colour
  temperature and maintenance had no types (they fell into `macro`/`effect`/`unknown`).
* The generic moving head's RESET channel was `macro`; nothing drove it, but nothing marked it as service either.
* `LightingPerformance` held `{colour, dimmer}` per fixture; fades interpolated from the performance layer's previous look.
* L1 limitations listed in §16.
* 4-deck timing variability (L2 brief §4.4): see §L2.11.

## L2.2 Fixture capabilities (`fixtures.ts`, `qlcImport.ts`)

New channel types: `goboRotation`, `prism`, `prismRotation`, `zoom`, `focus`, `iris`, `frost`, `colorTemp`, `maintenance`.
Capabilities may carry a slot `colour` (QLC+ `Res1`/`Res` hex). Channels may be `reversed` (QLC+ BigSmall / FarNear /
MaxToMin / …FastSlow presets) or marked `panTiltSpeed` (SpeedPan…/SpeedTilt… presets). QLC+ import maps presets and groups
(Prism, Beam, Gobo rotation, Maintenance, colour CT mixers) to these types; fine bytes of beam / prism / gobo / colour stay
`macro` (never driven). Existing fixture addresses, patches and the DDJ-SB mapping are untouched; the generic moving head's
RESET channel is now `maintenance`.

**Nothing is invented:** a discrete parameter exists only if its definition documents named ranges; a colour-wheel slot has a
colour only from the definition (or, marked `colourFromName`, from a plain colour name such as "Red"); physical units are
never assumed (`units: null`).

## L2.3 Parameter registry (`performance/parameters.ts`)

`buildParams(channels)` → `FixtureParam[]` per fixture (in `FixtureInfo.params`), first channel of each kind:

| Kind | Parameters | Value |
|---|---|---|
| continuous | dimmer, red, green, blue, white, amber, uv, colorTemp, pan, tilt (16-bit with a following fine channel), movementSpeed (only if documented as pan/tilt speed), zoom, focus, iris, frost | 0..1 over the usable DMX span; reversed channels flipped so 0→1 is always small→big / closed→open |
| discrete | colorWheel, gobo, goboRotation, prism, prismRotation | documented options; `safe` = the open / no-effect option |

`EXCLUDED_RANGE` removes service, lamp, reset, calibration, test, auto/program, sound, random, strobe, shake, saltus, jump,
dimming, macro, music, demo, pulse and flash ranges. A continuous channel whose definition splits it into ranges uses its
largest usable range (`narrowed`). Maintenance, macro, laser, unknown and shutter/strobe channels never become parameters.

`LightingPerformance` reads / sets / steps / resets / releases parameters on the selection: `paramStatus` (supported,
unsupported, owned by sound-to-light, value / min / mixed, options), `setParam`, `nudgeParam`, `resetParam`, `setOption`
(quantised like colours), `stepOption`, `releaseParam`. UV is capped by `safety.uvMax`. A colour on a colour-wheel-only fixture
picks `nearestWheelSlot` and reports approximations.

## L2.4 Composition and priority

Each tick, per fixture: base look (scene / manual state, mid-fade interpolated) → **latched effects** (launch order) →
**momentary effects** (launch order) → movement slew → write + claim in `LAYER_PERFORM`. Downstream, the engine applies
claims over desk / sound / input, the grand master (capped by the output limit), inversion and blackout; `LightingService`
applies the rapid-flashing output guard. Effective priority:

1. Blackout (engine) · 2. Output limit / master (engine) · 3. Explicit manual · 4. Momentary effects · 5. Latched effects ·
6. Scene · 7. Desk / sound-to-light / input.

Rules that make it deterministic: a manual colour / level / position / colour-parameter change removes those fixtures from
effects driving the same class (colour, dimmer, position); a newer latched effect removes the same fixtures from older latched
effects driving an overlapping class; momentary effects never replace anything and, when released, simply stop being composed
— so nothing stale is ever restored. Brightness effects scale the fixture's level (`base × shape`), so they can never exceed
the level set manually or by a scene. Sound-to-light ownership (L1) applies to effects too (MANUAL to take over).

## L2.5 Effects layer (`performance/effects.ts` + controller)

* Pure, deterministic generators (`sampleEffect`), seeded noise for sparkle / random / bounded random.
* 34 types: colour (static, fade, cycle, rainbow, alternate, gradient, palette chase), brightness (pulse, sine, chase,
  centre-out, outside-in, bounce, scanner, sparkle, random), combined (colour wave, build-up, fade-out, drop accent,
  mirrored chase, alternating halves), movement (circle, ellipse, figure 8, H/V/diagonal sweep, rectangle, diamond, fan,
  mirror, follow, bounded random).
* `EffectInstance`: id, type, targets (ordered), settings (speed in beats or seconds, intensity, min/max, direction, phase,
  spread, fade-in/out, duration, palette, seed, movement centre/amplitude/smoothing), latched / momentary, owner, priority
  (launch order), preset id. Runtime only; scenes and presets store `StoredEffect`s.
* **Timing:** one phase per effect, advanced every tick by the master deck's beat delta (`ActionScheduler.masterTiming()`,
  the same timing quantised actions use). Seeks / jumps / loops are ignored (the effect keeps its phase); with no playing
  master deck the phase free-runs at the last known tempo (120 BPM if none). Beat-based effects start on the master grid's
  phase; latched launches use the shared scheduler (immediate, beat, bar, 2/4/8 bars).
* **Preview:** effects started in preview live in the preview copy and are evaluated with the same `resolve()` for the 2D
  preview; they never reach the engine. Leaving preview discards them; GO LIVE makes them live.
* **Flashing:** no generator strobes; default speeds are ≤ 1 brightness cycle per beat. With *Disable rapid flashing* on,
  each effect's phase rate is scaled so its brightness modulation is ≤ `SAFE_MODULATION_HZ` (2 Hz), and the final-output
  guard (§L2.8) is the backstop.

## L2.6 Moving heads (`performance/movement.ts` + controller)

* Positions are **envelope-relative** (u = pan, v = tilt, 0..1 inside the calibration), stored as `params.pan/tilt` in looks,
  scenes and position presets, converted per tick with `toAbsolute` (inversion first, then the fixture's own `reversed` /
  output modifiers downstream) and written 16-bit when a fine channel exists.
* **Calibration gate:** `MovementCalibration {enabled, panMin/Max, tiltMin/Max, invertPan/Tilt, centre, park, maxSpeed,
  orientation, restricted[]}` per fixture in `performance.movement`. `validateCalibration` must pass and `enabled` must be true
  before anything moves a head; defaults are disabled. Saving a calibration never moves a head.
* **No movement** while disarmed (refused), during preview (preview only), on startup, detection, reconnection, profile
  selection or import — movement happens only on an explicit action, an effect or a scene / preset recall.
* **Slew:** every tick the output position moves towards the target by at most `maxSpeed × dt` (envelope widths per second),
  optionally eased (`smoothing`), starting from the desk position the first time — no jumps. Restricted rectangles are never
  entered (targets refused; patterns and slews hold at the edge and report `constrained`).
* Patterns: centre / amplitude / phase / spread / direction / speed / smoothing, clamped to the envelope (`patternPoint`).

## L2.7 Fades from the resolved state

`commit()` captures, for every fixture involved, what it shows now: its performance look (mid-fade interpolated) or, if the
layer doesn't hold it, the desk / sound / input output (`DmxEngine.merged(u, [perform, identify])`, read back through the
parameter registry). Released fixtures fade towards that desk output before being handed back. Continuous values cross-fade;
discrete options snap at the start (never sweeping through other wheel slots); interrupting a fade starts the next one from the
interpolated state.

## L2.8 Safety additions

* `LightingService.guardFlashing`: with *Disable rapid flashing* on, light-output channels (the grand master's mask) can't
  change faster than full range in `FLASH_GUARD_S` (0.25 s) on the transmitted frames — whatever the source. Blackout bypasses
  it. Position / wheel channels aren't limited.
* `safety.uvMax` caps UV from the performance controls.
* Movement gate and envelope (§L2.6); maintenance / lamp / reset / calibration never written; lasers still excluded.
* Momentary effects carry an owner and are released on pad release, controller disconnect (`host.releaseOwner`) and profile
  change. Imports (scenes, effect presets, position presets) never start effects or move heads.
* Not a safety-rated system: these are performance-software safeguards only.

## L2.9 Stable fixture slots, presets, catalogue

* `performance.fixtureSlots` (fixture id → 1..128), assigned on first load in patch order (so existing layouts keep their
  numbering) and kept when fixtures are added, removed or reordered (`assignFixtureSlots`). Diagnostics pads, fixture faders
  and `lighting.fixtureN.*` actions use slots.
* Effect presets (64 pads, `dbdj.lighting-effect-presets/1`) and position presets (64 pads,
  `dbdj.lighting-position-presets/1`): create from the focused effect / current positions (into empty pads only from the
  Launchpad), rename / re-slot / delete in the UI, import into free pads (validated, references to unknown fixtures dropped).
* Scenes add `looks[*].params / options` and `fx` (latched effects with targets). Old scenes load unchanged; imports are
  sanitised (`sanitiseSceneLook`, effect types and settings validated, unknown fixtures dropped).
* Catalogue (MIDI Learn / DDJ-SB / keyboard): scenes 1–128, group pads 1–64 (select / toggle / dark / level), fixture pads
  1–128 (select / level), continuous parameters, every effect (toggle), effect stop / stop all / reverse, FX settings,
  effect presets 1–64, position presets 1–64, move centre / park / hold.

## L2.10 Launchpad profiles

| Profile | Layout |
|---|---|
| Lighting Performance **v2** | Row 4 = static, pulse, chase, colour fade, rainbow, sweep, bounce, sparkle (`lighting.fx`, press latch, Mixer + press hold). Sound-to-light toggles moved to Lighting Effects row 3. Migration keeps user-edited pads. |
| Lighting Colours **v2** | New bank "Wheel · special": colour-wheel slots 1–16, amber / UV / colour-temperature level rows, saved palettes 3–10, groups, controls. Appended to saved copies by `migrateProfile`. |
| Lighting Effects | Rows: colour fx · brightness fx · combined + sound / beat pulse · speed · intensity · spread · groups · stop / focus / direction / speed / timing / output. Side 8 blackout. |
| Lighting FX Mixer | Eight faders (speed, intensity, spread, phase, min, max, fade-in, fade-out); page 2: movement size / tilt size / centre / smoothing. Side: focus, reverse, stop, speed, preview, blackout. |
| Lighting Mixer | Parameter faders: page 1 dimmer, R, G, B, W, amber, UV, CT; page 2 zoom, focus, iris, frost, movement speed, pan, tilt, dimmer. |
| Fixture Parameters | Colour-wheel 1–16, gobo 1–16, gobo rotation, prism, prism rotation options (from each fixture's definition), defaults / release, timing, preview, auto. |
| Moving Head Position | 8 × 8 pan / tilt surface inside the envelope; Mixer + pad = fine. Side: centre, park, hold, select, clear, auto, output, blackout. |
| Moving Head Patterns | Patterns, centre / park / hold / stop, size, speed, spread, position presets 1–8, groups, controls. |

`migrateProfile` now also appends banks a new factory version adds (when the user hasn't added or removed banks) and builds
older versions of the two changed lighting profiles for comparison. Profile order: … Lighting Scenes, Lighting Effects,
Lighting FX Mixer, Lighting Mixer, Fixture Parameters, Moving Head Position, Moving Head Patterns (selector page 3 continues on
page 4).

## L2.11 4-deck timing variability (brief §4.4)

Investigated without changing audio code or thresholds. The user's own app was running (≈ 79 % of one core) and couldn't be
closed during the session, so a "quiet machine" run wasn't possible. Baseline full suite: 1317 passed, 3 skipped, 0 failed.
Three serial perf runs all passed (stems 2 decks + key lock 415–437 µs; 4 decks + key lock 900–968 µs; 4 decks without key
lock 158–174 µs; key lock 129–151 µs). The earlier 1674–1793 µs results (~1.8–2× slower) look like scheduling on a busy
machine (efficiency-core placement); they did not reproduce. **Still to do:** a run with the app closed, to confirm.

## L2.12 Performance (simulated; fake bridge; serial perf group)

| Measurement | Result |
|---|---|
| 40 Hz tick, 3 effects (rainbow + chase + circle), 16 fixtures | 84 µs (0.33 % of the tick) |
| … 64 fixtures | 136 µs (0.54 %) |
| … 128 fixtures over 4 universes | 294 µs (1.18 %) |
| LED frame + tick, L2 profiles (64 fixtures, effect running) | 200–720 µs (Moving Head Position highest: 64 position pads) |
| L1 measurements re-run | colour press 128 µs · level 105 µs · scene 145 µs · tick 88 µs · LED frames 139–356 µs |

Simulated main-thread costs, not fixture response times. The audio worklet is untouched.

## L2.13 Tests

`tests/lightingAdvanced.test.ts` (37): parameter registry (exclusions, 16-bit, reversed, wheel slots, UV limit, catalogue
parity), generators (determinism, bounds, slow defaults), effects layer (composition, master-deck timing, replacement and
manual priority, momentary release / disconnect / profile change, Launchpad latch / hold, quantised launch, ownership,
blackout, preview isolation, FX Mixer, rapid-flashing limiter and output guard), moving heads (calibration gate, disarmed
refusal, envelope + slew, restricted areas, patterns inside the envelope, position presets), fades from the desk state,
discrete snapping, scenes with advanced data + validated import, old scenes, effect presets, stable slots, profile
migration (v1 → v2), position surface and wheel-slot LEDs. `tests/perf/lighting.perf.test.ts` +4 (16 / 64 / 128 fixtures,
L2 profile LED frames). Existing L1 tests updated only for the new profile order and the v2 row 4.

## L2.14 Known limitations / blockers

* Physical behaviour unverified: no fixture has been driven (checklist §K). Movement speed is a software limit — a fixture's
  own mechanics may be slower, and DMX gives no position feedback.
* Parameters exist only where definitions document them: the built-in generic spot has no documented wheel / gobo ranges, so
  its wheel and gobo are unsupported until a manufacturer definition (e.g. a QLC+ .qxf) is imported. Physical units (degrees,
  Kelvin) are not in the definitions and are not shown.
* Colour-temperature is driven only as a documented CTO/CTB channel (0..1), not as Kelvin.
* Effects drive the first channel of each kind per fixture (multi-segment bars: all RGB segments follow the colour; per-pixel
  effects are L6).
* Rotation / prism-rotation are documented options (e.g. "CW slow"), not continuous speeds.
* The rapid-flashing guard is a rate limit, not a certified photosensitivity test.
* Group "level" is still the highest member level; one USB DMX interface (existing).

# Phase L3 — Intelligent Music-Reactive Lighting (implemented 2026-12-08)

L3 adds music analysis, reactive mappings and a rule-based Lighting Director **on top of** L1/L2. It adds no second
lighting engine, audio engine, stem separator or clock. Everything runs inside the existing 40 Hz lighting tick, and
everything reaches the fixtures through `LightingPerformance` and the existing safety path.

## L3.1 Starting point (discovery)

* **Spectrum.** Sound-to-light already had `AnalyserNode` taps on the master and on each deck (after EQ/FX), and
  `audioInputs.readBands` read them. There was no shared spectrum read and no studio-bus tap.
* **Stems.** `StemService` already provided separated stems (drums, bass, vocals, instruments), per-deck stem
  gains (mute / solo / volume), readiness states and 150 fps stem envelopes.
* **Timing.** `ActionScheduler.masterTiming` already provided master-deck `DeckTiming`: the beat grid, including
  hand corrections and the phrase anchor.
* **Structure.** The track analysis already produced sections (intro / verse / build / drop / breakdown / chorus /
  outro, each with a confidence) and an energy curve. There was no place to store user-confirmed sections.
* **L2 behaviour.** Effects kept running at the last tempo when playback stopped. There was no stopped / silence
  behaviour.

## L3.2 Modules (`src/lighting/intelligence/`)

| File | Role |
|---|---|
| `types.ts` | Signals, frames, mappings, styles, Director settings and constants (8 bands, 11 sources, 14 targets) |
| `spectrum.ts` | `BandAnalyser`: 8 configurable bands from a shared FFT read, with noise floor, range, auto-gain (adapt s), attack / release, smoothing and sensitivity |
| `MusicAnalysis.ts` | One `AnalysisFrame` per tick (source, bands, level, onsets, brightness, stems, timing, structure, energy, events, playback state). All external data arrives through `MusicPorts`. |
| `structure.ts` | `TimingTracker` (beat / bar / phrase; phrase source = user anchor or estimated grid) and `trackSections` (user › analysed, merged) |
| `energy.ts` | `EnergyTracker` (hysteresis, dwell, confirmation, trend) and `EventDetector` (builds / drops / breakdowns / recovery / phrase) |
| `mapping.ts` | `MappingEngine`: signal → response → target, fallbacks, conflict resolution, built-in presets |
| `director.ts` | `decide()`: deterministic rules → a `DirectorLook` with reasons |
| `styles.ts` | 14 built-in styles; sanitise / import / export |
| `config.ts` | Defaults, sanitising, per-track lighting metadata, `atStartup` |
| `IntelligentLighting.ts` | The controller. Implements `ReactiveLayer`; handles Director mode / suggestions / hold, mapping and style CRUD, presets, section looks, stopped behaviour, ownership, catalogue actions and the decision log. |

It is wired up in `createApp.ts`. The ports read existing services (engine channel routing, stem gains / readiness,
scheduler timing, track analysis, the preparation store), and `IntelligentLighting` registers itself with
`lx.setReactiveLayer()`. The app exposes the controller as `app.intelligentLighting`.

## L3.3 Shared music analysis

There is one `AnalysisFrame` per analysis tick, read by every mapping, the Director, the UI and the Launchpad LEDs.

* **Rate.** The analysis rate is configurable (10, 20 or 40 Hz) and is throttled inside the lighting tick, with no
  extra timer.
* **When it runs.** Analysis runs only while something needs it:
  * reactive mappings are on;
  * the Director isn't Manual;
  * a Music-reactive screen is open (`watch()`);
  * a Launchpad / catalogue action used it in the last 5 s (`touch()`).
* **Spectrum reads.** `audioInputs.readSpectrum` performs one FFT read per tap and reuses it for 4 ms. Sound-to-light
  and L3 share that read.
* **Provenance and confidence.** Every signal carries its provenance and a confidence:
  * timing: `user` or `estimated`;
  * sections: `user`, `analysed` or `inferred`;
  * stems: an availability state (`ready`, `partial`, `preparing`, `not-prepared`, `unsupported`, `failed`, `no-track`);
  * events: `at`, `anticipated` or `detected`.
* **Playback state.** `playing`, `stopped`, `loading`, `silent` or `no-audio`. Brief silence, a loading track,
  missing analysis or an audio device problem never count as "stopped".

### Audio sources

| Source | Tap | Notes |
|---|---|---|
| Master (default) | master analyser | What the audience hears |
| Deck A–D | each deck's tap (post EQ/FX) | "Audible" mode scales it by channel fader × crossfader × master. "Raw" mode uses the deck's own signal. |
| Tempo master deck | the scheduler's master deck | Follows the master-deck changes |
| Dominant | the loudest audible (on-air) deck | Switches only after another deck is 1.4× louder for 1 s |
| Combined | all audible decks | Global source only (not per mapping) |
| Sampler / Production | `studioBuses` sum | Shared: the Sampler and Production Studio use one output bus |
| Looper | looper tap | |
| External input (mic) | the existing microphone analyser | Claimed only while used, released after 2 s |

Headphone cue audio is never used. A deck that is muted, faded out or on the far side of the crossfader counts as
silent in "audible" mode (the −40 dB ON-AIR threshold).

### Spectrum (8 bands)

The default band edges are 20 / 60 / 250 / 500 / 2 k / 4 k / 6 k / 12 k / 20 k Hz: sub, bass, low mids, mids,
upper mids, presence, highs, air. The edges are configurable. Each band has a level, a peak and an onset flag. The
frame also carries overall level, onset rate and spectral brightness.

### Stems and audible-stem awareness

* **Source.** Stem levels are the existing separated-stem envelopes at each deck's playhead, multiplied by the
  deck's stem gain (mute / solo / volume) and its channel / crossfader / master gain.
* **Never inferred.** Stems are never estimated from frequency bands. A mapping whose stem isn't available uses its
  configured fallback:
  * neutral;
  * hold the last value;
  * the output minimum;
  * a frequency band, marked FALLBACK in the editor.
* **Preparing stems.** "Prepare stems" calls the existing `StemService.prepare`.

### Timing, phrases and structure

* **Timing.** Timing comes from the master deck's beat grid.
* **Phrases.** A hand-marked phrase anchor gives "marked" phrases. Otherwise the phrase grid is estimated from the
  first downbeat at the configured length (4 / 8 / 16 / 32 bars) and labelled "estimated phrase grid (4/4 assumed)".
  The app has no time-signature data.
* **Sections.** In order of trust: user-confirmed › analysed › unknown.
  * User sections are stored in `TrackPreparation.lighting.sections`, set with CONFIRM or "Confirm at playhead".
  * Analysed sections fill the gaps that user sections don't cover (at least 1 s).
  * Live inference never becomes a section. It is reported as an event.

### Energy and events

* **Energy.** A weighted mix of loudness, bass, onset density and brightness, each relative to the source's own
  recent range. There are five states (ambient / low / medium / high / peak). A state change requires:
  * hysteresis;
  * the minimum dwell;
  * the new state being wanted for at least max(1 s, dwell/2), so that a borderline passage doesn't flicker.
* **Events from known structure.** These are preferred. Entering a build / drop / breakdown section fires an event
  "at the boundary". A drop or breakdown up to 8 bars ahead is **anticipated** if its confidence meets the threshold.
  While the track has known sections, live inference of drops and breakdowns is off.
* **Live inference** (no known structure). Only sustained conditions count, never a single transient:
  * **Breakdown:** after 4+ bars of high energy, energy and bass stay low for 2+ bars.
  * **Build:** energy rising steadily.
  * **Drop:** bass returns hard after 2+ bars without it, with high energy. It is **detected after it happens** and
    is never predicted.
  * **Recovery:** back to medium or above after a breakdown.
  * Each inferred event carries a confidence. There is a minimum confidence (default 60 %) and a cooldown (default
    8 s; 16 s for drops).
* **Phrase boundaries.** These are events too, labelled marked or estimated.

These rules are heuristics. They have been tested on synthetic signals only, not validated on a corpus of real
tracks, and the UI and docs don't claim reliable detection.

## L3.4 Reactive mapping engine

```
signal ─► (unavailable → fallback) ─► sensitivity ─► threshold ─► input window ─► curve ─► invert
       ─► attack / release ─► smoothing ─► beat / bar hold ─► output range ─► depth × reactive master
```

* **Signals:** band, stem, level, energy, onsets, brightness, beat pulse, downbeat pulse. Each mapping can override
  the audio source.
* **Targets:** brightness, colour intensity, hue, palette position, white, amber, UV, zoom, focus, iris, frost,
  effect intensity, effect speed, movement size.
  * A target only drives fixtures that have that capability.
  * UV obeys the UV limit.
  * Movement size applies only to calibrated heads and their running patterns.
* **Evaluation.** Each mapping is evaluated once per tick, not once per fixture.
* **Conflicts.** When several mappings drive the same target on the same fixture, the highest priority wins (ties:
  the earlier mapping). Values never add up, so mappings can't stack into a brighter or faster result.
* **Brightness.** Brightness mappings scale the resolved level, so they never exceed it.
* **Rapid flashing.** With "Disable rapid flashing" on, brightness and colour mappings get a minimum attack of
  80 ms and a minimum release of 300 ms.
* **Ownership.** A mapping can be momentary, with an owner (a held Launchpad pad). It is removed on release,
  disconnect or a profile change.
* **Preview only.** A preview-only mapping renders in preview only and never reaches the output.
* **Persistence.** Mappings are saved with the lighting configuration.
* **Presets.** There are 10 built-in presets (sub-bass pulse, bass colour intensity, low-mid gradient, mids → effect
  intensity, high sparkle, air ambience, and a drums / bass / vocals / instruments stem set). User presets support
  save, delete, import and export.
* **Validation.** The sanitiser rejects unknown targets, sources, bands and stems; it never retargets them.

## L3.5 Composition, ownership and overrides

Highest priority first, per fixture and per tick:

blackout › output limit / grand master › manual overrides (per parameter class) › momentary effects ›
**reactive mappings** › latched effects (yours, then the Director's) › **Director look / scene** › desk / input /
sound-to-light

* **Overrides.** A manual change while automation is active records a **parameter-level override** (colour /
  dimmer / param / effect / position) on those fixtures.
  * Reactive mappings and the Director leave that class alone until you release it.
  * Releasing works per selection or for all (`lighting.override.release[.all]`).
  * A held override (`lighting.override.hold`) is released with its owner.
* **Sound-to-light.** Fixtures owned by sound-to-light are never modulated.
* **Ownership display.** `IntelligentLighting.ownership(id)` lists, in plain language, who acts on a fixture. The rig
  preview shows OVR / RX / DIR badges.

## L3.6 Lighting Director

The Director is **deterministic and rule-based. It is not a trained model**, and it uses no network. The same frame,
style and settings always give the same look, and every look carries its reasons, which appear in the UI and the
decision log.

Rules, highest first:

1. A known section with an assigned look (user-confirmed or analysed above the threshold).
2. A drop (known, or inferred within 8 bars) → the style's drop behaviour (accent / drop scene / ignore).
3. A breakdown → the style's breakdown behaviour (dim / ambient / hold).
4. A build (section, anticipated drop or rising energy) → the energy look, ramping up.
5. The energy level, after the style's energy response and the energy target bias → that level's look.

Modifiers:
* vocal-dominant (separated stems only) → the style's vocal palette, softer;
* the user's palette / effect family / movement choices;
* the track's own preferences (style, palette, energy adjust, movement, automation on/off).

The Director only **chooses** existing things: palettes, L2 effects, scenes, effect presets and a brightness. It
applies them with `LightingPerformance.automate()`:
* LIVE state only (preview stays isolated);
* only on fixtures it is allowed to change and that you haven't overridden;
* with its effects owned by "director".

Effects pass a per-drive permission filter: an effect is used only if every class it drives is permitted
(colour / dimmer / position).

| Mode | Behaviour |
|---|---|
| Manual (start-up default) | Does nothing |
| Suggest | Proposes a look. ACCEPT applies it, REJECT dismisses it, NEXT cycles alternatives. Nothing changes otherwise. |
| Assisted | Applies only the permitted classes. Default: colour + effects. |
| Automatic | Applies within its permissions. Default: colour, brightness, effects and scenes. Movement is off by default and needs calibrated heads with output armed. |

* **Timing.** Changes wait for the style's boundary (immediately / beat / bar / phrase) and its minimum look time.
  Urgent events bypass the boundary wait.
* **HOLD and RELEASE.** HOLD freezes the current look. RELEASE hands everything back.
* **Safety.** The Director never arms output, leaves preview, clears blackout or overrides a manual change.

### Styles

There are 14 built-in styles (read-only starting points, not rules about genres): Ambient, Warm Up, Club, Festival,
Underground, Drum and Bass, House, Techno, UK Garage, Hip Hop, Reggaeton, Rock, Chillout, Custom.

Each style defines:
* a look per energy state (palette, effects, speed, intensity, brightness);
* the brightness range and movement amount;
* the change timing and minimum look time;
* drop and breakdown behaviour;
* the vocal palette;
* complexity;
* the energy response.

Styles support duplicate, rename, edit, delete, import and export (`STYLES_SCHEMA`, validated on import).

## L3.7 Stopped playback and silence

The default is to **keep running at the last tempo** (the L2 behaviour). The other options are:
* hold the look (effects freeze);
* fade to an ambient scene;
* dim to a low level;
* free-run at the style tempo;
* fade the reactive mappings out;
* blackout — only if chosen. Blackout is never the default.

* **Trigger.** Paused or stopped decks trigger the behaviour after a grace time (default 2 s). Long silence counts
  only if "Long silence counts too" is on.
* **Blackout ownership.** The stopped behaviour releases only a blackout that it engaged itself.

## L3.8 Track lighting metadata

`TrackPreparation.lighting` stores:
* style;
* palette;
* energy adjust (±0.3);
* movement (normal / reduced / off);
* automation allowed;
* section looks;
* confirmed sections.

`PreparationStore.updateLightingData` writes it, and `config.sanitiseTrackLighting` validates it. Saves are debounced.

## L3.9 Safety

* **Unchanged guarantees.** Blackout, the output limit, the UV limit, preview isolation, output arming, movement
  calibration / envelopes / speed limits and fixture exclusions (lasers, missing definitions) stay downstream and
  authoritative. L3 never arms output.
* **Start-up.** `config.atStartup` sets Director = Manual and mappings off, whatever was saved.
* **No new strobe or laser control.**
* **Movement.** Reactive movement only scales the size of patterns already running on calibrated heads.
* **Flash guard.** The guard (`src/lighting/flashGuard.ts`) replaces the L2 per-channel rate limit on the transmit
  path, and still runs only when **Disable rapid flashing** is on.
  * It detects swings per channel (≥ 20 %) and on the universe mean (≥ 10 %), with peak hysteresis. This catches
    partial changes, alternating colours and many fixtures flashing together.
  * At most 5 reversals per second (≈ 2.5 flashes/s) are allowed. Beyond that, the channel or universe is slewed
    (full swing ≥ 0.25 s, calm-down 1 s).
  * Blackout bypasses it.
  * The end-to-end test measured an unguarded 7.5 flashes/s and a guarded rate below 3/s on the real rig.
  * **This is a rate limit, not a validated photosensitivity safeguard.** No compliance with any exposure or
    photosensitivity standard is claimed.
  * "Disable rapid flashing" remains **off by default**, as in L2. We recommend switching it on for any audience.

## L3.10 Launchpad profiles (factory v1, category Lighting)

* **Spectrum Reactive:**
  * rows: bands · groups · parameter · sensitivity · response · palettes · audio source · REACT / ADD / HOLD /
    MANUAL / PREVIEW / FREEZE / RESTORE / BLACKOUT;
  * side: select all, clear, mapping ◀ ▶, mapping on/off, OVERRIDE, OUTPUT, blackout.
* **Stem Reactive:**
  * rows: drums / bass / vocals / instruments → groups 1–7 + All (Mixer + press = only while held) · parameter ·
    sensitivity + response · source · REACT / PREP / mapping / override / preview / output;
  * the LEDs show stem readiness;
  * side: 4 stem presets, select all, clear, MANUAL, blackout.
* **Musical Structure:**
  * rows: sections · scenes 1–8 · effect presets 1–8 · palettes · timing / clear / apply / ◀ ▶ · intensity ·
    deck / CONFIRM / hold / release · Director mode / preview / freeze / override / output.
* **Intelligent Lighting:**
  * rows: styles 1–16 · energy target · palette · effect family / ACCEPT / REJECT / NEXT · movement · permissions /
    hold / release / react · mode / preview / freeze / manual / override.
* **Reactive Mixer:**
  * two pages of faders for the focused mapping (page 1: sensitivity, intensity, attack, release, smoothing,
    threshold, movement, reactive master; page 2: output min / max, input min / max, priority, …);
  * side: mapping ◀ ▶, on/off, reset, duplicate, save preset, REACT, blackout.
* **Reactive Performance:**
  * rows: source + stems · effects · colours · groups · sections + apply · energy target · scenes 1–8 · Director
    mode / hold / react / preview / output.

Common to all six:
* **Side button 8 is blackout** on every page (Mixer + press releases it).
* Selecting a profile or pressing any pad never arms output and never changes the Director mode or the mappings'
  on/off state. Tests cover every pad.
* Held (momentary) mappings are released on a profile change and on disconnect.
* The selector now has 32 factory profiles on four pages.

## L3.11 Catalogue actions (MIDI Learn, keyboard, DDJ-SB custom mappings)

The actions fall into these groups:
* **Lighting reactive:** toggle / enable / disable, add, mapping ◀ ▶ / on-off, prepare stems, `source.*` (11),
  `band.*` (8), `stem.*` (4), `set.*` (absolute faders for the focused mapping and the reactive master), `preset1–16`.
* **Lighting Director:** `mode.*`, `style1–16`, accept / reject / next / hold / release, `energy` (absolute).
* **Lighting structure:** `section.*`, `apply.*`, `confirm`.
* **Overrides:** `lighting.override.release`, `.release.all` and `.hold`.

DDJ-SB factory mappings are unchanged.

## L3.12 UI (Lighting → Performance)

There are three new sub-sections: **Music reactive**, **Reactive mappings** and **Director**.

* **Music reactive** shows:
  * source and audibility mode, with the source detail and any issue;
  * the analysis rate;
  * 8 band meters with peaks, plus level and energy, and the band response settings;
  * stem meters with availability and mute state, and Prepare stems;
  * timing / phrase (labelled estimated or marked), section with its source and confidence, energy with its trend
    and confidence;
  * phrase length, structure deck and section correction;
  * recent events, with their timing and source labels;
  * stopped behaviour;
  * this track's lighting preferences.
* **Reactive mappings** shows:
  * the mapping list with live output bars and HELD / PREVIEW / FALLBACK / priority badges;
  * the reactive master;
  * a five-stage visual pipeline editor (source → shape → response → output with an SVG curve preview and live
    input / output markers → target with reach, priority and fallback);
  * response presets and the preview-only test toggle;
  * presets with import / export.
* **Director** shows:
  * mode buttons, HOLD and RELEASE;
  * the style selector with duplicate / delete / import / export and a style editor;
  * energy target, palette, family, movement and follow-sections settings;
  * permissions for the current mode;
  * event detection settings;
  * NOW (the current look and its reasons), the Suggest controls and the decision log;
  * a section-looks table.
* **Rig preview** shows OVR / RX / DIR badges.
* **Launchpad → Lighting panel** shows Music reactive and Director rows.

## L3.13 Performance (simulated; serial perf group; quiet machine, user's app closed)

| Measurement | L2 baseline | L3 |
|---|---|---|
| 40 Hz tick, 16 fixtures (L2 effects → + analysis, 6 mappings, Director) | 54–59 µs | 155–161 µs (0.62–0.64 % of the tick) |
| … 64 fixtures | 157–184 µs | 268–275 µs (1.07–1.10 %) |
| … 128 fixtures | 329–351 µs | 535–572 µs (2.14–2.29 %) |
| Analysis frame alone | — | 8–10 µs |
| Flash guard, one 512-channel universe | — | 7.7–8.5 µs |
| LED frame + tick, the six L3 profiles (64 fixtures) | 199–775 µs (L2 profiles) | 168–264 µs |

* **Audio.** The audio worklets are untouched. See L3.14.
* **What these numbers are.** They are main-thread costs measured with a fake output bridge. They are not fixture
  response times. The end-to-end latency to light (analyser smoothing + up to one 25 ms tick + the DMX interface +
  the fixture) has not been measured.
* **Memory.** One analysis frame is retained, plus small per-mapping state. No buffers grow.

## L3.14 Four-deck timing variability (L2 §4.4 follow-up)

The run that L2 couldn't do: the user's app was **closed** and the machine was quiet (≈ 6 % total CPU). Three serial
perf runs all passed, with tight figures:

| Measurement | Quiet run | L2 busy run |
|---|---|---|
| Stems, 2 decks + key lock | 355–386 µs | 415–437 µs |
| Stems, 4 decks + key lock | 722–747 µs | 900–968 µs |
| Stems, 4 decks, no key lock | 125–131 µs | 158–174 µs |

The earlier 1674–1793 µs results **did not reproduce**. They are consistent with load from other processes (the
user's app was using ≈ 79 % of a core during L2). No thresholds or audio code were changed. Checklist item K18 can be
marked as investigated; a check on the user's own machine during a gig-like session is still worthwhile.

## L3.15 Tests

* `tests/lightingIntelligence.test.ts` (42): spectrum, sources, stems, timing / structure, energy / events,
  mapping engine, Director rules, styles / config, flash guard.
* `tests/lightingReactive.test.ts` (18): on the real lighting rig — ownership, overrides, preview isolation,
  blackout, stopped behaviour, track metadata, and an end-to-end flash-rate measurement.
* `tests/launchpad-reactive.test.ts` (13): the six profiles, side 8 blackout, no arming on any pad, and the
  behaviour of each profile.
* Perf: 6 new benchmarks.
* Existing tests changed only for the profile order lists.

| Run | Before L3 | After L3 |
|---|---|---|
| Full suite | 1358 passed, 3 skipped | 1437 passed, 3 skipped |
| Serial perf group | 31 passed | 37 passed |

## L3.16 Known limitations

* **No physical verification.** No fixture has been driven, and the Launchpad pads haven't been checked by a person
  (checklist §L).
* **Event detection is heuristic.** It was tuned and tested on synthetic signals only. Inferred drops are recognised
  after they happen. Analysed sections are only as good as the existing track analysis.
* **Assumptions.** 4/4 time is assumed. Phrases are estimated unless a phrase anchor is marked.
* **Shared bus.** The Sampler and Production Studio share one bus, so they can't be analysed separately.
* **Analyser resolution.** The analysis reads `AnalyserNode` data on the main thread, so it isn't sample-accurate.
  Fast transients are smoothed by the analyser and the tick rate.
* **Stems.** Stem-reactive lighting needs prepared stems. Without them a mapping uses its fallback, which is
  labelled.
* **Director scope.** The Director chooses among your existing scenes, palettes and effects; it doesn't design new
  ones. Movement needs calibrated heads with output armed.
* **Flash guard.** It is a rate limit (see L3.9) and is off by default.
