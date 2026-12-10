#!/usr/bin/env bash
# Copies the private content library into a self-use app bundle, verifies the copy, and makes it read-only.
#
#   script/bundle_content_library.sh <source library> <app Contents/Resources>
#
# The source is « Parcours 内容库 » (README.md, manifest.json, SHA256SUMS, textbooks/ exams/ …).
# Only the self-use (local-test, ad-hoc) build may carry it: the library holds copyrighted material
# for the owner's own use, so a friend-test or distribution build refuses it (build_macos_app.sh and
# package_dmg.sh check that before calling this). The source is only read, never changed.
set -euo pipefail

SOURCE="${1:?usage: bundle_content_library.sh <source library> <app Contents/Resources>}"
RESOURCES="${2:?usage: bundle_content_library.sh <source library> <app Contents/Resources>}"
TARGET="$RESOURCES/ContentLibrary"

fail() {
  echo "content library: $*" >&2
  exit 1
}

[[ -d "$SOURCE" ]] || fail "source folder does not exist: $SOURCE"
[[ -f "$SOURCE/manifest.json" ]] || fail "source has no manifest.json"
[[ -d "$RESOURCES" ]] || fail "app resources folder does not exist: $RESOURCES"
case "$(cd "$RESOURCES" && pwd)" in
  */Contents/Resources) ;;
  *) fail "refusing to write outside an app bundle's Contents/Resources: $RESOURCES" ;;
esac
SOURCE_REAL="$(cd "$SOURCE" && pwd -P)"
if find "$SOURCE_REAL" -type l -print -quit | /usr/bin/grep -q .; then
  fail "source contains symbolic links; the bundled library must hold plain files only"
fi

if [[ -e "$TARGET" ]]; then
  chmod -R u+w "$TARGET"
  rm -rf "$TARGET"
fi
mkdir -p "$TARGET"
# Plain files only, no Finder or AppleDouble metadata. Extended attributes are not copied (no -E),
# so a quarantine flag on the source does not travel into the signed bundle. The library may be its
# own Git working tree (a private backup): its top-level .git (a folder, or a pointer file when the
# repository lives elsewhere), .gitignore and .gitattributes stay out of the app.
rsync -a --exclude '.DS_Store' --exclude '._*' \
  --exclude '/.git' --exclude '/.gitignore' --exclude '/.gitattributes' "$SOURCE_REAL/" "$TARGET/"

# Files the library describes: everything except its three top-level description files and the
# top-level Git files above.
library_find() {
  (cd "$TARGET" && find . -type f ! -path './README.md' ! -path './manifest.json' ! -path './SHA256SUMS' \
    ! -path './.git' ! -path './.git/*' ! -path './.gitignore' ! -path './.gitattributes' "$@")
}
library_files() {
  library_find | LC_ALL=C sort
}

if [[ -f "$TARGET/SHA256SUMS" ]]; then
  echo "content library: verifying SHA256SUMS…" >&2
  if ! (cd "$TARGET" && /usr/bin/shasum -a 256 --check --quiet --strict SHA256SUMS >&2); then
    fail "the copy does not match SHA256SUMS"
  fi
  # Every listed file exists and matches; with as many files as distinct listed paths, nothing is extra.
  # (Counted, not compared by name: APFS looks names up regardless of Unicode normalization.)
  LISTED_COUNT="$(LC_ALL=C /usr/bin/sed -E 's/^[0-9a-f]{64} [ *]//' "$TARGET/SHA256SUMS" | LC_ALL=C sort -u | /usr/bin/wc -l | /usr/bin/tr -d ' ')"
  COPIED_COUNT="$(library_files | /usr/bin/wc -l | /usr/bin/tr -d ' ')"
  [[ "$LISTED_COUNT" == "$COPIED_COUNT" ]] || fail "SHA256SUMS lists $LISTED_COUNT files; the copy has $COPIED_COUNT"
  VERIFIED_BY="sha256"
else
  echo "content library: no SHA256SUMS; checking manifest totals instead" >&2
  VERIFIED_BY="manifest-totals"
fi

# The manifest's totals must match in both modes.
EXPECTED_FILES="$(/usr/bin/plutil -extract totals.files raw -o - "$TARGET/manifest.json" 2>/dev/null || true)"
EXPECTED_BYTES="$(/usr/bin/plutil -extract totals.bytes raw -o - "$TARGET/manifest.json" 2>/dev/null || true)"
ACTUAL_FILES="$(library_files | /usr/bin/wc -l | /usr/bin/tr -d ' ')"
ACTUAL_BYTES="$(library_find -print0 | (cd "$TARGET" && xargs -0 /usr/bin/stat -f '%z' 2>/dev/null) | /usr/bin/awk '{ sum += $1 } END { printf "%.0f", sum + 0 }')"
if [[ -n "$EXPECTED_FILES" ]]; then
  [[ "$ACTUAL_FILES" == "$EXPECTED_FILES" ]] || fail "manifest lists $EXPECTED_FILES files; the copy has $ACTUAL_FILES"
elif [[ "$VERIFIED_BY" != "sha256" ]]; then
  fail "manifest.json has no totals.files and there is no SHA256SUMS"
fi
if [[ -n "$EXPECTED_BYTES" ]]; then
  [[ "$ACTUAL_BYTES" == "$EXPECTED_BYTES" ]] || fail "manifest lists $EXPECTED_BYTES bytes; the copy has $ACTUAL_BYTES"
fi

# Read-only for everyone. The signed bundle is read-only anyway; this keeps a mistaken write from
# succeeding even in the unsigned build folder. build_macos_app.sh restores u+w before replacing it.
chmod -R a-w "$TARGET"

echo "content library: bundled $ACTUAL_FILES files, $ACTUAL_BYTES bytes, verified by $VERIFIED_BY" >&2
printf '%s %s %s\n' "$ACTUAL_FILES" "$ACTUAL_BYTES" "$VERIFIED_BY"
