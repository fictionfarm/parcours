#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox. All four runs use authored temporary content.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tmp/phase5
phase5_status=0
phase5_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase5-e2e.XXXXXX")"
node scripts/phase5/fixture.mjs --to "$phase5_root/content"
PARCOURS_CONTENT_DIR="$phase5_root/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/phase5/report \
  pnpm test:e2e tests/e2e/phase5-listening.spec.ts --output=tmp/phase5/results "$@" \
  2>&1 | tee tmp/phase5/e2e.log || phase5_status=1

# Existing mainline and quiz specs need their original, separate fixture shapes.
phase5_mainline="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase5-mainline.XXXXXX")"
node scripts/phase4/create-fixture.mjs --to "$phase5_mainline/content"
PARCOURS_CONTENT_DIR="$phase5_mainline/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/phase5/report-mainline \
  pnpm test:e2e tests/e2e/phase4-mainline.spec.ts --output=tmp/phase5/results-mainline "$@" \
  2>&1 | tee tmp/phase5/mainline.log || phase5_status=1
for phase5_quiz_size in small large; do
  for phase5_quiz_branch in 通过 未通过; do
    phase5_quiz="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase5-quiz.XXXXXX")"
    if [[ "$phase5_quiz_size" == small ]]; then phase5_fixture=create-fixture; else phase5_fixture=create-quiz-fixture; fi
    if [[ "$phase5_quiz_branch" == 通过 ]]; then phase5_slug="$phase5_quiz_size-pass"; else phase5_slug="$phase5_quiz_size-fail"; fi
    node "scripts/phase4/$phase5_fixture.mjs" --to "$phase5_quiz/content"
    PARCOURS_QUIZ_FIXTURE="$phase5_quiz_size" PARCOURS_CONTENT_DIR="$phase5_quiz/content" PLAYWRIGHT_HTML_OUTPUT_DIR="tmp/phase5/report-quiz-$phase5_slug" \
      pnpm test:e2e tests/e2e/phase4-unit-quiz.spec.ts --grep "阶段 4 单元测验：$phase5_quiz_branch" \
      --output="tmp/phase5/results-quiz-$phase5_slug" "$@" 2>&1 | tee "tmp/phase5/quiz-$phase5_slug.log" || phase5_status=1
  done
done
phase5_regression="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase5-regression.XXXXXX")"
node scripts/phase3/create-fixture.mjs --to "$phase5_regression/content"
PARCOURS_CONTENT_DIR="$phase5_regression/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/phase5/report-regression \
  pnpm test:e2e --grep-invert '阶段 4 (主线|单元测验)|阶段 5 盲听' --output=tmp/phase5/results-regression "$@" \
  2>&1 | tee tmp/phase5/regression.log || phase5_status=1
exit "$phase5_status"
