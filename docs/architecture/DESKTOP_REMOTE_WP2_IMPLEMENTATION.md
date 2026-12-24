# Distributed Desktop DJ — WP2 implementation (checkpoint DR2)

Status: built 2026-12-24, **uncommitted** (on top of the uncommitted WP1). Scope: operating modes, discovery, pairing/authentication, encrypted transport with host identity pinning, trusted hosts, connection establishment and diagnostics, the Master's connected-device panel. Operating the full DJ screens remotely is **WP3**; in this build a Desktop Remote establishes, verifies and monitors the connection only.

## What exists

| Piece | File(s) | Notes |
|---|---|---|
| Operating mode + remembered preference | `src/distributed/mode.ts`, `electron/distributed/store.ts`, `Manager.ts` | `standalone` / `master` / `remote`, stored in `userData/distributed/settings.json`. A switch is vetoed in the renderer while a deck plays or remotes are connected unless the operator confirms; main only starts/stops listeners, so **playback is never touched**. Optional startup chooser (`StartupModeChooser.tsx`), off by default. |
| TLS identity | `electron/distributed/cert.ts` | ECDSA P-256 self-signed X.509 built on `node:crypto` (no certificate dependency), 10-year validity, created once and kept; the key is encrypted with Electron `safeStorage` when available (otherwise a 0600 file, reported in the UI). |
| Encrypted, pinned transport | `DesktopHost.ts`, `DesktopClient.ts` | HTTPS/WSS, TLS 1.3 only. A remote stores the host certificate and refuses any other **during the handshake**, before the session token is sent (verified with an impostor host). Identity is the key, not the IP, so address changes do not break trust. |
| Pairing | `devices.ts`, `DesktopHost.ts`, `DesktopClient.ts` | Master shows a single-use 6-digit PIN (2 min, 5 attempts). The remote sends an HMAC proof binding the PIN to the certificate fingerprint it saw. The master's operator must then **approve** the request, seeing a fingerprint code that the remote also displays. |
| Sessions | `devices.ts` | Random 256-bit tokens, only SHA-256 stored; role-bound (`operator`/`library`/`lighting`/`observer`), expiring (default 30 days), revocable; revocation or role change cuts live connections within the sweep interval (10 s, immediate when done from the panel). |
| Hardening | `DesktopHost.ts` | Any `Origin` header refused (no browsers), per-IP rate limits on info/pair/poll/upgrade, 2 KiB bodies, 64 KiB frames, binary frames refused, one live connection per device, max 8 clients, 15 s heartbeat, slow-client cut-off, binds only the chosen private interface. |
| Discovery | `src/distributed/discovery.ts`, `discoveryService.ts` | mDNS/DNS-SD `_dbdj-desk._tcp` via `bonjour-service` (new dependency, pure JS). Advertises session, device, OS, app version, protocol range, fingerprint prefix. Lists compatibility (compatible / master newer / master older / unknown). Only private IPv4 addresses are accepted. Manual `ip[:port]` entry is always available. |
| Reconnection | `ClientSession.ts` | Backoff retry with the stored credential, address re-resolution through discovery (IP change), stops on *revoked* or *incompatible*. Never replays a command; controls stay disabled until fresh snapshots arrive (WP1 adapter). |
| Master relay | `rendererHost.ts`, `Manager.ts` | Authenticated sockets live in main; frames are relayed to the renderer where the `HostRouter` and the executor run (the renderer is the authority). A connection that arrives before the renderer is ready is dropped. |
| UI | `src/ui/distributed/DistributedSettings.tsx` | Settings → mode selector; Master: session name, port, network, PIN, pending approvals, connected/trusted devices (role, disconnect, revoke), counters; Remote: discovered masters with compatibility, manual address check with fingerprint, PIN pairing, trusted masters, live connection diagnostics (state, RTT, clock offset, negotiated role/protocol). |
| Electron glue | `electron/distributed/ipc.ts`, `preload.ts`, `src/distributed/bridge.ts` | One fixed channel per method; every handler re-validates arguments and only the app window may call. |

