# Linux

## Which file

| Distribution | File | Install |
|---|---|---|
| Arch, Manjaro, EndeavourOS | `.pacman` | `sudo pacman -U DonkeyBillabongDJ-Linux-x64.pacman` |
| Debian, Ubuntu, Mint, Pop!_OS | `.deb` | `sudo apt install ./DonkeyBillabongDJ-Linux-amd64.deb` |
| Fedora, RHEL-style | `.rpm` | `sudo dnf install ./DonkeyBillabongDJ-Linux-x86_64.rpm` |
| openSUSE | `.rpm` | `sudo zypper install --allow-unsigned-rpm ./DonkeyBillabongDJ-Linux-x86_64.rpm` |
| Anything else | `.AppImage` | `chmod +x DonkeyBillabongDJ-Linux-x86_64.AppImage`, then open it |
| Anything else, no FUSE | `.tar.gz` | unpack it and run `./start.sh` |

The AppImage updates itself. For the others the app tells you about a new version and links to the right file.

## Requirements

- A **64-bit Intel/AMD or 64-bit ARM** processor. Electron has no 32-bit Linux version, so 32-bit PCs and 32-bit Raspberry Pi OS can't run the app.
- **glibc 2.28 or newer** (most distributions since late 2018). Alpine and other musl systems can't run it directly; use a glibc container such as Distrobox. On NixOS, use `appimage-run`.
- A desktop (X11 or Wayland) with GTK 3, NSS and ALSA. PulseAudio and PipeWire both work through their usual compatibility layers.

## Slow computers

- Settings → Controllers → Controllers / Jog → **Lite graphics** halves the screen updates and switches off shadows, blur, animations and turning artwork. Sound is unaffected.
- Use 2 DECK rather than 4 DECK.
- STEMS run on the processor on Linux and are heavy. On a slow computer, separate tracks in advance (right-click a track → Analyse STEMS) instead of live.
- Broken or very old graphics driver (black window, flicker): start the app with `--disable-gpu`.

## Differences from Windows

- STEMS use the processor only; there is no GPU option.
- Recording another application's audio (Vivaldi) is Windows-only. Recording your own mix works.
- Streaming sign-ins are encrypted with your desktop's keyring (GNOME Keyring, KWallet). Without one they are kept in a file only your user can read.

## Troubleshooting

- **USB DMX interface not found:** your user needs access to serial ports. `sudo usermod -aG uucp $USER` on Arch, `sudo usermod -aG dialout $USER` elsewhere, then log out and in.
- **Controller not found:** check that `aconnect -l` (package `alsa-utils`) lists it. "MIDI access was denied" means the kernel's MIDI support isn't loaded: `sudo modprobe snd-seq`.
- **AppImage doesn't start:** run it from a terminal with `--appimage-extract-and-run`, which works without FUSE.
- **"Starting without Chromium's sandbox":** your system restricts user namespaces, so the AppImage and `.tar.gz` run with one protection layer fewer. The `.deb` sets up the permission it needs on Ubuntu 24.04 and later.
