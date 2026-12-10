#!/usr/bin/env bash
set -euo pipefail

APP_BUNDLE="${1:?usage: verify_macos_bundle.sh <Parcours.app> [adhoc|developer-id] [local-test|friend-test|distribution]}"
SIGNING_MODE="${2:-adhoc}"
PACKAGE_AUDIENCE="${3:-}"
EXPECTED_NODE_MAJOR="${PARCOURS_NODE_MAJOR:-22}"
ALLOW_DEBUG_PATHS="${PARCOURS_ALLOW_DEBUG_PATHS:-0}"

fail() {
  echo "macOS bundle verification failed: $*" >&2
  exit 1
}

case "$SIGNING_MODE" in
  adhoc|developer-id) ;;
  *) fail "unknown signing mode: $SIGNING_MODE" ;;
esac
if [[ -z "$PACKAGE_AUDIENCE" ]]; then
  if [[ "$SIGNING_MODE" == "developer-id" ]]; then
    PACKAGE_AUDIENCE="distribution"
  else
    PACKAGE_AUDIENCE="local-test"
  fi
fi
case "$PACKAGE_AUDIENCE" in
  local-test|friend-test|distribution) ;;
  *) fail "unknown package audience: $PACKAGE_AUDIENCE" ;;
esac
case "$ALLOW_DEBUG_PATHS" in
  0|1) ;;
  *) fail "PARCOURS_ALLOW_DEBUG_PATHS must be 0 or 1" ;;
esac
if [[ "$ALLOW_DEBUG_PATHS" == "1" && "$PACKAGE_AUDIENCE" != "local-test" ]]; then
  fail "debug source paths are only allowed in local-test bundles"
fi
if [[ "$SIGNING_MODE" == "developer-id" && "$PACKAGE_AUDIENCE" != "distribution" ]]; then
  fail "Developer ID signing requires distribution audience"
fi
if [[ "$SIGNING_MODE" == "adhoc" && "$PACKAGE_AUDIENCE" == "distribution" ]]; then
  fail "distribution audience cannot use ad-hoc signing"
fi

[[ -d "$APP_BUNDLE" ]] || fail "app bundle does not exist: $APP_BUNDLE"

APP_CONTENTS="$APP_BUNDLE/Contents"
APP_BINARY="$APP_CONTENTS/MacOS/Parcours"
RUNTIME_HELPER="$APP_CONTENTS/Helpers/ParcoursRuntime"
RUNTIME_APP="$APP_CONTENTS/Resources/RuntimeApp"
NOTICE_FILE="$APP_CONTENTS/Resources/THIRD-PARTY-NOTICES.txt"
TEST_MARKER="$APP_CONTENTS/Resources/NOT-FOR-DISTRIBUTION.txt"
FRIEND_MARKER="$APP_CONTENTS/Resources/FRIEND-TEST-UNNOTARIZED.txt"

[[ -x "$APP_BINARY" ]] || fail "main executable is missing"
[[ -x "$RUNTIME_HELPER" ]] || fail "runtime helper is missing from Contents/Helpers"
[[ -f "$RUNTIME_APP/server/index.mjs" ]] || fail "production server entry is missing"
for mainline_data in grammar/batch-01.json grammar/batch-02.json grammar/batch-03.json grammar/batch-04.json grammar/batch-05.json grammar/batch-06.json grammar/batch-07.json grammar/batch-08.json grammar/batch-09.json grammar/batch-10.json grammar/batch-11.json grammar/batch-12.json grammar/batch-13.json grammar/batch-14.json grammar/batch-15.json grammar/library-map.json grammar/topics.json grammar/topic-map.json mainline/units-grammar.json mainline/units-grammar-a2.json mainline/prompts.json; do
  [[ -f "$RUNTIME_APP/content/$mainline_data" ]] || fail "mainline runtime data is missing: $mainline_data"
