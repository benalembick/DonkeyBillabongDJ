# Cross-platform build strategy (Remote)

**macOS is not claimed.** Nothing here has been built or run on a Mac.

## Facts (verified in the repo)
- Remote Audio uses engine taps and WebRTC in the renderer. It does not use `loopback-capture`, `getUserMedia`, `getDisplayMedia` or `desktopCapturer`, so it does not depend on Windows loopback capture and needs no microphone or screen-recording permission.
- `loopback-capture` is an optional, Windows-only dependency used only by `electron/acquire/nativeRecorder.ts`; the mac build excludes it.
- The server is `http` + `ws` (no required native addons). QR generation and pairing are pure JS.
- `package.json` has a universal DMG target (hardened runtime, entitlements). `.github/workflows/release.yml` builds `windows-latest` and `macos-latest`.

## Risks to verify on a Mac before any claim
1. Local-network permission prompt (macOS 15) for the LAN listener, and the firewall prompt on first launch.
2. WebRTC in Electron on macOS (ICE on the LAN interface, host candidate selection with several interfaces/VPNs).
3. Notarisation and entitlements for the DMG; Remote has no extra entitlement needs on paper.
4. Interface selection (Wi-Fi vs Ethernet vs Thunderbolt bridge) and firewall behaviour.

## Strategy
Keep the Remote code platform-neutral (no `process.platform` branches in `src/remote` or `electron/remote`, except the metrics label). Run the Playwright harness (`scripts/remote-e2e`) on a macOS CI runner once available, then do a physical Mac pass using the acceptance checklist. Only then update the documentation to claim macOS.
