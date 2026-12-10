#!/usr/bin/env bash
set -euo pipefail

CONFIGURATION="${1:-debug}"
SIGNING_MODE="${PARCOURS_SIGNING_MODE:-adhoc}"
PACKAGE_AUDIENCE="${PARCOURS_PACKAGE_AUDIENCE:-local-test}"
REQUIRED_NODE_MAJOR="${PARCOURS_NODE_MAJOR:-22}"

if [[ "$CONFIGURATION" != "debug" && "$CONFIGURATION" != "release" ]]; then
  echo "usage: $0 [debug|release]" >&2
  exit 2
fi
if [[ "$SIGNING_MODE" != "adhoc" && "$SIGNING_MODE" != "developer-id" ]]; then
  echo "PARCOURS_SIGNING_MODE must be adhoc or developer-id." >&2
  exit 2
fi
if [[ "$SIGNING_MODE" == "developer-id" && "$CONFIGURATION" != "release" ]]; then
  echo "Developer ID signing is only supported for release builds." >&2
  exit 2
fi
if [[ "$PACKAGE_AUDIENCE" != "local-test" && "$PACKAGE_AUDIENCE" != "friend-test" && "$PACKAGE_AUDIENCE" != "distribution" ]]; then
  echo "PARCOURS_PACKAGE_AUDIENCE must be local-test, friend-test, or distribution." >&2
  exit 2
fi
if [[ "$SIGNING_MODE" == "developer-id" && "$PACKAGE_AUDIENCE" != "distribution" ]]; then
  echo "Developer ID signing requires PARCOURS_PACKAGE_AUDIENCE=distribution." >&2
  exit 2
fi
if [[ "$SIGNING_MODE" == "adhoc" && "$PACKAGE_AUDIENCE" == "distribution" ]]; then
  echo "An official distribution package cannot use ad-hoc signing." >&2
  exit 2
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="Parcours"
BUNDLE_ID="com.xiu.parcours"
DISPLAY_NAME="Parcours"
# Self-use build with the private content library inside (docs/macos-distribution.md, 自用版内封).
# The library holds copyrighted material for the owner's own use: only an ad-hoc local-test build
# may carry it, never a friend-test or distribution build.
CONTENT_LIBRARY="${PARCOURS_CONTENT_LIBRARY:-}"
if [[ -n "$CONTENT_LIBRARY" ]]; then
  if [[ "$PACKAGE_AUDIENCE" != "local-test" || "$SIGNING_MODE" != "adhoc" ]]; then
    echo "PARCOURS_CONTENT_LIBRARY is only for the self-use (ad-hoc local-test) build; a friend-test or distribution build must not carry private content." >&2
    exit 2
  fi
  if [[ ! -d "$CONTENT_LIBRARY" || ! -f "$CONTENT_LIBRARY/manifest.json" ]]; then
    echo "PARCOURS_CONTENT_LIBRARY must be a content library folder with manifest.json: $CONTENT_LIBRARY" >&2
    exit 1
  fi
  DISPLAY_NAME="Parcours 自用版·不可分发"
fi
MIN_SYSTEM_VERSION="14.0"
ARCHITECTURE="$(uname -m)"
APP_BUNDLE="$ROOT_DIR/build/$APP_NAME.app"
APP_CONTENTS="$APP_BUNDLE/Contents"
APP_MACOS="$APP_CONTENTS/MacOS"
APP_HELPERS="$APP_CONTENTS/Helpers"
APP_RESOURCES="$APP_CONTENTS/Resources"
APP_BINARY="$APP_MACOS/$APP_NAME"
RUNTIME_HELPER="$APP_HELPERS/ParcoursRuntime"
RUNTIME_APP="$APP_RESOURCES/RuntimeApp"
SPEECH_RUNTIME_SOURCE="${PARCOURS_SPEECH_RUNTIME:-$ROOT_DIR/artifacts/speech-runtime/python}"
SPEECH_MODEL_SOURCE="${PARCOURS_SPEECH_MODEL_SOURCE:-$ROOT_DIR/models/tts/qwen3-tts-1.7b-fr}"
PRODUCTION_MODULES_SOURCE="${PARCOURS_PRODUCTION_MODULES_SOURCE:-}"
INFO_PLIST="$APP_CONTENTS/Info.plist"
RUNTIME_ENTITLEMENTS="$ROOT_DIR/macos/Signing/ParcoursRuntime.entitlements"
APP_ENTITLEMENTS="$ROOT_DIR/macos/Signing/ParcoursApp.entitlements"
BUILD_TMP="$(mktemp -d)"
DEPLOY_DIR="$BUILD_TMP/deploy"
NODE_RUNTIME_SOURCE="$BUILD_TMP/ParcoursRuntime"

