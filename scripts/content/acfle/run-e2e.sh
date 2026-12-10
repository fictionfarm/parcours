#!/usr/bin/env bash
# The phase-5 mainline/quiz regressions, with authored fixtures and fresh profiles.
set -euo pipefail
cd "$(dirname "$0")/../../.."
phase7b_e2e="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase7b-e2e.XXXXXX")"
phase7b_status=0
printf '阶段 7b E2E 产物 %s\n' "$phase7b_e2e"
node scripts/phase4/create-fixture.mjs --to "$phase7b_e2e/mainline/content"
PARCOURS_CONTENT_DIR="$phase7b_e2e/mainline/content" PLAYWRIGHT_HTML_OUTPUT_DIR="$phase7b_e2e/mainline/report" \
  pnpm test:e2e tests/e2e/phase4-mainline.spec.ts --output="$phase7b_e2e/mainline/results" "$@" \
  2>&1 | tee "$phase7b_e2e/mainline/e2e.log" || phase7b_status=1
for phase7b_size in small large; do
  for phase7b_branch in 通过 未通过; do
    phase7b_case="$phase7b_e2e/quiz-$phase7b_size-$phase7b_branch"
    if [[ "$phase7b_size" == small ]]; then phase7b_fixture=create-fixture; else phase7b_fixture=create-quiz-fixture; fi
    node "scripts/phase4/$phase7b_fixture.mjs" --to "$phase7b_case/content"
    PARCOURS_QUIZ_FIXTURE="$phase7b_size" PARCOURS_CONTENT_DIR="$phase7b_case/content" PLAYWRIGHT_HTML_OUTPUT_DIR="$phase7b_case/report" \
      pnpm test:e2e tests/e2e/phase4-unit-quiz.spec.ts --grep "阶段 4 单元测验：$phase7b_branch" \
      --output="$phase7b_case/results" "$@" 2>&1 | tee "$phase7b_case/e2e.log" || phase7b_status=1
  done
done
exit "$phase7b_status"
