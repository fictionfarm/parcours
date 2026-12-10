#!/usr/bin/env bash
# Claude: Chromium runs outside the sandbox. Every branch gets fresh authored content/records.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tmp/phase4
quiz_status=0
for quiz_size in small large; do
  for quiz_branch in 通过 未通过; do
    quiz_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-unit-quiz-e2e.XXXXXX")"
    # The unchanged mainline fixture has fewer than 20 questions; the larger one checks old 20-item behavior.
    if [[ "$quiz_size" == small ]]; then quiz_fixture=create-fixture; else quiz_fixture=create-quiz-fixture; fi
    node "scripts/phase4/$quiz_fixture.mjs" --to "$quiz_root/content"
    if [[ "$quiz_branch" == 通过 ]]; then quiz_slug="$quiz_size-pass"; else quiz_slug="$quiz_size-fail"; fi
    PARCOURS_QUIZ_FIXTURE="$quiz_size" PARCOURS_CONTENT_DIR="$quiz_root/content" PLAYWRIGHT_HTML_OUTPUT_DIR="tmp/phase4/report-quiz-$quiz_slug" \
      pnpm test:e2e tests/e2e/phase4-unit-quiz.spec.ts --grep "阶段 4 单元测验：$quiz_branch" \
      --output="tmp/phase4/results-quiz-$quiz_slug" "$@" 2>&1 | tee "tmp/phase4/unit-quiz-$quiz_slug-e2e.log" || quiz_status=1
  done
done
# Existing mainline + all other e2e, each with its original isolated fixture.
bash scripts/phase4/run-e2e.sh "$@" 2>&1 | tee tmp/phase4/unit-quiz-regression-e2e.log || quiz_status=1
exit "$quiz_status"
