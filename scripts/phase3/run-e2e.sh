#!/usr/bin/env bash
# Outside the sandbox: generates authored content, runs only textbook scenarios,
# and saves 1040×700 / 1440×960 browser screenshots under tmp/phase3/screenshots.
set -euo pipefail
cd "$(dirname "$0")/../.."
node scripts/phase3/create-fixture.mjs --to tmp/phase3/e2e-content
PARCOURS_CONTENT_DIR="$PWD/tmp/phase3/e2e-content" pnpm test:e2e --grep 教材 "$@"