done
compgen -G "$RUNTIME_APP/content/literature/*.json" >/dev/null || fail "literature texts for material questions are missing"
[[ -f "$RUNTIME_APP/dist/index.html" ]] || fail "production web entry is missing"
[[ -d "$RUNTIME_APP/node_modules" ]] || fail "production dependencies are missing"
[[ -f "$RUNTIME_APP/node_modules/@anthropic-ai/sdk/package.json" ]] || fail "the Claude SDK is missing from production dependencies"
[[ -f "$NOTICE_FILE" ]] || fail "third-party notices are missing"
[[ ! -d "$APP_CONTENTS/Resources/Web" ]] || fail "duplicate Web resource tree is still present"
RUNTIME_APP_REAL="$(/bin/realpath "$RUNTIME_APP")"
[[ ! -e "$RUNTIME_APP/node_modules/.modules.yaml" ]] || fail "pnpm builder metadata is present"
[[ ! -e "$RUNTIME_APP/node_modules/.package-map.json" ]] || fail "pnpm package map is present"
[[ ! -e "$RUNTIME_APP/node_modules/.pnpm-workspace-state-v1.json" ]] || fail "pnpm workspace metadata is present"
[[ ! -e "$RUNTIME_APP/node_modules/.bin" ]] || fail "production CLI shims are present"

if find "$RUNTIME_APP/server" -type f -name '*.test.js' -print -quit | /usr/bin/grep -q .; then
  fail "server test files are present in the release bundle"
fi
if find "$RUNTIME_APP/dist" -type f -name '*.map' -print -quit | /usr/bin/grep -q .; then
  fail "frontend source maps are present in the release bundle"
fi
if find "$APP_CONTENTS" -type f -name '.DS_Store' -print -quit | /usr/bin/grep -q .; then
  fail ".DS_Store is present in the app bundle"
fi
if [[ "$ALLOW_DEBUG_PATHS" != "1" ]]; then
  if LC_ALL=C /usr/bin/grep -a -q '/Users/' "$APP_BINARY"; then
    fail "main executable still contains an absolute developer home path"
  fi
  if LC_ALL=C /usr/bin/grep -a -q '/Volumes/' "$APP_BINARY"; then
    fail "main executable still contains an absolute build-volume path"
  fi
  if [[ -n "${HOME:-}" ]]; then
    # The self-use content library is the owner's own files (documents may record their own paths).
    BUILDER_PATH_MATCH="$(LC_ALL=C /usr/bin/grep -a -R -F -l --exclude-dir=ContentLibrary -- "$HOME/" "$APP_CONTENTS" 2>/dev/null \
      | /usr/bin/head -n 1 || true)"
    [[ -z "$BUILDER_PATH_MATCH" ]] || fail "app bundle still contains the current builder home path"
  fi
fi

