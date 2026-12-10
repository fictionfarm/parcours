#!/usr/bin/env bash
# Claude runs this outside the sandbox. It creates authored content and an isolated profile.
set -euo pipefail
cd "$(dirname "$0")/../.."
v5c_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-ui-v5c.XXXXXX")"
node scripts/phase3/create-fixture.mjs --to "$v5c_root/content"
node scripts/content/exams/fixture.mjs "$v5c_root"
v5c_status=0
PARCOURS_MAC_APP=0 PARCOURS_CONTENT_DIR="$v5c_root/content" \
  PARCOURS_V5C_RESULTS="$v5c_root/results.json" PLAYWRIGHT_HTML_OUTPUT_DIR="$v5c_root/report" \
  pnpm test:e2e --config playwright.ui-v5c.config.ts --output="$v5c_root/results" "$@" \
  2>&1 | tee "$v5c_root/e2e.log" || v5c_status=1
node scripts/ui-v5/route-report.mjs "$v5c_root/results.json" "$v5c_root/routes.md" || v5c_status=1
printf 'v5 第 3 批路由表、截图、trace、报告：%s\n' "$v5c_root"
# The test config builds authored literature into the worktree's ignored dist/.
# Restore a normal frontend build after the test server has exited.
pnpm build || v5c_status=1
exit "$v5c_status"
