#!/usr/bin/env bash
# Claude runs this outside the sandbox. Only authored PDFs and synthetic audio.
set -euo pipefail
cd "$(dirname "$0")/../../.."
exam6_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase6a-e2e.XXXXXX")"
node scripts/content/exams/fixture.mjs "$exam6_root"
PARCOURS_EXAM_FIXTURE=1 PARCOURS_CONTENT_DIR="$exam6_root/content" \
  PARCOURS_EXAM_SCREENSHOTS="$exam6_root/screenshots" PLAYWRIGHT_HTML_OUTPUT_DIR="$exam6_root/report" \
  pnpm test:e2e tests/e2e/phase6a-exams.spec.ts --output="$exam6_root/results" "$@"
echo "阶段 6a 证据：$exam6_root"

# Full existing regression, with each suite's original isolated authored fixture.
# The new suite is disabled here, having run against the exam fixture above.
bash scripts/phase5/run-e2e.sh "$@"
