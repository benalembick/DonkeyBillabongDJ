# Performance Keys — WP1 implementation (MIDI foundation and keyboard profiles)

Status at PK1: implemented and unit/integration tested with **simulated** MIDI. Not physically hardware tested. No sound yet (instrument engine is WP2). Uncommitted.

## What exists
| Piece | File |
|---|---|
| Raw MIDI → normalised messages (note, CC, 14-bit bend, channel/poly pressure, program) | `src/performance-keys/midi.ts` |
| Profile schema `dbdj.pk-profile` v1, validation, factory profiles (UMX25, Generic) | `profile.ts` |
| Note ownership (device/channel/key → sounding pitch; sustain; retrigger; per-device and global release) | `ownership.ts` |
| Mapping validation (duplicate selectors, shared targets, unknown targets/actions, unlearned controls) | `conflicts.ts` |
| Engine: devices, routing, MIDI Learn, soft takeover, diagnostics, Panic, persistence, import/export | `PerformanceKeys.ts` |
| `DeviceDriver` that claims keyboard ports in the shared `ControllerManager` | `driver.ts` |
| Workspace UI: Live (devices, on-screen keyboard, parameters, pickup guidance), MIDI Mapping (Learn), Diagnostics, Profiles | `src/ui/PerformanceKeysWorkspace.tsx` |

## Design decisions
- **One MIDI owner.** No second `MIDIAccess`. Keyboards are a `DeviceDriver` (like the Launchpad). Driver order is `[Launchpad, PerformanceKeys]`; Performance Keys also refuses any port matching DDJ-SB or Launchpad, so existing controllers cannot be taken over.
- **Who is claimed.** Ports matching a profile's `deviceMatch` regex (UMX25 pattern: `UMX\s?25|U-?CONTROL`) or a port the user explicitly clicks "Use as Performance Keys keyboard" for. Unknown ports stay monitor-only (and keep playing the Studio Sampler via the existing fallback). A claimed port no longer reaches that fallback.
- **Why explicit claiming.** The UMX25's real Windows/macOS port name is unknown (class-compliant devices often appear as "USB MIDI Interface" or similar). Pattern matching is a convenience, not a requirement.
- **Isolation.** Handler, profile, note ownership, pickup keys and held actions are all per device id (`portName`, or `portName@origin` for a Desktop Remote relay). The same note from two devices is two voices. Tested with a simulated DDJ-SB + UMX25 + generic keyboard.
- **Editing.** Factory profiles are read-only. Learn / edit on one creates "<name> (custom)" and switches that device to it.
- **Soft takeover.** Reuses `SoftTakeover`. Primed on first connect; a profile switch or reconnect makes every `pk.*` parameter wait for pickup; software changes (UI) can't be jumped by a knob. Wheels (`pk.bend`, `pk.mod`) bypass pickup (spring/expressive).
- **Panic** releases every Performance Keys note (all devices), momentary app actions it was holding (dispatched as value 0), toggles and a pending Learn. It never touches decks, the DDJ-SB or the Launchpad. Disconnect releases only that device's notes. Profile change releases that device's notes. `CC 120/123` (All Notes Off) from a device releases that device's notes.
- **Events, not audio.** Output is `note`, `param`, `action` events on `PerformanceKeys` (`pk.on(...)`) — the WP2 instrument engine subscribes. App actions use `cmd:<action id>` targets through the existing `CommandBus`.
- **Persistence.** `localStorage` key `dbdj.performancekeys.v1` (user profiles, assignments, claimed ports). Unreadable data is copied to `dbdj.performancekeys.v1.corrupt` and factory profiles are used; invalid profiles are dropped one by one; newer schemas are refused.
- **Shared-file edits (4):** `ControllerManager.reapplyPorts()` (public wrapper over the existing re-attach), `createApp.ts` (construct, register driver, App field, shutdown), `App.tsx` + `NavIcons.tsx` (nav entry "Performance Keys").

## Factory UMX25 profile — updated after the hardware capture (see PERFORMANCE_KEYS_UMX25_HARDWARE_RECORD.md)
The profile now carries the CC numbers observed on a real unit; controls seen on hardware are `observed: true`. Buttons use a new `latch` behaviour (every message is one press). B7/B8 and the octave buttons are unassigned. The text below is the pre-capture wording, kept for history.

### Pre-capture wording
Only the wheel/slider/pedal defaults come from manufacturer documentation (mod wheel CC 1, volume fader CC 7; CC 64 sustain is a standard assumption). Pitch bend: standard. **The 8 knobs and 8 buttons start unlearned** (their intended assignments are set but have no MIDI message until Learn). Every control has `observed: false`. Octave buttons: unknown whether they emit MIDI.

## Not in WP1 (by design)
Instruments/sound/cue/mixer (WP2) · musical context, Smart Play, chords (WP3) · beat sync (WP4) · zones/banks/macros (WP6) · recording (WP7) · remote UI exposure. Aftertouch/pressure is parsed and can be learned but is not yet routed to parameters. Two identical keyboards on one computer share a port name and would share one device id (known limitation).

## Tests
`tests/performance-keys.test.ts` (parsing, ownership, profiles, routing, Learn, takeover, persistence, claims, processing time) and `tests/performance-keys-controllers.test.ts` (real `ControllerManager`, simulated Web MIDI: claim, no cross-triggering with DDJ-SB, hot-unplug/replug).
Software processing time (2000-message burst, simulated): p95 well under the 2 ms target — **software time only; not MIDI-to-audio latency**.

## Hardware capture checklist (needs the keyboard — run before relying on the UMX25 profile)
1. Plug in; open Performance Keys → Live. Record the port name shown (and whether it is auto-claimed; if not, click "Use as Performance Keys keyboard").
2. Diagnostics tab: press lowest and highest key; record note numbers, channel, velocity range (soft/hard).
3. Move pitch bend wheel both ways; mod wheel; slider; record message type/number/range. Is bend 14-bit?
4. Press each octave button: does anything appear? (If nothing: internal only.)
5. Press Assign / User Memory combinations per the manual and note any messages.
6. Any knobs/buttons present? For each, Mapping tab → Learn, move/press, confirm the number and whether buttons send note or CC and whether they toggle or momentary.
7. Unplug during a held note: it must stop. Replug: knobs wait for pickup.
8. Restart the app: profile and learned controls persist.
9. Simultaneous DDJ-SB + Launchpad + UMX25: no cross-triggering; Panic leaves decks playing.
