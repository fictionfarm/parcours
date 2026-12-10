#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox. Only authored fixtures and a fresh learn directory.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tmp/phase5/review2
phase5_review_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase5-review2.XXXXXX")"
node scripts/phase5/fixture.mjs --to "$phase5_review_root/content"
PARCOURS_CONTENT_DIR="$phase5_review_root/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/phase5/review2/report \
  pnpm test:e2e tests/e2e/phase5-listening.spec.ts --output=tmp/phase5/review2/results "$@" \
  2>&1 | tee tmp/phase5/review2/e2e.log