## Threat model (what is and is not claimed)
* A passive observer, a random LAN device or a stolen PIN **after use** cannot pair.
* A 6-digit PIN does **not** stop an *active* man-in-the-middle on the first pairing (the PIN proof could be brute-forced offline). The human fingerprint comparison on both screens closes that case; the approval dialog says so. After pairing, the certificate is pinned.
* The master's certificate private key lives in the OS keystore where available. If the Master's identity file is deleted, every remote must pair again (by design).
* Mobile Remote Access (HTTP, protocol 1) is untouched and independent. It remains unencrypted as documented; this WP does not change that.

## Evidence, by kind
| Kind | What was run | Result |
|---|---|---|
| Automated, in-process | `tests/distributed-network.test.ts` (20), `-manager` (9), `-store` (6), `-discovery` (4 + 1 opt-in), plus WP1's 36 | pass. Real TLS sockets on 127.0.0.1: cert validity, pairing (PIN, wrong PIN, lock-out, single-use, decline, expiry, role), pinning vs impostor, revocation, expiry, roles over the wire, protocol incompatibility, oversize frames, replaced connections, reconnect after restart, no replay |
| Real multicast, same PC | `DBDJ_MDNS_TEST=1` | one `bonjour-service` instance found another in-process |
| Real Electron, two instances on **one Windows PC** (throwaway profiles, dev server on its own port, CDP-driven) | master mode → discovery by mDNS → PIN → approve → connect (negotiated protocol 2, role, 3 operations, 2 topics served by the renderer relay) → master leaves/rejoins master mode (remote recovered in ~0.5 s, no PIN) → revoke (remote stopped retrying, told to pair again). Windows DPAPI `safeStorage` available, key protected. Settings UI screenshots checked | pass |
| **Physical, two computers / real LAN / macOS** | **none** | **not run. Nothing here is claimed for macOS, Ethernet vs Wi-Fi, firewalls, or two machines.** |

Full suite: 203 files, 2782 passed, 4 skipped (3 existing + the opt-in mDNS test), 0 failed; `tsc` clean.

## Known limits and open items
1. **Desktop Remote mode does not yet change the app**: the remote computer still runs its own engine; the client-mode factory (no engine, no database, per `MODE_POLICY.remote`) and the remote renderer's use of the adapter are WP3.
2. The startup chooser compiles and is wired but was **not** exercised visually.
3. Renderer→main relay frames cannot report backpressure; main cuts a client at 4 MiB queued, and the host-level snapshot-on-drain path is covered by loopback tests, not by a slow real socket.
4. `safeStorage` behaviour on macOS (including unsigned builds) is **unverified**. If it is unavailable, tokens are not persisted and the UI says "Not remembered".
5. IPv6 is not advertised or accepted for discovery. mDNS needs multicast: guest Wi-Fi, client isolation, VPN adapters and firewalls can hide a master; manual entry covers this.
6. Certificate rotation/renewal UI does not exist (10-year validity). Per-device custom capability narrowing is not built (role only).
7. Rate limits key on IP; several remotes behind one NAT share a bucket.
8. Adds the `bonjour-service` dependency (with `multicast-dns`, `dns-packet`); `npm install` reported audit findings which I did not triage.

## Network and firewall notes (to be verified on the two real computers)
* Default port **8766/TCP** (Settings → Port). Mobile Remote Access uses 8765, unaffected.
* Windows: allow the app on **Private** networks when prompted, or add an inbound TCP rule for the chosen port; discovery additionally uses UDP 5353 multicast.
* macOS: accept the incoming-connections prompt on first listen; macOS 15+ may ask for **Local Network** permission, needed for discovery. Both unverified here.
* Both computers must be on the same subnet for discovery; otherwise use the manual address.

## Recommended physical checks for DR2 (not yet run)
P1 macOS standalone baseline; P2 Mac master ↔ Windows remote: discovery, compatibility display, PIN + approval with matching fingerprints, connect, role limits, revoke, host restart, IP change (DHCP renew or Wi-Fi switch), sleep/wake on each side, firewall prompt behaviour, wrong-fingerprint warning by pointing the remote at a different master; then Windows ↔ Windows and Mac ↔ Mac.
