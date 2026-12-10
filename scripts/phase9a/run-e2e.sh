#!/usr/bin/env bash
# Claude runs Chromium and screenshots outside the sandbox; all data is authored.
set -euo pipefail
cd "$(dirname "$0")/../.."
phase9a_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase9a-e2e.XXXXXX")"
phase9a_status=0
PARCOURS_MAC_APP=0 PARCOURS_PHASE9A_ROOT="$phase9a_root" \
  PLAYWRIGHT_HTML_OUTPUT_DIR="$phase9a_root/report" \
  pnpm test:e2e --config=playwright.rotation.config.ts --output="$phase9a_root/results" "$@" || phase9a_status=1
printf '阶段 9a 自编档案、截图、axe 和测试证据：%s\n' "$phase9a_root"
pnpm build || phase9a_status=1
exit "$phase9a_status"