cleanup_build() { rm -rf "$BUILD_TMP"; }
trap cleanup_build EXIT

if [[ "$PACKAGE_AUDIENCE" != "local-test" && ( -n "${PARCOURS_SPEECH_MODEL_SOURCE:-}" || -n "$PRODUCTION_MODULES_SOURCE" || -n "${PARCOURS_ICON_ICNS_SOURCE:-}" ) ]]; then
  echo "Reusing local model, icon, or production modules is only supported for a local-test bundle." >&2
  exit 2
fi

if [[ -d /Applications/Xcode-beta.app/Contents/Developer ]]; then
  export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode-beta.app/Contents/Developer}"
fi

NODE_RUNTIME_INPUT="${PARCOURS_NODE_RUNTIME:-$(command -v node || true)}"
if [[ -z "$NODE_RUNTIME_INPUT" || ! -x "$NODE_RUNTIME_INPUT" ]]; then
  echo "A Node.js runtime is required. Set PARCOURS_NODE_RUNTIME to an executable Node binary." >&2
  exit 1
fi
NODE_VERSION="$("$NODE_RUNTIME_INPUT" -p 'process.versions.node')"
NODE_MAJOR="${NODE_VERSION%%.*}"
if [[ "$NODE_MAJOR" != "$REQUIRED_NODE_MAJOR" ]]; then
  echo "Parcours packages Node.js major $REQUIRED_NODE_MAJOR; found $NODE_VERSION at $NODE_RUNTIME_INPUT." >&2
  echo "Set PARCOURS_NODE_RUNTIME to a Node.js $REQUIRED_NODE_MAJOR executable." >&2
  exit 1
fi

/bin/cp -L "$NODE_RUNTIME_INPUT" "$NODE_RUNTIME_SOURCE"
chmod +x "$NODE_RUNTIME_SOURCE"
if ! /usr/bin/file "$NODE_RUNTIME_SOURCE" | /usr/bin/grep -q "$ARCHITECTURE"; then
  echo "Node runtime does not match current architecture: $NODE_RUNTIME_INPUT" >&2
  exit 1
fi
NODE_SOURCE_SHA256="$(/usr/bin/shasum -a 256 "$NODE_RUNTIME_SOURCE" | /usr/bin/awk '{print $1}')"

export PATH="$(cd "$(dirname "$NODE_RUNTIME_INPUT")" && pwd):$PATH"
VERSION="$("$NODE_RUNTIME_INPUT" -p "JSON.parse(require('fs').readFileSync('$ROOT_DIR/package.json', 'utf8')).version")"

SIGN_IDENTITY="-"
if [[ "$SIGNING_MODE" == "developer-id" ]]; then
  SIGN_IDENTITY="${PARCOURS_SIGN_IDENTITY:-}"
  if [[ -z "$SIGN_IDENTITY" ]]; then
    echo "Developer ID release requires PARCOURS_SIGN_IDENTITY." >&2
    exit 1
  fi
  if ! /usr/bin/security find-identity -p codesigning -v | /usr/bin/grep -Fq "$SIGN_IDENTITY"; then
    echo "The requested Developer ID signing identity is not available: $SIGN_IDENTITY" >&2
    exit 1
  fi
fi

cd "$ROOT_DIR"
if [[ ! -x "$SPEECH_RUNTIME_SOURCE/bin/python3.12" ]]; then
  echo "离线语音运行时尚未准备。请先执行 script/prepare_speech_runtime.sh。" >&2
  exit 1
