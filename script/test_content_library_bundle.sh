#!/usr/bin/env bash
# Checks the self-use content-library packaging with an invented, placeholder library in a temporary
# folder: copy, SHA256SUMS / manifest verification, read-only result, and refusal in friend-test and
# distribution modes. It never reads the real « Parcours 内容库 » and never builds an app.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUNDLE="$ROOT_DIR/script/bundle_content_library.sh"
WORK="$(mktemp -d)"
cleanup() { chmod -R u+w "$WORK" 2>/dev/null || true; rm -rf "$WORK"; }
trap cleanup EXIT

fail() { echo "content library packaging test failed: $*" >&2; exit 1; }

make_library() {
  local library="$1"
  mkdir -p "$library/textbooks/latelier-a1" "$library/magazines/cahiers/issues" "$library/edito/Édito inventé 学生用书音频" "$library/personal/资料/打印" "$library/models"
  printf '{"id":"latelier-a1","title":"Livre inventé"}\n' >"$library/textbooks/latelier-a1/manifest.json"
  printf '%%PDF-placeholder\n' >"$library/magazines/cahiers/issues/Revue inventée 2025_04.pdf"
  printf '{"schemaVersion":2,"issues":[],"counts":{}}\n' >"$library/magazines/cahiers/articles.json"
  printf 'placeholder audio\n' >"$library/edito/Édito inventé 学生用书音频/edito_b2_piste001.mp3"
  printf 'placeholder sheet\n' >"$library/personal/资料/打印/练习题.pdf"
  printf 'GGUF placeholder\n' >"$library/models/whisper-base-Q5_K_M.gguf"
  printf '# 占位内容库\n' >"$library/README.md"
  (cd "$library" && find . -type f ! -path ./README.md ! -path ./manifest.json ! -path ./SHA256SUMS | sed 's#^\./##' | LC_ALL=C sort \
    | while IFS= read -r file; do /usr/bin/shasum -a 256 "$file"; done >SHA256SUMS)
  local files bytes
  files="$(cd "$library" && find . -type f ! -path ./README.md ! -path ./SHA256SUMS ! -path ./manifest.json | wc -l | tr -d ' ')"
  bytes="$(cd "$library" && find . -type f ! -path ./README.md ! -path ./SHA256SUMS ! -path ./manifest.json -print0 | xargs -0 stat -f '%z' | awk '{s+=$1} END {print s}')"
  printf '{"contentVersion":"0.0.0-test","totals":{"files":%s,"bytes":%s}}\n' "$files" "$bytes" >"$library/manifest.json"
}

new_app() {
  local app="$WORK/$1/Parcours.app/Contents/Resources"
  mkdir -p "$app"
  printf '%s' "$app"
}

# 1. A verified copy becomes read-only and keeps every file.
LIBRARY="$WORK/library"
make_library "$LIBRARY"
SOURCE_SUMS_BEFORE="$(/usr/bin/shasum -a 256 "$LIBRARY/SHA256SUMS")"
RESOURCES="$(new_app ok)"
RESULT="$("$BUNDLE" "$LIBRARY" "$RESOURCES")"
[[ "$RESULT" == "6 "*" sha256" ]] || fail "unexpected result: $RESULT"
[[ -f "$RESOURCES/ContentLibrary/edito/Édito inventé 学生用书音频/edito_b2_piste001.mp3" ]] || fail "a file is missing from the copy"
[[ -f "$RESOURCES/ContentLibrary/README.md" && -f "$RESOURCES/ContentLibrary/SHA256SUMS" ]] || fail "library description files are missing"
if find "$RESOURCES/ContentLibrary" -perm +222 -print -quit | grep -q .; then fail "the copy is still writable"; fi
if (printf 'x' >>"$RESOURCES/ContentLibrary/textbooks/latelier-a1/manifest.json") 2>/dev/null; then fail "a bundled file accepted a write"; fi
[[ "$(/usr/bin/shasum -a 256 "$LIBRARY/SHA256SUMS")" == "$SOURCE_SUMS_BEFORE" ]] || fail "the source library changed"
[[ -w "$LIBRARY/README.md" ]] || fail "the source library lost its permissions"

# 2. Running again replaces the read-only copy.
"$BUNDLE" "$LIBRARY" "$RESOURCES" >/dev/null 2>&1 || fail "a second copy over the read-only one failed"

# 3. A changed file fails SHA256SUMS verification.
BROKEN="$WORK/broken"
cp -R "$LIBRARY" "$BROKEN"
printf 'changed\n' >"$BROKEN/textbooks/latelier-a1/manifest.json"
if "$BUNDLE" "$BROKEN" "$(new_app broken)" >/dev/null 2>&1; then fail "a changed file passed verification"; fi

# 4. A file not listed in SHA256SUMS fails.
EXTRA="$WORK/extra"
cp -R "$LIBRARY" "$EXTRA"
printf 'stray\n' >"$EXTRA/textbooks/stray.txt"
if "$BUNDLE" "$EXTRA" "$(new_app extra)" >/dev/null 2>&1; then fail "an unlisted file passed verification"; fi

