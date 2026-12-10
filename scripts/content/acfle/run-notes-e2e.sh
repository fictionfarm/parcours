#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox; all content and speech are authored fixtures.
set -euo pipefail
cd "$(dirname "$0")/../../.."
notes7c_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase7c-notes-e2e.XXXXXX")"
notes7c_status=0
PLAYWRIGHT_HTML_OUTPUT_DIR="$notes7c_root/report" \
  pnpm test:e2e --config playwright.notes.config.ts --output="$notes7c_root/results" "$@" \
  2>&1 | tee "$notes7c_root/e2e.log" || notes7c_status=1
# Restore a normal bundle even when a browser assertion fails.
pnpm build || notes7c_status=1
printf '补充讲解截图、trace、报告：%s\n' "$notes7c_root"
exit "$notes7c_status"
