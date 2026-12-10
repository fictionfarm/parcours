#!/usr/bin/env bash
# Claude runs Chromium outside the sandbox. No private content or trial profile is used.
set -euo pipefail
cd "$(dirname "$0")/../.."
v5_fixture_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-ui-v5.XXXXXX")"
node scripts/phase3/create-fixture.mjs --to "$v5_fixture_root/content"
mkdir -p tmp/ui-v5
v5_status=0
PARCOURS_MAC_APP=0 PARCOURS_CONTENT_DIR="$v5_fixture_root/content" PLAYWRIGHT_HTML_OUTPUT_DIR=tmp/ui-v5/report \
  pnpm test:e2e tests/e2e/ui-v5-foundation.spec.ts tests/e2e/v4-shell.spec.ts tests/e2e/app.spec.ts \
  tests/e2e/reading.spec.ts tests/e2e/listening.spec.ts tests/e2e/fluency.spec.ts tests/e2e/writing.spec.ts \
  --output=tmp/ui-v5/results "$@" 2>&1 | tee tmp/ui-v5/e2e.log || v5_status=1
# playwright.config.ts creates a fresh temporary learning directory on every invocation.
echo "隔离内容夹具：$v5_fixture_root/content"
echo 'v5 四张截图、trace：tmp/ui-v5/results/；HTML 报告：tmp/ui-v5/report/'
exit "$v5_status"
