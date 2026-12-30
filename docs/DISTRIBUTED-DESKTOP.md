# Distributed Desktop DJ (Master / Desktop Remote)

One computer is the **Master**: it plays the audio, owns the library database, the lighting and laser output, and every safety rule. Other computers join as **Desktop Remotes** and use the normal desktop screens to control the master. Standalone mode and the phone remote work exactly as before.

## Setting up
1. On the master: Settings → Distributed → mode **Master**. Optionally name the session. The default port is 8766; allow it through the firewall when asked (Windows Defender Firewall prompt, or macOS "Allow incoming connections").
2. On the remote: mode **Desktop Remote**. The master appears under "Found on this network". If multicast is blocked (guest Wi-Fi, VPN, client isolation) enter its address manually.
3. Pair: the master shows a one-time PIN; enter it on the remote and approve the role on the master. The remote then pins the master's certificate; a changed certificate is refused until you re-pair.
4. Choose a **role** per computer: Operator (everything below), Library (playlists, library, collections, import), Lighting (lighting view, Virtual Stage, show documents), Observer (look only, audio monitoring and lighting view).

## What a remote can do
Decks, mixer, FX and the master/cue sections; library browse, playlists, collections and import; Auto DJ; the Virtual Stage and lighting status (rendered locally); show-design documents (Show Studio, lighting libraries, laser effects/shows/previews); optional audio monitoring and MIDI controller relay (both **off by default**, switched on in the master's settings); who else is connected and what they did.

## What a remote can never do
Arm lighting or laser output, change blackout, send DMX, edit the patch, universes or safety settings, override any interlock, or change the laser profiles/verification. Those stay on the master, behind the existing arming and approval steps. Relayed controllers are additionally blocked from every output control.

## When things go wrong
- **Remote disconnects:** the master keeps playing. Held controls (cue, scratch) are released. The remote shows "controls off", reconnects by itself and resynchronises before controls come back. Commands are never queued while offline or silently retried.
- **Two computers move the same control:** last write wins; every screen converges on the master's value. The "N connected" badge lists who did what.
- **Someone saves a show or playlist that changed meanwhile:** the save is refused and nothing is overwritten; Virtual Stage venues keep your version as "(my changes)".
- **Master restarts or its address changes:** the remote retries with back-off and re-discovers it.

## Privacy and security
All traffic is TLS with the master's certificate pinned by the remote, after PIN pairing. Tokens are stored with the operating system's secure store (DPAPI on Windows, Keychain on macOS). Presence shows names and roles only. The SQLite database is never shared over the network.

## Version compatibility
Both computers should run the same version. A remote older than 0.1.72 cannot receive controller LED feedback or lighting; the distributed protocol itself (version 2) is separate from the phone remote (version 1), which is unchanged.

## Documents
Architecture and per-package notes: `docs/architecture/DESKTOP_REMOTE_*`. Physical checklist: `docs/DISTRIBUTED-TEST-PLAN.md`.
