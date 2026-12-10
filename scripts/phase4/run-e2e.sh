#!/usr/bin/env bash
# Run outside Codex's sandbox. Private content and trial profiles are never used.
set -euo pipefail
cd "$(dirname "$0")/../.."
phase4_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase4-e2e.XXXXXX")"
node scripts/phase4/create-fixture.mjs --to "$phase4_root/content"
mkdir -p tmp/phase4
phase4_status=0
PARCOURS_CONTENT_DIR="$phase4_root/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/phase4/report-mainline \
  pnpm test:e2e tests/e2e/phase4-mainline.spec.ts --output=tmp/phase4/results-mainline "$@" || phase4_status=1
# Full regression uses a separate phase 3 fixture: its reader assertions rely on U1.
# playwright.config.ts gives each invocation a new temporary learn directory.
phase4_regression="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase4-regression.XXXXXX")"
node scripts/phase3/create-fixture.mjs --to "$phase4_regression/content"
PARCOURS_CONTENT_DIR="$phase4_regression/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/phase4/report-regression \
  pnpm test:e2e --grep-invert '阶段 4 (主线|单元测验)|阶段 5 盲听' --output=tmp/phase4/results-regression "$@" || phase4_status=1
exit "$phase4_status"
