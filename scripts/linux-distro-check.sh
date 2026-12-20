#!/bin/sh
# Installs a built Linux package the way a user would, starts the app on a virtual screen and runs
# the built-in smoke test. Run as root in a throwaway container or virtual machine:
#   linux-distro-check.sh <apt|dnf|zypper|pacman> <folder with the packages> <deb|rpm|pacman|AppImage|tar.gz>
set -eu
if grep -qi microsoft /proc/version && [ ! -f /.dockerenv ]; then
  # WSL hands the app the PC's real graphics driver; this check has crashed Windows through it (bugcheck 0x116).
  echo "Don't run this in WSL: use a virtual machine, a container or the Linux workflow on GitHub." >&2; exit 1
fi
manager=$1 dir=$(readlink -f "$2") kind=$3
pkg=$(ls "$dir"/DonkeyBillabongDJ-Linux-*."$kind")

# The AppImage and the .tar.gz use the desktop's own libraries, which a bare container lacks.
case $manager in
  apt)
    export DEBIAN_FRONTEND=noninteractive
    libs="libgtk-3-0 libnss3 libasound2 libgbm1"
    apt-cache show libasound2t64 >/dev/null 2>&1 || apt-get update -q
    if apt-cache show libasound2t64 >/dev/null 2>&1; then libs="libgtk-3-0t64 libnss3 libasound2t64 libgbm1"; fi
    [ "$kind" = deb ] && libs=$pkg
    apt-get install -y -q xvfb xauth $libs ;;
  dnf)
    libs="gtk3 nss alsa-lib mesa-libgbm"; [ "$kind" = rpm ] && libs=$pkg
    dnf install -y -q xorg-x11-server-Xvfb xauth util-linux $libs ;;
  zypper) # the bare image has no fonts at all, which no desktop lacks and Chromium cannot start without
    libs="libgtk-3-0 mozilla-nss libasound2 libgbm1"; [ "$kind" = rpm ] && libs=$pkg
    zypper --non-interactive --no-gpg-checks install --allow-unsigned-rpm dejavu-fonts xvfb-run xauth util-linux tar gzip $libs ;;
  pacman)
    libs="gtk3 nss alsa-lib mesa"; [ "$kind" = pacman ] && libs=""
    pacman -Syu --needed --noconfirm --noprogressbar xorg-server-xvfb xorg-xauth $libs
    if [ "$kind" = pacman ]; then pacman -U --noconfirm --noprogressbar "$pkg"; fi ;;
esac

id dj >/dev/null 2>&1 || useradd -m dj
work=/home/dj/check; mkdir -p "$work"
case $kind in
  AppImage) cp "$pkg" "$work/dj.AppImage"; chmod 755 "$work/dj.AppImage"; run="$work/dj.AppImage --appimage-extract-and-run" ;;
  tar.gz) tar -xzf "$pkg" -C "$work" --strip-components=1; run=$work/start.sh ;;
  *) # Containers block the kernel feature Chromium's sandbox needs, so it's off here unless asked for.
     command -v donkey-billabong-dj; run="donkey-billabong-dj ${DBDJ_CHECK_ARGS---no-sandbox}" ;;
esac
chown -R dj "$work"

log=/tmp/dbdj-check.log; code=0
su dj -c "cd /home/dj && DBDJ_SMOKE_TEST=1 timeout 150 xvfb-run -a $run" >"$log" 2>&1 || code=$?
grep -E '"errors"|DBDJ_SMOKE|sandbox|error while loading' "$log" | head -20 || true
# Containers, WSL and CI machines have no MIDI device node, which is the only error accepted here.
errors=$(awk '/^  "errors": \[$/ {on=1; next} on && /^  \]/ {on=0} on' "$log")
[ -e /dev/snd/seq ] || errors=$(printf '%s\n' "$errors" | grep -v 'MIDI access was denied: InvalidStateError' || true)
if ! grep -q DBDJ_SMOKE "$log" || { [ "$code" != 0 ] && [ "$code" != 1 ]; } || [ -n "$errors" ]; then
  echo "FAILED (exit $code)"; echo "$errors"; tail -c 6000 "$log"; exit 1
fi
echo "PASSED: $(basename "$pkg")"
