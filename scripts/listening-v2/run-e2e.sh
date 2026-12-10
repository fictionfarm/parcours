#!/usr/bin/env bash
# Chromium and screenshots: Claude runs this outside the sandbox.
set -euo pipefail
cd "$(dirname "$0")/../.."
listening_v2_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-listening-v2-e2e.XXXXXX")"
mkdir -p "$listening_v2_root/content" "$listening_v2_root/evidence"
listening_v2_status=0
PARCOURS_MAC_APP=0 PARCOURS_LISTENING_V2_FIXTURE=1 PARCOURS_CONTENT_DIR="$listening_v2_root/content" \
  PARCOURS_LISTENING_EVIDENCE="$listening_v2_root/evidence" PLAYWRIGHT_HTML_OUTPUT_DIR="$listening_v2_root/report" \
  pnpm test:e2e --config=playwright.listening-v2.config.ts --output="$listening_v2_root/results" "$@" || listening_v2_status=1
printf '盲听加强自编验收证据 %s\n' "$listening_v2_root"
exit "$listening_v2_status"
