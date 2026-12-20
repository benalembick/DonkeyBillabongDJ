#!/bin/sh
# Starts Donkey Billabong DJ from the portable .tar.gz on any distribution.
# (The .deb, .rpm, .pacman and .AppImage packages do this themselves.)
#
# Chromium's sandbox needs unprivileged user namespaces, or a root-owned setuid helper. A plain
# folder has neither on distributions that restrict namespaces (Ubuntu 24.04+, hardened kernels),
# and the app would stop before its window opens. Only there, start it without the sandbox.
here=$(dirname "$(readlink -f "$0")")
helper="$here/chrome-sandbox"

if [ "$(id -u)" = 0 ]; then
  set -- --no-sandbox "$@"
elif ! unshare -Ur true 2>/dev/null && ! { [ -u "$helper" ] && [ "$(stat -c %u "$helper")" = 0 ]; }; then
  echo "User namespaces are restricted on this system: starting without Chromium's sandbox." >&2
  set -- --no-sandbox "$@"
fi
exec "$here/donkey-billabong-dj" "$@"
