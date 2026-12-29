# Unified Show Control: platform review and macOS acceptance checklist

**Status: static review only. macOS has NOT been tested.** Everything below marked "reviewed" means the code was read, not run on a Mac.

## Static review (Windows development machine)
| Area | Finding |
|---|---|
| File paths in packages | The renderer never supplies a path; main process chooses via dialogs. Media inside the zip is `media/<id>.<ext>` (no host paths). Exported names are stripped of `<>:"/\|?*` and control characters. |
| Error messages | Path masking now covers Windows drive paths and common POSIX roots (`/Users`, `/home`, `/Volumes`, `/private`, `/var`, `/tmp`) so a macOS home folder is not echoed. |
| Audience output | Uses `setSimpleFullScreen` on macOS (avoids Spaces animation); `setFullScreen` elsewhere. Not run on macOS. |
| Launchpad / MIDI | Uses the browser Web MIDI path (CoreMIDI on macOS). Port names differ by OS; matching is by name substring. Needs a physical check. |
| DMX / UDP (Art-Net, sACN) | Node `dgram`; identical API. macOS may prompt for Local Network permission on first send. Needs a physical check. |
| Window lifecycle | App stays alive when all windows close on macOS (standard), quits on Windows. The persistent Program is released when the last window closes. |
| Stems / GPU | STEMS need Apple Silicon; GPU option disabled on macOS (CPU). Unrelated to Unified but affects four-deck stem tests. |
| Line endings / case | Show data is JSON; no case-sensitive path assumptions found in Unified code. macOS default filesystem is case-insensitive. |
| Signing / notarisation | Not touched. |

## macOS acceptance checklist (all NOT RUN)
Record results in the in-app register (Unified > Hardware acceptance register) as physical passes with your name.
- [ ] App launches; Unified tab opens; start-up is DISARMED with sync/rules/automation OFF.
- [ ] Persistent Program: start colour sync, leave VDJ, return; picture continues; lights follow.
- [ ] Virtual Stage shows the real Program (video + visualiser) on one and on three screens.
- [ ] Export a `.dbdjshowpack` on Windows, import on macOS: media, scenes, rules (disabled) and import summary correct.
- [ ] Audience output opens only on a second display, full screen without Spaces glitches; blackout holds.
- [ ] Launchpad MK2 detected; diagnostics pads run no actions; Unified profile works.
- [ ] Art-Net/sACN to a real node: Local Network permission prompt handled; output only after you arm it.
- [ ] Closing the last window releases the Program; reopening never arms or releases blackout.
- [ ] 15-minute combined soak: no growth in memory, no audio underruns.
