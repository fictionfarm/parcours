#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DMG_PATH="${1:?usage: smoke_macos_dmg.sh <Parcours.dmg>}"

fail() {
  echo "macOS DMG smoke test failed: $*" >&2
  exit 1
}

[[ -f "$DMG_PATH" ]] || fail "disk image does not exist: $DMG_PATH"
DMG_PATH="$(/bin/realpath "$DMG_PATH")"

TEMP_BASE="${TMPDIR:-/tmp}"
TEMP_BASE="${TEMP_BASE%/}"
SMOKE_ROOT="$(/usr/bin/mktemp -d "$TEMP_BASE/parcours-dmg-smoke.XXXXXX")"
MOUNT_POINT="$SMOKE_ROOT/mount"
MOUNTED=0

cleanup() {
  if [[ "$MOUNTED" == "1" ]]; then
    /usr/sbin/diskutil eject "$MOUNT_POINT" >/dev/null 2>&1 \
      || /usr/bin/hdiutil detach "$MOUNT_POINT" -force -quiet 2>/dev/null \
      || true
  fi
  # A self-use bundle carries a read-only content library.
  /bin/chmod -R u+w "$SMOKE_ROOT" 2>/dev/null || true
  /bin/rm -rf "$SMOKE_ROOT"
}
trap cleanup EXIT INT TERM

mkdir -p "$MOUNT_POINT"
/usr/sbin/diskutil image attach \
  "$DMG_PATH" \
  --readOnly \
  --nobrowse \
  --mountPoint "$MOUNT_POINT" \
  >/dev/null
MOUNTED=1

MOUNTED_APP="$MOUNT_POINT/Parcours.app"
[[ -d "$MOUNTED_APP" ]] || fail "mounted image does not contain Parcours.app"
[[ -L "$MOUNT_POINT/Applications" ]] || fail "mounted image is missing the Applications shortcut"
[[ "$(/usr/bin/readlink "$MOUNT_POINT/Applications")" == "/Applications" ]] \
  || fail "Applications shortcut does not target /Applications"

if [[ "$(basename "$DMG_PATH")" == *"-friend-test.dmg" ]]; then
  INSTALL_GUIDE="$MOUNT_POINT/安装说明.txt"
  [[ -f "$INSTALL_GUIDE" ]] || fail "friend-test image is missing its Chinese install guide"
  /usr/bin/grep -q 'Control' "$INSTALL_GUIDE" \
    || fail "friend-test install guide does not explain the Gatekeeper open path"
fi

/usr/bin/codesign --verify --strict --verbose=2 "$MOUNTED_APP"
"$ROOT_DIR/script/smoke_macos_bundle.sh" "$MOUNTED_APP"

echo "mounted DMG smoke passed: $DMG_PATH"
