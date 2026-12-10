#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox; authored content and isolated learning records only.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tmp/phase5/review3
phase5_review_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase5-review3.XXXXXX")"
node scripts/phase5/fixture.mjs --to "$phase5_review_root/content"
PARCOURS_CONTENT_DIR="$phase5_review_root/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/phase5/review3/report \
  pnpm test:e2e tests/e2e/phase5-listening.spec.ts --output=tmp/phase5/review3/results "$@" \
  2>&1 | tee tmp/phase5/review3/e2e.log