while IFS= read -r -d '' link_path; do
  resolved_path="$(/bin/realpath "$link_path" 2>/dev/null)" \
    || fail "bundle contains a broken symbolic link: $link_path"
  case "$resolved_path" in
    "$RUNTIME_APP_REAL"|"$RUNTIME_APP_REAL"/*) ;;
    *) fail "bundle symbolic link escapes RuntimeApp: $link_path -> $resolved_path" ;;
  esac
done < <(find "$RUNTIME_APP" -type l -print0)

CONTENT_LIBRARY_DIR="$APP_CONTENTS/Resources/ContentLibrary"
if [[ -e "$CONTENT_LIBRARY_DIR" ]]; then
  # Private, copyrighted content: only the self-use (ad-hoc local-test) build may carry it.
  [[ "$PACKAGE_AUDIENCE" == "local-test" && "$SIGNING_MODE" == "adhoc" ]] \
    || fail "a $PACKAGE_AUDIENCE build must not carry the private content library"
  [[ -f "$TEST_MARKER" ]] && /usr/bin/grep -q '自用版·不可分发' "$TEST_MARKER" \
    || fail "the self-use build is missing its 自用版·不可分发 marker"
  [[ -f "$CONTENT_LIBRARY_DIR/manifest.json" ]] || fail "content library has no manifest.json"
  if find "$CONTENT_LIBRARY_DIR" -type l -print -quit | /usr/bin/grep -q .; then
    fail "content library contains a symbolic link"
  fi
  if find "$CONTENT_LIBRARY_DIR" -perm +222 -print -quit | /usr/bin/grep -q .; then
    fail "content library is not read-only"
  fi
  [[ "$(/usr/bin/plutil -extract contentBundled raw -o - "$APP_CONTENTS/Resources/BuildMetadata.plist" 2>/dev/null)" == "true" ]] \
    || fail "build metadata does not record the bundled content library"
fi

/usr/bin/plutil -lint "$APP_CONTENTS/Info.plist" >/dev/null
/usr/bin/codesign --verify --strict --verbose=2 "$APP_BUNDLE"
APP_SIGNING_DETAILS="$(/usr/bin/codesign -dvvv "$APP_BUNDLE" 2>&1)"

if [[ "$SIGNING_MODE" == "developer-id" ]]; then
  /usr/bin/grep -q 'flags=.*runtime' <<<"$APP_SIGNING_DETAILS" \
    || fail "Developer ID app does not have Hardened Runtime"
  APP_TEAM="$(/usr/bin/sed -n 's/^TeamIdentifier=//p' <<<"$APP_SIGNING_DETAILS" | /usr/bin/head -n 1)"
  [[ -n "$APP_TEAM" && "$APP_TEAM" != "not set" ]] || fail "Developer ID app has no TeamIdentifier"
  [[ ! -e "$TEST_MARKER" ]] || fail "Developer ID app contains the non-distribution marker"
  [[ ! -e "$FRIEND_MARKER" ]] || fail "Developer ID app contains the friend-test marker"
else
  /usr/bin/grep -q 'Signature=adhoc' <<<"$APP_SIGNING_DETAILS" \
    || fail "development app is not explicitly ad-hoc signed"
  if [[ "$PACKAGE_AUDIENCE" == "local-test" ]]; then
    [[ -f "$TEST_MARKER" ]] || fail "local test app is missing its non-distribution marker"
    [[ ! -e "$FRIEND_MARKER" ]] || fail "local test app contains the friend-test marker"
  else
    [[ -f "$FRIEND_MARKER" ]] || fail "friend test app is missing its unnotarized marker"
    [[ ! -e "$TEST_MARKER" ]] || fail "friend test app contains the local-only marker"
  fi
  APP_TEAM=""
fi

MACHO_COUNT=0
while IFS= read -r -d '' code_path; do
  if ! /usr/bin/file "$code_path" | /usr/bin/grep -q 'Mach-O'; then
    continue
  fi
  MACHO_COUNT=$((MACHO_COUNT + 1))
  /usr/bin/codesign --verify --strict --verbose=2 "$code_path" \
    || fail "invalid nested code signature: $code_path"
  CODE_DETAILS="$(/usr/bin/codesign -dvvv "$code_path" 2>&1)"
  if [[ "$SIGNING_MODE" == "developer-id" ]]; then
    CODE_TEAM="$(/usr/bin/sed -n 's/^TeamIdentifier=//p' <<<"$CODE_DETAILS" | /usr/bin/head -n 1)"
    [[ "$CODE_TEAM" == "$APP_TEAM" ]] \
      || fail "nested code does not use app TeamIdentifier: $code_path"
  else
    /usr/bin/grep -Eq 'Signature=adhoc|flags=.*adhoc' <<<"$CODE_DETAILS" \
      || fail "nested code was not explicitly ad-hoc signed: $code_path"
  fi
done < <(find "$APP_CONTENTS" -type f -print0)

[[ "$MACHO_COUNT" -ge 3 ]] || fail "unexpectedly found only $MACHO_COUNT Mach-O files"

RUNTIME_ENTITLEMENTS="$(/usr/bin/codesign -d --entitlements - "$RUNTIME_HELPER" 2>&1)"
/usr/bin/grep -q 'com.apple.security.cs.allow-jit' <<<"$RUNTIME_ENTITLEMENTS" \
  || fail "runtime helper is missing its JIT entitlement"
if /usr/bin/grep -q 'com.apple.security.get-task-allow' <<<"$RUNTIME_ENTITLEMENTS"; then
  fail "runtime helper contains the development-only get-task-allow entitlement"
fi

NODE_VERSION="$("$RUNTIME_HELPER" -p 'process.versions.node')"
NODE_MAJOR="${NODE_VERSION%%.*}"
[[ "$NODE_MAJOR" == "$EXPECTED_NODE_MAJOR" ]] \
  || fail "runtime Node major is $NODE_MAJOR; expected $EXPECTED_NODE_MAJOR"

echo "verified $MACHO_COUNT Mach-O files; signing=$SIGNING_MODE; audience=$PACKAGE_AUDIENCE; node=$NODE_VERSION"
