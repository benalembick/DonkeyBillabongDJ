# Screen Wall SW-01: browser screens

Built 2026-12-31. Screens join and show which screen they are. **No video yet.**

## Run it

`npm run build`, then `npm start` (restart the app if it was already open). Open **Projection Mapping → Screen Wall → Start session**.

## Connect a phone or tablet

1. Put it on the same Wi-Fi as the DJ computer (not mobile data, not a guest network).
2. Scan the QR code, or type the address shown under it, including the part after `#`.
3. Optionally name it, then press **Join**. It shows a number and colour.
4. Allow the app through the firewall if Windows or macOS asks.
5. Turn off Auto-Lock on the device: browsers cannot keep it awake over plain HTTP.
6. iPhone full screen: Share → Add to Home Screen. (Unverified on a real iPhone, and the Home Screen copy may need the link scanned again.)

Without devices: **Open a screen here** (each extra tab is another screen), or **+ phone / tablet / laptop / TV** for simulated ones.

## What is where

| Part | Files |
|---|---|
| Messages a screen may send (no DJ commands) | `src/screenwall/protocol.ts` |
| Server, port 8767 | `electron/screenwall/server.ts`, `ipc.ts` |
| Receiver page | `src/screenwall/web/`, built by `vite.screenwall.config.ts` |
| App tab and header badge | `src/ui/screenwall/` |
| Saved screen numbers and names | `userData/screenwall/wall.json` |

Differences from the SW-00 sketch: joining does not switch to full screen by itself; a screen is remembered by number and name only (layouts arrive with SW-02).

## Checked

* `tests/screenwall.test.ts` (8 tests, real sockets on loopback).
* Built app on an isolated profile, Windows: two desktop browser tabs and one emulated phone got distinct identification screens over the LAN address; reload kept the number; identify, remove, disconnect and rejoin, header badge and end session behaved; no page errors.

## Not checked

Physical phones, tablets or TVs; iPhone Safari; the firewall prompt; a network change while open; macOS.
