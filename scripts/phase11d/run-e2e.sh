#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox. All generated artifacts stay in this worktree.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tmp/phase11d/e2e-temp tmp/phase11d/empty-content tmp/phase11d/learn
export TMPDIR="$PWD/tmp/phase11d/e2e-temp"
export PARCOURS_MAC_APP=0
export PARCOURS_CONTENT_DIR="$PWD/tmp/phase11d/empty-content"
export PARCOURS_LEARN_DIR="$PWD/tmp/phase11d/learn"
phase11d_root="$(mktemp -d "$TMPDIR/run.XXXXXX")"
phase11d_status=0
PLAYWRIGHT_HTML_OUTPUT_DIR="$phase11d_root/report" \
  pnpm test:e2e --config=playwright.phase11d.config.ts --output="$phase11d_root/results" "$@" || phase11d_status=$?
printf '阶段 11d 自编夹具、截图、axe 和键盘结果：%s\n' "$phase11d_root"
exit "$phase11d_status"
