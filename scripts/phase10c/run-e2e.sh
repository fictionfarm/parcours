#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox; artifacts stay in this worktree.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tmp/phase10c/e2e-temp
export TMPDIR="$PWD/tmp/phase10c/e2e-temp"
phase10c_root="$(mktemp -d "$TMPDIR/parcours-phase10c-e2e.XXXXXX")"
phase10c_status=0
PARCOURS_MAC_APP=0 PARCOURS_PHASE10C_ROOT="$phase10c_root" \
  PLAYWRIGHT_HTML_OUTPUT_DIR="$phase10c_root/report" \
  pnpm test:e2e --config=playwright.speaking-tasks.config.ts --output="$phase10c_root/results" "$@" || phase10c_status=1
printf '阶段 10c 自编档案、模型请求、截图和 axe：%s\n' "$phase10c_root"
exit "$phase10c_status"
