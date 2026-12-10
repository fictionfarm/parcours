#!/usr/bin/env bash
# Claude runs Chromium and screenshots outside the sandbox, against authored content.
set -euo pipefail
cd "$(dirname "$0")/../.."
phase9b_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase9b-e2e.XXXXXX")"
phase9b_status=0
PARCOURS_MAC_APP=0 PARCOURS_PHASE9B_ROOT="$phase9b_root" \
  PLAYWRIGHT_HTML_OUTPUT_DIR="$phase9b_root/report" \
  pnpm test:e2e --config=playwright.chunks.config.ts --output="$phase9b_root/results" "$@" || phase9b_status=1
printf '阶段 9b 自编档案、截图、axe 和测试证据：%s\n' "$phase9b_root"
exit "$phase9b_status"
