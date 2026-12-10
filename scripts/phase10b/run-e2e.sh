#!/usr/bin/env bash
# Claude runs Chromium, keyboard, axe and screenshots outside the sandbox.
set -euo pipefail
cd "$(dirname "$0")/../.."
phase10b_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase10b-e2e.XXXXXX")"
phase10b_status=0
PARCOURS_MAC_APP=0 PARCOURS_PHASE10B_ROOT="$phase10b_root" \
  PLAYWRIGHT_HTML_OUTPUT_DIR="$phase10b_root/report" \
  pnpm test:e2e --config=playwright.synthesis.config.ts --output="$phase10b_root/results" "$@" || phase10b_status=1
printf '阶段 10b 自编档案、模型调用计数、截图和 axe：%s\n' "$phase10b_root"
exit "$phase10b_status"
