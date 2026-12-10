#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox. Authored fixtures and fresh profiles only.
set -euo pipefail
cd "$(dirname "$0")/../../../.."
prep6_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase6c-e2e.XXXXXX")"
node scripts/content/books/prep/fixture.mjs "$prep6_root"
PARCOURS_MAC_APP=0 PARCOURS_PREP_FIXTURE=1 PARCOURS_CONTENT_DIR="$prep6_root/content" \
  PARCOURS_PREP_SCREENSHOTS="$prep6_root/screenshots" PLAYWRIGHT_HTML_OUTPUT_DIR="$prep6_root/report" \
  pnpm test:e2e tests/e2e/phase6c-prep-books.spec.ts --output="$prep6_root/results" "$@"
printf '阶段 6c 证据：%s\n' "$prep6_root"
