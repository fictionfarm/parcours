#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox. All data is authored; the trial is never opened.
set -euo pipefail
cd "$(dirname "$0")/../.."
v5_pages_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-ui-v5-pages.XXXXXX")"
node scripts/content/exams/fixture.mjs "$v5_pages_root"
# Playwright additionally creates a fresh PARCOURS_LEARN_DIR per invocation.
v5_pages_status=0
PARCOURS_MAC_APP=0 PARCOURS_EXAM_FIXTURE=1 PARCOURS_CONTENT_DIR="$v5_pages_root/content" \
  PARCOURS_EXAM_SCREENSHOTS="$v5_pages_root/screenshots" PLAYWRIGHT_HTML_OUTPUT_DIR="$v5_pages_root/report" \
  pnpm test:e2e tests/e2e/ui-v5-pages.spec.ts tests/e2e/phase6a-exams.spec.ts \
  tests/e2e/word-library.spec.ts tests/e2e/word-import.spec.ts \
  --output="$v5_pages_root/results" "$@" 2>&1 | tee "$v5_pages_root/e2e.log" || v5_pages_status=1
printf 'v5 第 2 批截图、trace、报告与日志：%s\n' "$v5_pages_root"
exit "$v5_pages_status"
