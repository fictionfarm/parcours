#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox. No private materials or real models.
set -euo pipefail
cd "$(dirname "$0")/../../.."
ai6_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase6b2-e2e.XXXXXX")"
node scripts/content/exams/mock-e2e-fixture.mjs "$ai6_root"
PARCOURS_AI_FIXTURE=1 PARCOURS_CONTENT_DIR="$ai6_root/content" \
  PARCOURS_AI_SCREENSHOTS="$ai6_root/screenshots" PLAYWRIGHT_HTML_OUTPUT_DIR="$ai6_root/report" \
  pnpm test:e2e --config=playwright.ai-estimate.config.ts --output="$ai6_root/results" "$@"
echo "阶段 6b-2 证据：$ai6_root"
# Previous suites each use their own newly generated fixtures and learn directory.
bash scripts/content/exams/run-mock-e2e.sh "$@"
