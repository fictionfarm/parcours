#!/usr/bin/env bash
# Chromium, keyboard checks, screenshots and axe run outside Codex's sandbox.
set -euo pipefail
cd "$(dirname "$0")/../.."
phase9c_root="$(mktemp -d "${TMPDIR:-/tmp}/parcours-phase9c-e2e.XXXXXX")"
phase9c_status=0
PARCOURS_MAC_APP=0 PARCOURS_PHASE9C_ROOT="$phase9c_root" \
  PLAYWRIGHT_HTML_OUTPUT_DIR="$phase9c_root/report" \
  pnpm test:e2e --config=playwright.pruning.config.ts --output="$phase9c_root/results" "$@" || phase9c_status=1
printf '阶段 9c 自编档案、清单、决定、截图和 axe：%s\n' "$phase9c_root"
exit "$phase9c_status"
