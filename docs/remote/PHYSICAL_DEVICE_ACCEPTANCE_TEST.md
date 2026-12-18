# Remote Access — physical device acceptance test

> Generated from `src/remote/checklist.ts` (`node scripts/generate-remote-checklist.mjs`). The same list is on the phone under **More → Acceptance checklist**, where each item is recorded as Pass, Fail, Not tested or N/A on the device and included when you copy the diagnostics.

**Automated browser tests are not physical-device tests.** Nothing in this table counts as accepted until a person has run it on a real phone. Leave an item as *Not tested* (or *N/A*) rather than guessing.

## Before you start

1. Run the **built** app (`npm start` after `npm run build`), not an older installed copy. Quit the app completely first.
2. Settings → Remote Access → turn it on, then **Pair a new device…**. Use the QR code from the *current* pairing only.
3. Settings → Remote Access → Remote Audio Output: enable streaming, then in Trusted devices set this phone's *Audio* to “all sources”.
4. Windows: if the phone cannot connect, allow the app on **Private** networks in Windows Defender Firewall (audio also needs inbound UDP).
5. Put the phone and the computer on the same Wi-Fi. Test with a synthetic or copied library, not your only copy.

Record for each run: phone model, iOS/Android version, browser (Safari / Chrome / Home Screen app), Wi-Fi band, and the date.

| Device | OS and browser | Date | Tester |
|---|---|---|---|
| | | | |

## Pairing

| ID | Check | Result (Pass / Fail / Not tested / N/A) | Notes |
|---|---|---|---|
| PAIR-1 | Scan the QR code with the camera, enter the PIN, and reach the Decks screen. | Not tested | |
| PAIR-2 | Press “Pair a new device…” twice on the host, scan the OLD QR: the page says it is from an older code (not “Wrong PIN”). | Not tested | |
| PAIR-3 | Close and reopen the page: it reconnects without asking for a PIN again. | Not tested | |

## Deck control

| ID | Check | Result (Pass / Fail / Not tested / N/A) | Notes |
|---|---|---|---|
| DECK-1 | Load a track onto Deck A from the Library; artwork, BPM and key appear. | Not tested | |
| DECK-2 | Play and pause from the phone; the host deck follows. | Not tested | |
| DECK-3 | Hold CUE: it plays while held and stops on release. Lock the phone while holding: the host releases it. | Not tested | |
| DECK-4 | Tap hot cues 1–8; each jumps to the right place. | Not tested | |
| DECK-5 | Drag the tempo slider and use SYNC; the host tempo follows and the page does not scroll while dragging. | Not tested | |

## Mixer

| ID | Check | Result (Pass / Fail / Not tested / N/A) | Notes |
|---|---|---|---|
| MIX-1 | Move a channel fader, EQ and filter smoothly with one finger; the page does not scroll. | Not tested | |
| MIX-2 | Move the crossfader while also moving a channel fader with another finger (two-finger use). | Not tested | |
| MIX-3 | Move a control on the host or a DDJ-SB: the phone follows within a second. | Not tested | |

## Library and Auto DJ

| ID | Check | Result (Pass / Fail / Not tested / N/A) | Notes |
|---|---|---|---|
| LIB-1 | Search for a track by typing; the keyboard does not hide the results or the navigation bar. | Not tested | |
| AUTO-1 | Start Auto DJ from the phone; the current track and queue are shown. | Not tested | |
| AUTO-2 | Add a track to the queue from the Library; it appears in “Up next”. | Not tested | |

## Remote audio

| ID | Check | Result (Pass / Fail / Not tested / N/A) | Notes |
|---|---|---|---|
| AUD-1 | Audio tab → Start listening (one tap): the status reaches Live and you hear the master mix. | Not tested | |
| AUD-2 | Switch the source to the Headphone / CUE mix, PFL a deck on the host: you hear it while the room does not. | Not tested | |
| AUD-3 | Move the local volume slider and press Mute: only this phone changes (the host master does not). | Not tested | |
| AUD-4 | Host output mode Remote only: the host speakers mute while you listen, and come back when you stop. | Not tested | |
| AUD-5 | Bluetooth headphones: audio plays through them (note the extra delay). | Not tested | |
| AUD-6 | AirPlay (iPhone/iPad only): the AirPlay button opens the picker and audio moves to the speaker. | Not tested | |
| AUD-7 | Switch quality (Low latency / Balanced / High): listening resumes within a few seconds. | Not tested | |

## Layout

| ID | Check | Result (Pass / Fail / Not tested / N/A) | Notes |
|---|---|---|---|
| LAY-1 | Portrait: the bottom navigation stays at the bottom at the same size on every screen. | Not tested | |
| LAY-2 | Landscape: layout is usable and the navigation stays at the bottom; rotate back without a reload. | Not tested | |
| LAY-3 | In Safari, scrolling hides the address bar (or Add to Home Screen opens full screen with no address bar). | Not tested | |
| LAY-4 | Nothing is hidden behind the notch, Dynamic Island or home indicator. | Not tested | |

## Interruptions and reconnection

| ID | Check | Result (Pass / Fail / Not tested / N/A) | Notes |
|---|---|---|---|
| INT-1 | Lock the screen for 30 seconds, unlock: controls come back and the music on the host never stopped. | Not tested | |
| INT-2 | Switch to another app for 30 seconds and return: if sound stopped, “Resume audio” restores it. | Not tested | |
| INT-3 | Turn Wi-Fi off for 15 seconds, then on: the page reconnects; controls are disabled while disconnected. | Not tested | |
| INT-4 | Refresh the page while listening: you can start listening again with one tap. | Not tested | |
| INT-5 | Keep screen awake: with it on, the screen stays lit while the page is open. | Not tested | |

## Safety and permissions

| ID | Check | Result (Pass / Fail / Not tested / N/A) | Notes |
|---|---|---|---|
| SAFE-1 | Host: Lock remote control. The phone shows “locked”, controls refuse, listening continues. | Not tested | |
| SAFE-2 | Host: set this device's audio to “off”: listening stops at once. | Not tested | |
| SAFE-3 | Host: Revoke this device: the phone is disconnected and must pair again. | Not tested | |

## Diagnostics

| ID | Check | Result (Pass / Fail / Not tested / N/A) | Notes |
|---|---|---|---|
| DIAG-1 | More → Diagnostics shows control and audio measurements and “Copy diagnostics” works. | Not tested | |
| DIAG-2 | Host: Diagnostics export contains no PINs, tokens or file paths. | Not tested | |

## After the run

- On the phone: **More → Diagnostics → Copy / share diagnostics** and paste the result into your notes (it holds measurements and your checklist results, no PINs, tokens or file paths).
- On the computer: **Settings → Remote Access → Connection, audio and security diagnostics → Save diagnostic report…**.
- Any **Fail** is a defect to report, with the ID, what you did and what happened.
