#!/usr/bin/env bash
# Claude runs Chromium, keyboard, axe and four layout screenshots outside the sandbox.
set -euo pipefail
cd "$(dirname "$0")/../.."
phase10b2_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase10b2-e2e.XXXXXX")"
phase10b2_status=0
PARCOURS_MAC_APP=0 PARCOURS_PHASE10B2_ROOT="$phase10b2_root" \
  PLAYWRIGHT_HTML_OUTPUT_DIR="$phase10b2_root/report" \
  pnpm test:e2e --config=playwright.listening-tasks.config.ts --output="$phase10b2_root/results" "$@" || phase10b2_status=1
printf '阶段 10b2 自编档案、模型请求、截图和 axe：%s\n' "$phase10b2_root"
exit "$phase10b2_status"