fi
"$NODE_RUNTIME_INPUT" "$ROOT_DIR/script/verify_speech_model.mjs" "$SPEECH_MODEL_SOURCE"
if [[ -n "$PRODUCTION_MODULES_SOURCE" ]]; then
  # The approved local-only reuse path must not ask pnpm to repair this offline
  # checkout before the existing direct build tools can run.
  "$ROOT_DIR/node_modules/.bin/tsc" -b
  "$ROOT_DIR/node_modules/.bin/vite" build
else
  pnpm build
fi
mkdir -p "$DEPLOY_DIR"
cp "$ROOT_DIR/package.json" "$ROOT_DIR/pnpm-lock.yaml" "$ROOT_DIR/pnpm-workspace.yaml" "$DEPLOY_DIR/"
if [[ -n "$PRODUCTION_MODULES_SOURCE" ]]; then
  "$NODE_RUNTIME_INPUT" - "$ROOT_DIR/package.json" "$PRODUCTION_MODULES_SOURCE" <<'NODE'
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const source = JSON.parse(readFileSync(process.argv[2], 'utf8')).dependencies
const installed = JSON.parse(readFileSync(join(process.argv[3], '..', 'package.json'), 'utf8')).dependencies
if (JSON.stringify(source) !== JSON.stringify(installed)) throw new Error('Existing production dependencies do not match this source package.')
for (const name of Object.keys(source)) readFileSync(join(process.argv[3], name, 'package.json'))
NODE
  mkdir -p "$DEPLOY_DIR/node_modules"
  rsync -a --delete "$PRODUCTION_MODULES_SOURCE/" "$DEPLOY_DIR/node_modules/"
else
  (
    cd "$DEPLOY_DIR"
    pnpm install --prod --frozen-lockfile >/dev/null
  )
fi

DEVELOPER_TOOL="swift"
if command -v xcrun >/dev/null 2>&1; then
  DEVELOPER_TOOL="xcrun swift"
fi

SWIFT_BUILD_OPTIONS=()
if [[ "${PARCOURS_SWIFT_DISABLE_SANDBOX:-0}" == "1" ]]; then
  if [[ "$PACKAGE_AUDIENCE" != "local-test" ]]; then
    echo "Disabling SwiftPM's subprocess sandbox is only supported for a local-test bundle." >&2
    exit 2
  fi
  SWIFT_BUILD_OPTIONS+=(--disable-sandbox)
fi

$DEVELOPER_TOOL build ${SWIFT_BUILD_OPTIONS[@]+"${SWIFT_BUILD_OPTIONS[@]}"} --package-path "$ROOT_DIR/macos" -c "$CONFIGURATION" --arch "$ARCHITECTURE"
BUILD_BIN_PATH="$($DEVELOPER_TOOL build ${SWIFT_BUILD_OPTIONS[@]+"${SWIFT_BUILD_OPTIONS[@]}"} --package-path "$ROOT_DIR/macos" -c "$CONFIGURATION" --arch "$ARCHITECTURE" --show-bin-path)"
BUILD_BINARY="$BUILD_BIN_PATH/$APP_NAME"

