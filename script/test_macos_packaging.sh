#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

for script in \
  "$ROOT_DIR/script/build_and_run.sh" \
  "$ROOT_DIR/script/build_macos_app.sh" \
  "$ROOT_DIR/script/bundle_content_library.sh" \
  "$ROOT_DIR/script/test_content_library_bundle.sh" \
  "$ROOT_DIR/script/package_dmg.sh" \
  "$ROOT_DIR/script/prepare_speech_runtime.sh" \
  "$ROOT_DIR/script/smoke_macos_bundle.sh" \
  "$ROOT_DIR/script/smoke_macos_dmg.sh" \
  "$ROOT_DIR/script/verify_macos_bundle.sh"; do
  /bin/bash -n "$script"
done

/usr/bin/plutil -lint "$ROOT_DIR/macos/Signing/ParcoursRuntime.entitlements" >/dev/null

if /usr/bin/grep -n -- '--deep' \
  "$ROOT_DIR/script/build_macos_app.sh" \
  "$ROOT_DIR/script/package_dmg.sh" \
  "$ROOT_DIR/script/verify_macos_bundle.sh"; then
  echo "macOS packaging must not rely on codesign --deep." >&2
  exit 1
fi

if /usr/bin/grep -n 'Resources/Runtime/node' \
  "$ROOT_DIR/script/build_macos_app.sh" \
  "$ROOT_DIR/macos/Sources/Parcours/Services/FeatureServer.swift"; then
  echo "Node must remain in the standard Contents/Helpers location." >&2
  exit 1
fi

# Self-use content library: copy, verification, read-only result and refusal outside the
# self-use build, all with an invented placeholder library in a temporary folder.
"$ROOT_DIR/script/test_content_library_bundle.sh"

if [[ "${PARCOURS_VERIFY_EXISTING_APP:-0}" == "1" ]]; then
  MODE="${PARCOURS_SIGNING_MODE:-adhoc}"
  AUDIENCE="${PARCOURS_PACKAGE_AUDIENCE:-}"
  "$ROOT_DIR/script/verify_macos_bundle.sh" "$ROOT_DIR/build/Parcours.app" "$MODE" "$AUDIENCE"
fi

echo "macOS packaging static checks passed."
