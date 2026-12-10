#!/usr/bin/env bash
# Claude runs Chromium, keyboard, axe and the four screenshot variants outside the sandbox.
set -euo pipefail
cd "$(dirname "$0")/../.."
phase10a_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase10a-e2e.XXXXXX")"
phase10a_status=0
PARCOURS_MAC_APP=0 PARCOURS_PHASE10A_ROOT="$phase10a_root" \
  PLAYWRIGHT_HTML_OUTPUT_DIR="$phase10a_root/report" \
  pnpm test:e2e --config=playwright.tasks.config.ts --output="$phase10a_root/results" "$@" || phase10a_status=1
printf '阶段 10a 自编档案、模型调用计数、截图和 axe：%s\n' "$phase10a_root"
exit "$phase10a_status"