case "$APP_BUNDLE" in
  "$ROOT_DIR"/build/*.app) ;;
  *) echo "refusing to replace unexpected app path: $APP_BUNDLE" >&2; exit 1 ;;
esac

# A previous self-use build left its content library read-only; make it removable first.
if [[ -d "$APP_RESOURCES/ContentLibrary" ]]; then chmod -R u+w "$APP_RESOURCES/ContentLibrary"; fi
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_MACOS" "$APP_HELPERS" "$RUNTIME_APP/server" "$RUNTIME_APP/node_modules" "$RUNTIME_APP/dist" "$RUNTIME_APP/models/tts"
cp "$BUILD_BINARY" "$APP_BINARY"
# Vision text recognition for scanned magazine issues (signed with the other Mach-O files).
cp "$BUILD_BIN_PATH/ParcoursOCR" "$APP_HELPERS/ParcoursOCR"
chmod +x "$APP_BINARY"
if [[ "$CONFIGURATION" == "release" ]]; then
  /usr/bin/strip -S "$APP_BINARY"
  # The OCR helper carries the same debug records (source paths under the builder's home).
  /usr/bin/strip -S "$APP_HELPERS/ParcoursOCR"
fi
cp "$NODE_RUNTIME_SOURCE" "$RUNTIME_HELPER"
chmod +x "$RUNTIME_HELPER"

rsync -a --delete \
  --exclude '.DS_Store' \
  --exclude '*.test.js' \
  "$ROOT_DIR/server/" "$RUNTIME_APP/server/"
# The server imports the shared word and conjugation modules, reads the tense reference,
# and reads the public-domain literature texts to draft material questions.
mkdir -p "$RUNTIME_APP/src/learn" "$RUNTIME_APP/content/reference" "$RUNTIME_APP/content/literature"
rsync -a --delete \
  --exclude '.DS_Store' \
  --include '*.mjs' --exclude '*' \
  "$ROOT_DIR/src/learn/" "$RUNTIME_APP/src/learn/"
rsync -a --delete \
  --exclude '.DS_Store' \
  "$ROOT_DIR/content/reference/" "$RUNTIME_APP/content/reference/"
rsync -a --delete \
  --exclude '.DS_Store' \
  --include '*.json' --exclude '*' \
  "$ROOT_DIR/content/literature/" "$RUNTIME_APP/content/literature/"
bash "$ROOT_DIR/script/copy_mainline_content.sh" "$RUNTIME_APP"
rsync -a --delete \
  --exclude '.DS_Store' \
  --exclude ".cache" \
  "$SPEECH_MODEL_SOURCE/" "$RUNTIME_APP/models/tts/qwen3-tts-1.7b-fr/"
rsync -a --delete \
  --exclude '.DS_Store' \
  "$DEPLOY_DIR/node_modules/" "$RUNTIME_APP/node_modules/"
rm -rf "$RUNTIME_APP/node_modules/.bin"
rm -f \
  "$RUNTIME_APP/node_modules/.modules.yaml" \
  "$RUNTIME_APP/node_modules/.package-map.json" \
  "$RUNTIME_APP/node_modules/.pnpm-workspace-state-v1.json"
rsync -a --delete \
  --exclude '.DS_Store' \
  --exclude '*.map' \
  "$ROOT_DIR/dist/" "$RUNTIME_APP/dist/"
cp "$ROOT_DIR/package.json" "$RUNTIME_APP/package.json"
cp "$ROOT_DIR/macos/Resources/THIRD-PARTY-NOTICES.txt" "$APP_RESOURCES/THIRD-PARTY-NOTICES.txt"
rsync -a --delete --exclude '__pycache__' --exclude '*.pyc' \
  "$SPEECH_RUNTIME_SOURCE/" "$RUNTIME_APP/SpeechRuntime/"
# Target-installed console scripts contain the build interpreter's path.
# The app invokes only the relocatable Python binary, never these CLIs.
rm -rf "$RUNTIME_APP/SpeechRuntime/lib/python3.12/site-packages/bin"
cp "$ROOT_DIR/script/speech-requirements.txt" "$RUNTIME_APP/SpeechRuntime/requirements.txt"
/usr/bin/python3 "$ROOT_DIR/script/relocate_speech_runtime.py" "$RUNTIME_APP/SpeechRuntime"

find "$APP_CONTENTS" -type f -name '.DS_Store' -delete
find "$RUNTIME_APP/server" -type f -name '*.test.js' -delete
find "$RUNTIME_APP/dist" -type f -name '*.map' -delete

CONTENT_FILES=0
CONTENT_BYTES=0
CONTENT_VERIFIED_BY=""
CONTENT_VERSION=""
if [[ -n "$CONTENT_LIBRARY" ]]; then
  # Copied after the clean-up passes above (they must not touch the read-only library) and before signing,
  # so the library is sealed into the bundle signature.
  CONTENT_RESULT="$("$ROOT_DIR/script/bundle_content_library.sh" "$CONTENT_LIBRARY" "$APP_RESOURCES")"
  read -r CONTENT_FILES CONTENT_BYTES CONTENT_VERIFIED_BY <<<"$CONTENT_RESULT"
  [[ "$CONTENT_FILES" -gt 0 && -n "$CONTENT_VERIFIED_BY" ]] || { echo "The content library copy was not verified." >&2; exit 1; }
  CONTENT_VERSION="$(/usr/bin/plutil -extract contentVersion raw -o - "$APP_RESOURCES/ContentLibrary/manifest.json" 2>/dev/null || echo unknown)"
fi

if [[ -n "${PARCOURS_ICON_ICNS_SOURCE:-}" ]]; then
  if [[ ! -f "$PARCOURS_ICON_ICNS_SOURCE" ]] || ! /usr/bin/file "$PARCOURS_ICON_ICNS_SOURCE" | /usr/bin/grep -q 'Mac OS X icon'; then
    echo "Local icon must be a valid ICNS file: $PARCOURS_ICON_ICNS_SOURCE" >&2
    exit 1
  fi
  cp "$PARCOURS_ICON_ICNS_SOURCE" "$APP_RESOURCES/Parcours.icns"
else
  ICON_TMP="$BUILD_TMP/icon"
  mkdir -p "$ICON_TMP"
  # Prefer the pre-rendered transparent master: Quick Look fills transparency with white.
  if [[ -f "$ROOT_DIR/macos/Resources/AppIcon-1024.png" ]]; then
    ICON_SOURCE="$ROOT_DIR/macos/Resources/AppIcon-1024.png"
  else
    /usr/bin/qlmanage -t -s 1024 -o "$ICON_TMP" "$ROOT_DIR/macos/Resources/AppIcon.svg" >/dev/null 2>&1
    ICON_SOURCE="$(find "$ICON_TMP" -maxdepth 1 -type f -name '*.png' -print -quit)"
  fi
  if [[ -z "$ICON_SOURCE" ]]; then
    echo "failed to render app icon" >&2
    exit 1
  fi
  ICONSET="$ICON_TMP/Parcours.iconset"
  mkdir -p "$ICONSET"
  /usr/bin/sips -z 16 16 "$ICON_SOURCE" --out "$ICONSET/icon_16x16.png" >/dev/null
  /usr/bin/sips -z 32 32 "$ICON_SOURCE" --out "$ICONSET/icon_16x16@2x.png" >/dev/null
  /usr/bin/sips -z 32 32 "$ICON_SOURCE" --out "$ICONSET/icon_32x32.png" >/dev/null
  /usr/bin/sips -z 64 64 "$ICON_SOURCE" --out "$ICONSET/icon_32x32@2x.png" >/dev/null
  /usr/bin/sips -z 128 128 "$ICON_SOURCE" --out "$ICONSET/icon_128x128.png" >/dev/null
  /usr/bin/sips -z 256 256 "$ICON_SOURCE" --out "$ICONSET/icon_128x128@2x.png" >/dev/null
  /usr/bin/sips -z 256 256 "$ICON_SOURCE" --out "$ICONSET/icon_256x256.png" >/dev/null
  /usr/bin/sips -z 512 512 "$ICON_SOURCE" --out "$ICONSET/icon_256x256@2x.png" >/dev/null
  /usr/bin/sips -z 512 512 "$ICON_SOURCE" --out "$ICONSET/icon_512x512.png" >/dev/null
  cp "$ICON_SOURCE" "$ICONSET/icon_512x512@2x.png"
  /usr/bin/iconutil -c icns "$ICONSET" -o "$APP_RESOURCES/Parcours.icns"
fi

cat >"$INFO_PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>$DISPLAY_NAME</string>
  <key>CFBundleExecutable</key>
  <string>$APP_NAME</string>
  <key>CFBundleIconFile</key>
  <string>Parcours</string>
  <key>CFBundleIdentifier</key>
  <string>$BUNDLE_ID</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$DISPLAY_NAME</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>$VERSION</string>
  <key>CFBundleVersion</key>
  <string>$VERSION</string>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.education</string>
  <key>LSMinimumSystemVersion</key>
  <string>$MIN_SYSTEM_VERSION</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>口语练习时，Parcours 在这台 Mac 上录下你的声音并在本机转写。录音不会上传，30 天后自动删除。</string>
  <key>NSDownloadsFolderUsageDescription</key>
  <string>仅当你明确选择下载文件夹中的 Édito 资料时，Parcours 才会只读访问它们，用于私人学习、播放和本地转录。</string>
  <key>NSFileProviderDomainUsageDescription</key>
  <string>Parcours 需要读取你存放在 iCloud 中的法语教材和原刊，用于本机阅读、核对来源及学习。</string>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
</dict>
</plist>
PLIST

/usr/bin/plutil -lint "$INFO_PLIST" >/dev/null
/usr/bin/plutil -lint "$RUNTIME_ENTITLEMENTS" >/dev/null

if [[ "$PACKAGE_AUDIENCE" == "local-test" && -n "$CONTENT_LIBRARY" ]]; then
  printf '%s\n' \
    'Parcours 自用版·不可分发' \
    '' \
    '这个 App 内含私人版权内容（教材、考试、杂志、音频和个人资料），只供本人在自己的 Mac 上使用。' \
    '不得发给任何人，也不得上传到公开位置。' \
    '' \
    'This Parcours build uses an ad-hoc development signature and carries private, copyrighted content.' \
    'It is not notarized and must not be sent to other users.' \
    >"$APP_RESOURCES/NOT-FOR-DISTRIBUTION.txt"
elif [[ "$PACKAGE_AUDIENCE" == "local-test" ]]; then
  printf '%s\n' \
    'This Parcours build uses an ad-hoc development signature.' \
    'It is not notarized and must not be sent to other users.' \
    >"$APP_RESOURCES/NOT-FOR-DISTRIBUTION.txt"
elif [[ "$PACKAGE_AUDIENCE" == "friend-test" ]]; then
  printf '%s\n' \
    'Parcours friend test build — ad-hoc signed and not notarized.' \
    'Requires macOS 14 or later on Apple Silicon.' \
    'Install by dragging Parcours.app to Applications, then Control-click Parcours and choose Open.' \
    'Do not disable Gatekeeper. This is not a notarized public release.' \
    >"$APP_RESOURCES/FRIEND-TEST-UNNOTARIZED.txt"
fi

sign_plain_code() {
  local code_path="$1"
  if [[ "$SIGNING_MODE" == "developer-id" ]]; then
    /usr/bin/codesign --force --options runtime --timestamp --sign "$SIGN_IDENTITY" "$code_path"
  else
    /usr/bin/codesign --force --sign - "$code_path"
  fi
}

while IFS= read -r -d '' code_path; do
  if [[ "$code_path" == "$APP_BINARY" || "$code_path" == "$RUNTIME_HELPER" ]]; then
    continue
  fi
  if /usr/bin/file "$code_path" | /usr/bin/grep -q 'Mach-O'; then
    sign_plain_code "$code_path"
  fi
done < <(find "$APP_CONTENTS" -type f -print0)

if [[ "$SIGNING_MODE" == "developer-id" ]]; then
  /usr/bin/codesign \
    --force \
    --options runtime \
    --timestamp \
    --identifier "$BUNDLE_ID.runtime" \
    --entitlements "$RUNTIME_ENTITLEMENTS" \
    --sign "$SIGN_IDENTITY" \
    "$RUNTIME_HELPER"
else
  /usr/bin/codesign \
    --force \
    --identifier "$BUNDLE_ID.runtime" \
    --entitlements "$RUNTIME_ENTITLEMENTS" \
    --sign - \
    "$RUNTIME_HELPER"
fi

NODE_SIGNED_SHA256="$(/usr/bin/shasum -a 256 "$RUNTIME_HELPER" | /usr/bin/awk '{print $1}')"
BUILD_METADATA="$APP_RESOURCES/BuildMetadata.plist"
GIT_COMMIT="$(git -C "$ROOT_DIR" rev-parse HEAD)"
if [[ -n "$(git -C "$ROOT_DIR" status --porcelain --untracked-files=no)" ]]; then
  GIT_DIRTY=true
else
  GIT_DIRTY=false
fi
/usr/bin/plutil -create xml1 "$BUILD_METADATA"
/usr/bin/plutil -insert version -string "$VERSION" "$BUILD_METADATA"
/usr/bin/plutil -insert commit -string "$GIT_COMMIT" "$BUILD_METADATA"
/usr/bin/plutil -insert trackedWorktreeDirty -bool "$GIT_DIRTY" "$BUILD_METADATA"
/usr/bin/plutil -insert architecture -string "$ARCHITECTURE" "$BUILD_METADATA"
/usr/bin/plutil -insert nodeVersion -string "$NODE_VERSION" "$BUILD_METADATA"
/usr/bin/plutil -insert nodeSourceSHA256 -string "$NODE_SOURCE_SHA256" "$BUILD_METADATA"
/usr/bin/plutil -insert nodeSignedSHA256 -string "$NODE_SIGNED_SHA256" "$BUILD_METADATA"
/usr/bin/plutil -insert signingMode -string "$SIGNING_MODE" "$BUILD_METADATA"
/usr/bin/plutil -insert packageAudience -string "$PACKAGE_AUDIENCE" "$BUILD_METADATA"
/usr/bin/plutil -insert contentBundled -bool "$([[ -n "$CONTENT_LIBRARY" ]] && echo true || echo false)" "$BUILD_METADATA"
if [[ -n "$CONTENT_LIBRARY" ]]; then
  /usr/bin/plutil -insert contentLibraryVersion -string "$CONTENT_VERSION" "$BUILD_METADATA"
  /usr/bin/plutil -insert contentLibraryFiles -integer "$CONTENT_FILES" "$BUILD_METADATA"
  /usr/bin/plutil -insert contentLibraryBytes -integer "$CONTENT_BYTES" "$BUILD_METADATA"
  /usr/bin/plutil -insert contentLibraryVerifiedBy -string "$CONTENT_VERIFIED_BY" "$BUILD_METADATA"
fi
/usr/bin/plutil -insert localResourcesReused -bool "$([[ -n "${PARCOURS_SPEECH_MODEL_SOURCE:-}" || -n "$PRODUCTION_MODULES_SOURCE" || -n "${PARCOURS_ICON_ICNS_SOURCE:-}" ]] && echo true || echo false)" "$BUILD_METADATA"

sign_plain_code "$APP_BINARY"
if [[ "$SIGNING_MODE" == "developer-id" ]]; then
  /usr/bin/codesign --force --options runtime --timestamp --entitlements "$APP_ENTITLEMENTS" --sign "$SIGN_IDENTITY" "$APP_BUNDLE"
else
  /usr/bin/codesign --force --entitlements "$APP_ENTITLEMENTS" --sign - "$APP_BUNDLE"
fi

if [[ "$CONFIGURATION" == "debug" ]]; then
  PARCOURS_ALLOW_DEBUG_PATHS=1 PARCOURS_NODE_MAJOR="$REQUIRED_NODE_MAJOR" \
    "$ROOT_DIR/script/verify_macos_bundle.sh" "$APP_BUNDLE" "$SIGNING_MODE" "$PACKAGE_AUDIENCE"
else
  PARCOURS_NODE_MAJOR="$REQUIRED_NODE_MAJOR" \
    "$ROOT_DIR/script/verify_macos_bundle.sh" "$APP_BUNDLE" "$SIGNING_MODE" "$PACKAGE_AUDIENCE"
fi

if [[ -n "$CONTENT_LIBRARY" ]]; then
  echo "Built the self-use app with the private content library (自用版·不可分发). Never send it to anyone." >&2
elif [[ "$PACKAGE_AUDIENCE" == "local-test" ]]; then
  echo "Built an ad-hoc, non-notarized test app. Do not distribute it." >&2
elif [[ "$PACKAGE_AUDIENCE" == "friend-test" ]]; then
  echo "Built an unnotarized friend-test app. Gatekeeper requires Control-click → Open." >&2
fi
echo "$APP_BUNDLE"
