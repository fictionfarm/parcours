#!/usr/bin/env bash
# Claude: run outside the sandbox. Never point these checks at a trial/real archive.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tmp/phase4
phase4_status=0
for phase4_check in lint typecheck test; do
  pnpm "$phase4_check" 2>&1 | tee "tmp/phase4/review-2-${phase4_check}-outside.log" || phase4_status=1
done
bash scripts/phase4/run-e2e.sh 2>&1 | tee tmp/phase4/review-2-e2e-outside.log || phase4_status=1
exit "$phase4_status"
