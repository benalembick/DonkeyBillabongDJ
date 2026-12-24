# Distributed Desktop — physical test plan

**Nothing in this file has been run.** Automated, in-process and one-PC tests exist (see `tests/distributed-*.test.ts` and the WP notes); the items below need real hardware. Record the result, date, versions (both ends, ≥ 0.1.72) and OS for each.

Run every section twice: **A** macOS master + Windows remote, **B** Windows master + macOS remote.

## 1. Network and pairing
- [ ] Discovery on the same Wi-Fi; manual address when multicast is blocked.
- [ ] Firewall prompt on the master (Windows Defender / macOS) and connection after allowing.
- [ ] PIN pairing, wrong PIN refused, role approval; changed certificate refused.
- [ ] Master IP change (DHCP renew) → remote re-finds it.
## 2. Control and resilience
- [ ] Play, cue, EQ, crossfader from the remote while the master plays; measure feel.
- [ ] Pull the remote's Wi-Fi: master keeps playing, held cue/scratch released, controls off, auto-reconnect, resync.
- [ ] Sleep/wake the remote; sleep/wake the master (document what is expected).
- [ ] Two remotes at once: presence badge, attribution, last-write-wins on one fader.
- [ ] 30-minute soak.
## 3. Library and documents
- [ ] Playlist edit on both, conflict message; import a file from the remote (including a path with accents).
- [ ] Show/library document save from the remote; stale-save refusal when the master changed it.
## 4. Audio monitoring (master setting on)
- [ ] Master and cue monitor quality, latency, dropouts; remote disconnect leaves master audio untouched.
## 5. Controllers (master setting on)
- [ ] DDJ-SB on the remote: decks, jog, LEDs back; Launchpad MK2 modes; unplug/replug; blocked output controls (arm pads do nothing).
## 6. Lighting and lasers — **disarmed unless the owner decides otherwise**
- [ ] Status mirror shows disarmed/blackout correctly; Virtual Stage renders from live values.
- [ ] Remote cannot arm, blackout, send DMX, or edit the patch (no such control; try via the console).
- [ ] With the master armed by its owner: remote edit of a show document does not start output.