# 4b. A library that is its own Git working tree still passes, and its Git files stay out of the app:
#     a .git pointer file (separate Git folder) and a .git folder both count.
for kind in file folder; do
  GITTED="$WORK/gitted-$kind"
  cp -R "$LIBRARY" "$GITTED"
  if [[ "$kind" == file ]]; then
    printf 'gitdir: /nowhere/.parcours-content.git\n' >"$GITTED/.git"
  else
    mkdir -p "$GITTED/.git/objects/ab"
    printf 'ref: refs/heads/main\n' >"$GITTED/.git/HEAD"
    printf 'blob\n' >"$GITTED/.git/objects/ab/cdef"
  fi
  printf '.DS_Store\nmodels/*.gguf\n' >"$GITTED/.gitignore"
  printf '*.mp3 filter=lfs diff=lfs merge=lfs -text\n' >"$GITTED/.gitattributes"
  GIT_RESOURCES="$(new_app "gitted-$kind")"
  RESULT="$("$BUNDLE" "$GITTED" "$GIT_RESOURCES" 2>"$WORK/gitted.log")" || fail "a library with a .git $kind failed: $(cat "$WORK/gitted.log")"
  [[ "$RESULT" == "6 "*" sha256" ]] || fail "unexpected result with a .git $kind: $RESULT"
  for name in .git .gitignore .gitattributes; do
    [[ ! -e "$GIT_RESOURCES/ContentLibrary/$name" ]] || fail "$name (.git $kind) was copied into the app"
  done
  # Another extra file next to the Git files still fails.
  printf 'stray\n' >"$GITTED/textbooks/stray.txt"
  if "$BUNDLE" "$GITTED" "$(new_app "gitted-$kind-extra")" >/dev/null 2>&1; then fail "an unlisted file passed beside a .git $kind"; fi
done

# 5. Without SHA256SUMS the manifest totals decide.
TOTALS="$WORK/totals"
cp -R "$LIBRARY" "$TOTALS"
rm "$TOTALS/SHA256SUMS"
RESULT="$("$BUNDLE" "$TOTALS" "$(new_app totals)" 2>/dev/null)"
[[ "$RESULT" == *" manifest-totals" ]] || fail "manifest-total verification did not run: $RESULT"
printf 'stray\n' >"$TOTALS/textbooks/stray.txt"
if "$BUNDLE" "$TOTALS" "$(new_app totals-wrong)" >/dev/null 2>&1; then fail "wrong manifest totals passed"; fi

# 6. Symbolic links in the source are refused.
LINKED="$WORK/linked"
cp -R "$LIBRARY" "$LINKED"
ln -s /etc/hosts "$LINKED/textbooks/link"
if "$BUNDLE" "$LINKED" "$(new_app linked)" >/dev/null 2>&1; then fail "a symbolic link was accepted"; fi

# 7. Only a bundle's Contents/Resources is a valid target.
mkdir -p "$WORK/not-an-app"
if "$BUNDLE" "$LIBRARY" "$WORK/not-an-app" >/dev/null 2>&1; then fail "wrote outside an app bundle"; fi

# 8. Friend-test and distribution builds refuse the library before building anything.
expect_refusal() {
  local label="$1"; shift
  local status=0
  # PARCOURS_NODE_MAJOR=0 makes any build that slipped past the check stop at once on the Node version.
  env PARCOURS_CONTENT_LIBRARY="$LIBRARY" PARCOURS_NODE_MAJOR=0 PARCOURS_NODE_RUNTIME=/usr/bin/false "$@" >/dev/null 2>"$WORK/refusal.log" || status=$?
  [[ "$status" == "2" ]] || fail "$label did not refuse the content library (exit $status)"
  grep -q 'PARCOURS_CONTENT_LIBRARY' "$WORK/refusal.log" || fail "$label refused for another reason: $(cat "$WORK/refusal.log")"
}
expect_refusal "friend-test build" PARCOURS_PACKAGE_AUDIENCE=friend-test "$ROOT_DIR/script/build_macos_app.sh" debug
expect_refusal "distribution build" PARCOURS_SIGNING_MODE=developer-id PARCOURS_PACKAGE_AUDIENCE=distribution "$ROOT_DIR/script/build_macos_app.sh" release
NODE_FOR_VERSION="${PARCOURS_TEST_NODE:-$(command -v node)}"
expect_refusal "friend-test DMG" PARCOURS_DISTRIBUTION=2 PARCOURS_NODE_RUNTIME="$NODE_FOR_VERSION" "$ROOT_DIR/script/package_dmg.sh"
expect_refusal "distribution DMG" PARCOURS_DISTRIBUTION=1 PARCOURS_NODE_RUNTIME="$NODE_FOR_VERSION" "$ROOT_DIR/script/package_dmg.sh"

echo "content library packaging checks passed."
