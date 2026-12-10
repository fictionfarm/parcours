#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox; artifacts stay in this worktree.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tmp/phase11c/e2e-temp
export TMPDIR="$PWD/tmp/phase11c/e2e-temp"
phase11c_root="$(mktemp -d "$TMPDIR/parcours-phase11c-e2e.XXXXXX")"
phase11c_status=0
PARCOURS_MAC_APP=0 PARCOURS_PHASE11C_ROOT="$phase11c_root" \
  PLAYWRIGHT_HTML_OUTPUT_DIR="$phase11c_root/report" \
  pnpm test:e2e --config=playwright.continuity.config.ts --output="$phase11c_root/results" "$@" || phase11c_status=1
printf '阶段 11c 自编档案、模型请求、截图和 axe：%s\n' "$phase11c_root"
exit "$phase11c_status"
