#!/usr/bin/env bash
# Claude: run outside the sandbox, using authored content and an isolated profile.
set -euo pipefail
cd "$(dirname "$0")/../../.."
books_review6_fixture="$(mktemp -d "${TMPDIR:-/tmp}/parcours-books-review6-e2e.XXXXXX")"
node scripts/phase4/create-fixture.mjs --to "$books_review6_fixture/content"
PARCOURS_CONTENT_DIR="$books_review6_fixture/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/phase3b/review6-e2e-report \
  pnpm test:e2e tests/e2e/phase4-mainline.spec.ts --output=tmp/phase3b/review6-e2e-results "$@"
