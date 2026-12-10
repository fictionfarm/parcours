#!/usr/bin/env bash
# Claude runs this outside the sandbox. Everything uses authored fixtures and a fresh learn profile.
set -euo pipefail
cd "$(dirname "$0")/../../.."
books_review5_fixture="$(mktemp -d "${TMPDIR:-/tmp}/parcours-books-review5-e2e.XXXXXX")"
node scripts/phase4/create-fixture.mjs --to "$books_review5_fixture/content"
PARCOURS_CONTENT_DIR="$books_review5_fixture/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/phase3b/review5-e2e-report \
  pnpm test:e2e tests/e2e/phase4-mainline.spec.ts --output=tmp/phase3b/review5-e2e-results "$@"
