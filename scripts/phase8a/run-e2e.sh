#!/usr/bin/env bash
# Run by Claude outside the sandbox. Every text/model is an authored fixture.
set -euo pipefail
cd "$(dirname "$0")/../.."
phase8a_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase8a-e2e.XXXXXX")"
mkdir -p "$phase8a_root/content" "$phase8a_root/evidence"
phase8a_status=0
PARCOURS_MAC_APP=0 PARCOURS_MATERIAL_FIXTURE=1 PARCOURS_CONTENT_DIR="$phase8a_root/content" \
  PARCOURS_MATERIAL_EVIDENCE="$phase8a_root/evidence" PLAYWRIGHT_HTML_OUTPUT_DIR="$phase8a_root/report" \
  pnpm test:e2e --config=playwright.material-questions.config.ts --output="$phase8a_root/results" "$@" || phase8a_status=1
printf '阶段 8a 证据 %s\n' "$phase8a_root"
pnpm build || phase8a_status=1
exit "$phase8a_status"
