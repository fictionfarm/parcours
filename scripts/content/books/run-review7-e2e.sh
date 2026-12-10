#!/usr/bin/env bash
# Claude: outside the sandbox; authored content and isolated learning profile.
set -euo pipefail
cd "$(dirname "$0")/../../.."
books_review7_fixture="$(mktemp -d "${TMPDIR:-/tmp}/parcours-books-review7-e2e.XXXXXX")"
node scripts/phase4/create-fixture.mjs --to "$books_review7_fixture/content"
PARCOURS_CONTENT_DIR="$books_review7_fixture/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/phase3b/review7-e2e-report \
  pnpm test:e2e tests/e2e/phase4-mainline.spec.ts --output=tmp/phase3b/review7-e2e-results "$@"
