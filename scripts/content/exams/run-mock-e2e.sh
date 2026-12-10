#!/usr/bin/env bash
# Run by Claude outside the sandbox; never uses the trial profile or private data.
set -euo pipefail
cd "$(dirname "$0")/../../.."
mock6_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase6b-e2e.XXXXXX")"
node scripts/content/exams/mock-e2e-fixture.mjs "$mock6_root"
PARCOURS_MOCK_FIXTURE=1 PARCOURS_CONTENT_DIR="$mock6_root/content" \
  PARCOURS_MOCK_SCREENSHOTS="$mock6_root/screenshots" PLAYWRIGHT_HTML_OUTPUT_DIR="$mock6_root/report" \
  pnpm test:e2e tests/e2e/phase6b-mock.spec.ts --output="$mock6_root/results" "$@"
echo "阶段 6b-1 证据：$mock6_root"
# Existing 6a and phase5 runners also create fresh authored fixtures and learn dirs.
bash scripts/content/exams/run-e2e.sh "$@"
