#!/usr/bin/env bash
# Run by Claude outside the sandbox. Sources and models are authored fixtures.
set -euo pipefail
cd "$(dirname "$0")/../.."
phase8b_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase8b-e2e.XXXXXX")"
mkdir -p "$phase8b_root/content" "$phase8b_root/evidence"
phase8b_status=0
PARCOURS_MAC_APP=0 PARCOURS_PHASE8B_FIXTURE=1 PARCOURS_CONTENT_DIR="$phase8b_root/content" \
  PARCOURS_MATERIAL_EVIDENCE="$phase8b_root/evidence" PLAYWRIGHT_HTML_OUTPUT_DIR="$phase8b_root/report" \
  pnpm test:e2e --config=playwright.material-prompts.config.ts --output="$phase8b_root/results" "$@" || phase8b_status=1
printf '阶段 8b 证据 %s\n' "$phase8b_root"
pnpm build || phase8b_status=1
exit "$phase8b_status"
