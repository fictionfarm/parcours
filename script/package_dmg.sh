#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="Parcours"
ARCHITECTURE="$(uname -m)"
NODE_RUNTIME_INPUT="${PARCOURS_NODE_RUNTIME:-$(command -v node || true)}"
if [[ -z "$NODE_RUNTIME_INPUT" || ! -x "$NODE_RUNTIME_INPUT" ]]; then
  echo "A Node.js runtime is required. Set PARCOURS_NODE_RUNTIME." >&2
  exit 1
fi
VERSION="$("$NODE_RUNTIME_INPUT" -p "JSON.parse(require('fs').readFileSync('$ROOT_DIR/package.json', 'utf8')).version")"
APP_BUNDLE="$ROOT_DIR/build/$APP_NAME.app"
ARTIFACT_DIR="$ROOT_DIR/artifacts"
DISTRIBUTION="${PARCOURS_DISTRIBUTION:-0}"
NOTARY_PROFILE="${PARCOURS_NOTARY_PROFILE:-}"
SIGN_IDENTITY="${PARCOURS_SIGN_IDENTITY:-}"
# Self-use build with the private content library (自用版·不可分发): only with PARCOURS_DISTRIBUTION=0.
CONTENT_LIBRARY="${PARCOURS_CONTENT_LIBRARY:-}"
VOLUME_NAME="$APP_NAME"
if [[ -n "$CONTENT_LIBRARY" && "$DISTRIBUTION" != "0" ]]; then
  echo "PARCOURS_CONTENT_LIBRARY is only for the self-use build (PARCOURS_DISTRIBUTION=0). A friend-test or distribution package must not carry private content." >&2
  exit 2
fi

case "$DISTRIBUTION" in
  0)
    SIGNING_MODE="adhoc"
    PACKAGE_AUDIENCE="local-test"
    ARTIFACT_BASENAME="$APP_NAME-$VERSION-$ARCHITECTURE-adhoc-test"
    if [[ -n "$CONTENT_LIBRARY" ]]; then
      ARTIFACT_BASENAME="$APP_NAME-$VERSION-$ARCHITECTURE-自用版-不可分发"
      VOLUME_NAME="$APP_NAME 自用版·不可分发"
    fi
    ;;
  1)
    SIGNING_MODE="developer-id"
    PACKAGE_AUDIENCE="distribution"
    ARTIFACT_BASENAME="$APP_NAME-$VERSION-$ARCHITECTURE"
    if [[ -z "$SIGN_IDENTITY" ]]; then
      echo "Distribution requires PARCOURS_SIGN_IDENTITY." >&2
      exit 1
    fi
    if [[ -z "$NOTARY_PROFILE" ]]; then
      echo "Distribution requires PARCOURS_NOTARY_PROFILE for notarytool." >&2
      exit 1
    fi
    if [[ -n "$(git -C "$ROOT_DIR" status --porcelain --untracked-files=no)" ]]; then
      echo "Distribution requires a clean tracked worktree." >&2
      exit 1
    fi
    ;;
  2)
    SIGNING_MODE="adhoc"
    PACKAGE_AUDIENCE="friend-test"
    ARTIFACT_BASENAME="$APP_NAME-$VERSION-$ARCHITECTURE-friend-test"
    ;;
  *)
    echo "PARCOURS_DISTRIBUTION must be 0 (local test), 1 (notarized release), or 2 (unnotarized friend test)." >&2
    exit 2
    ;;
esac

mkdir -p "$ARTIFACT_DIR"
STAGING_DIR="$(mktemp -d)"
# The self-use copy of the content library is read-only; make it removable first.
cleanup_staging() { chmod -R u+w "$STAGING_DIR" 2>/dev/null || true; rm -rf "$STAGING_DIR"; }
trap cleanup_staging EXIT

DMG_CONTENT="$STAGING_DIR/dmg"
DMG_WORK_PATH="$STAGING_DIR/$ARTIFACT_BASENAME.dmg"
DMG_PATH="$ARTIFACT_DIR/$ARTIFACT_BASENAME.dmg"
MANIFEST_PATH="$ARTIFACT_DIR/$ARTIFACT_BASENAME.manifest.json"
APP_NOTARY_STATUS="not-submitted"
APP_NOTARY_ID=""
DMG_NOTARY_STATUS="not-submitted"
DMG_NOTARY_ID=""
ISOLATED_SMOKE_STATUS="not-run"
MOUNTED_DMG_SMOKE_STATUS="not-run"

submit_notary() {
  local artifact_path="$1"
  local result_path="$2"
  /usr/bin/xcrun notarytool submit \
    "$artifact_path" \
    --keychain-profile "$NOTARY_PROFILE" \
    --wait \
    --output-format json \
    >"$result_path"
  /bin/cat "$result_path"
  NOTARY_STATUS="$(/usr/bin/plutil -extract status raw -o - "$result_path")"
  NOTARY_ID="$(/usr/bin/plutil -extract id raw -o - "$result_path")"
  if [[ "$NOTARY_STATUS" != "Accepted" ]]; then
    echo "Notarization was not accepted (id=$NOTARY_ID, status=$NOTARY_STATUS)." >&2
    exit 1
  fi
}

if /usr/bin/pgrep -x "$APP_NAME" >/dev/null 2>&1; then
  echo "请先在 Parcours 中正常退出并完成学习档案保存，再制作安装包。打包不会强制结束正在运行的 App。" >&2
  exit 1
fi
PARCOURS_SIGNING_MODE="$SIGNING_MODE" \
PARCOURS_PACKAGE_AUDIENCE="$PACKAGE_AUDIENCE" \
  "$ROOT_DIR/script/build_macos_app.sh" release >/dev/null

PARCOURS_NODE_MAJOR="${PARCOURS_NODE_MAJOR:-22}" \
  "$ROOT_DIR/script/verify_macos_bundle.sh" "$APP_BUNDLE" "$SIGNING_MODE" "$PACKAGE_AUDIENCE"

if [[ "$DISTRIBUTION" == "1" || "$DISTRIBUTION" == "2" ]]; then
  "$ROOT_DIR/script/smoke_macos_bundle.sh" "$APP_BUNDLE"
  ISOLATED_SMOKE_STATUS="passed"
fi

if [[ "$DISTRIBUTION" == "1" ]]; then
  APP_ZIP="$STAGING_DIR/$APP_NAME-app-notary.zip"
  /usr/bin/ditto -c -k --keepParent "$APP_BUNDLE" "$APP_ZIP"
  submit_notary "$APP_ZIP" "$STAGING_DIR/app-notary.json"
  APP_NOTARY_STATUS="$NOTARY_STATUS"
  APP_NOTARY_ID="$NOTARY_ID"
  /usr/bin/xcrun stapler staple "$APP_BUNDLE"
  /usr/bin/xcrun stapler validate "$APP_BUNDLE"
  "$ROOT_DIR/script/verify_macos_bundle.sh" "$APP_BUNDLE" developer-id distribution
fi

mkdir -p "$DMG_CONTENT"
/usr/bin/ditto "$APP_BUNDLE" "$DMG_CONTENT/$APP_NAME.app"
ln -s /Applications "$DMG_CONTENT/Applications"
if [[ -n "$CONTENT_LIBRARY" ]]; then
  printf '%s\n' \
    'Parcours 自用版·不可分发' \
    '' \
    '这个安装包内含私人版权内容（教材、考试、杂志、音频和个人资料），只供本人在自己的 Mac 上安装。' \
    '不得发给任何人，也不得上传到公开位置。学习记录不在安装包里，换机时用 App 里的导出和导入搬。' \
    '' \
    'This disk image is an ad-hoc self-use package with private, copyrighted content.' \
    'It is not notarized and must not be sent to other users.' \
    >"$DMG_CONTENT/NOT-FOR-DISTRIBUTION.txt"
elif [[ "$DISTRIBUTION" == "0" ]]; then
  printf '%s\n' \
    'This disk image is an ad-hoc development test package.' \
    'It is not notarized and must not be sent to other users.' \
    >"$DMG_CONTENT/NOT-FOR-DISTRIBUTION.txt"
elif [[ "$DISTRIBUTION" == "2" ]]; then
  printf '%s\n' \
    'Parcours 朋友试用包（未公证）' \
    '' \
    '系统要求：Apple Silicon Mac，macOS 14 或更高版本。' \
    '安装：把 Parcours 拖到 Applications，然后按住 Control 点击 Parcours，选择“打开”，再次确认“打开”。' \
    '请勿关闭 Gatekeeper，也不需要运行任何终端命令。' \
    '' \
    '核心学习、练习、词汇、错题、写作和备份均保存在这台 Mac。' \
    'Codex、在线资料与 RFI 播客都是可选联网增强；本地学习不需要 API Key。Codex 使用已登录的 ChatGPT 订阅，模型固定为 GPT-6 Astra，推理强度在 App 设置中选择。' \
    '' \
    '此包使用 ad-hoc 签名且未经过 Apple 公证，仅适合已知朋友的小范围试用，不是公开发布版本。' \
    >"$DMG_CONTENT/安装说明.txt"
fi

/usr/sbin/diskutil image create from \
  --volumeName "$VOLUME_NAME" \
  --format UDZO \
  "$DMG_CONTENT" \
  "$DMG_WORK_PATH" >/dev/null
/usr/bin/hdiutil verify "$DMG_WORK_PATH" >/dev/null

if [[ "$DISTRIBUTION" == "1" ]]; then
  /usr/bin/codesign --force --timestamp --sign "$SIGN_IDENTITY" "$DMG_WORK_PATH"
  /usr/bin/codesign --verify --verbose=4 "$DMG_WORK_PATH"
  submit_notary "$DMG_WORK_PATH" "$STAGING_DIR/dmg-notary.json"
  DMG_NOTARY_STATUS="$NOTARY_STATUS"
  DMG_NOTARY_ID="$NOTARY_ID"
  /usr/bin/xcrun stapler staple "$DMG_WORK_PATH"
  /usr/bin/xcrun stapler validate "$DMG_WORK_PATH"
  /usr/bin/codesign --verify --verbose=4 "$DMG_WORK_PATH"
fi

/usr/bin/ditto "$DMG_WORK_PATH" "$DMG_PATH"
/usr/bin/hdiutil verify "$DMG_PATH" >/dev/null
if [[ "$DISTRIBUTION" == "1" || "$DISTRIBUTION" == "2" ]]; then
  "$ROOT_DIR/script/smoke_macos_dmg.sh" "$DMG_PATH"
  MOUNTED_DMG_SMOKE_STATUS="passed"
fi

BUILD_METADATA="$APP_BUNDLE/Contents/Resources/BuildMetadata.plist"
GIT_COMMIT="$(/usr/bin/plutil -extract commit raw -o - "$BUILD_METADATA")"
GIT_DIRTY="$(/usr/bin/plutil -extract trackedWorktreeDirty raw -o - "$BUILD_METADATA")"
NODE_VERSION="$(/usr/bin/plutil -extract nodeVersion raw -o - "$BUILD_METADATA")"
NODE_SOURCE_SHA256="$(/usr/bin/plutil -extract nodeSourceSHA256 raw -o - "$BUILD_METADATA")"
NODE_SIGNED_SHA256="$(/usr/bin/shasum -a 256 "$APP_BUNDLE/Contents/Helpers/ParcoursRuntime" | /usr/bin/awk '{print $1}')"
APP_MAIN_SHA256="$(/usr/bin/shasum -a 256 "$APP_BUNDLE/Contents/MacOS/$APP_NAME" | /usr/bin/awk '{print $1}')"
DMG_SHA256="$(/usr/bin/shasum -a 256 "$DMG_PATH" | /usr/bin/awk '{print $1}')"
APP_SIGNING_DETAILS="$(/usr/bin/codesign -dvvv "$APP_BUNDLE" 2>&1)"
APP_TEAM="$(/usr/bin/sed -n 's/^TeamIdentifier=//p' <<<"$APP_SIGNING_DETAILS" | /usr/bin/head -n 1)"
APP_AUTHORITY="$(/usr/bin/sed -n 's/^Authority=//p' <<<"$APP_SIGNING_DETAILS" | /usr/bin/head -n 1)"
BUILT_AT="$(/bin/date -u '+%Y-%m-%dT%H:%M:%SZ')"

if [[ "$DISTRIBUTION" == "1" ]]; then
  DISTRIBUTION_READY=true
  FRIEND_TEST_READY=false
  GATEKEEPER_OVERRIDE_REQUIRED=false
  HARDENED_RUNTIME=true
  STAPLED=true
elif [[ "$DISTRIBUTION" == "2" ]]; then
  DISTRIBUTION_READY=false
  FRIEND_TEST_READY=true
  GATEKEEPER_OVERRIDE_REQUIRED=true
  HARDENED_RUNTIME=false
  STAPLED=false
  APP_AUTHORITY="adhoc"
else
  DISTRIBUTION_READY=false
  FRIEND_TEST_READY=false
  GATEKEEPER_OVERRIDE_REQUIRED=true
  HARDENED_RUNTIME=false
  STAPLED=false
  APP_AUTHORITY="adhoc"
fi

rm -f "$MANIFEST_PATH"
/usr/bin/plutil -create xml1 "$MANIFEST_PATH"
/usr/bin/plutil -insert schemaVersion -integer 2 "$MANIFEST_PATH"
/usr/bin/plutil -insert product -string "$APP_NAME" "$MANIFEST_PATH"
/usr/bin/plutil -insert version -string "$VERSION" "$MANIFEST_PATH"
/usr/bin/plutil -insert commit -string "$GIT_COMMIT" "$MANIFEST_PATH"
/usr/bin/plutil -insert trackedWorktreeDirty -bool "$GIT_DIRTY" "$MANIFEST_PATH"
/usr/bin/plutil -insert architecture -string "$ARCHITECTURE" "$MANIFEST_PATH"
/usr/bin/plutil -insert minimumMacOS -string "$(/usr/bin/plutil -extract LSMinimumSystemVersion raw -o - "$APP_BUNDLE/Contents/Info.plist")" "$MANIFEST_PATH"
/usr/bin/plutil -insert builtAt -string "$BUILT_AT" "$MANIFEST_PATH"
/usr/bin/plutil -insert nodeVersion -string "$NODE_VERSION" "$MANIFEST_PATH"
/usr/bin/plutil -insert nodeSourceSHA256 -string "$NODE_SOURCE_SHA256" "$MANIFEST_PATH"
/usr/bin/plutil -insert nodeSignedSHA256 -string "$NODE_SIGNED_SHA256" "$MANIFEST_PATH"
/usr/bin/plutil -insert appMainSHA256 -string "$APP_MAIN_SHA256" "$MANIFEST_PATH"
/usr/bin/plutil -insert artifactFile -string "$(basename "$DMG_PATH")" "$MANIFEST_PATH"
/usr/bin/plutil -insert artifactSHA256 -string "$DMG_SHA256" "$MANIFEST_PATH"
/usr/bin/plutil -insert signingMode -string "$SIGNING_MODE" "$MANIFEST_PATH"
/usr/bin/plutil -insert packageAudience -string "$PACKAGE_AUDIENCE" "$MANIFEST_PATH"
/usr/bin/plutil -insert isolatedBundleSmoke -string "$ISOLATED_SMOKE_STATUS" "$MANIFEST_PATH"
/usr/bin/plutil -insert mountedDmgSmoke -string "$MOUNTED_DMG_SMOKE_STATUS" "$MANIFEST_PATH"
/usr/bin/plutil -insert signingAuthority -string "${APP_AUTHORITY:-unknown}" "$MANIFEST_PATH"
/usr/bin/plutil -insert teamIdentifier -string "${APP_TEAM:-not set}" "$MANIFEST_PATH"
/usr/bin/plutil -insert hardenedRuntime -bool "$HARDENED_RUNTIME" "$MANIFEST_PATH"
/usr/bin/plutil -insert appNotarizationStatus -string "$APP_NOTARY_STATUS" "$MANIFEST_PATH"
/usr/bin/plutil -insert appNotarizationId -string "$APP_NOTARY_ID" "$MANIFEST_PATH"
/usr/bin/plutil -insert dmgNotarizationStatus -string "$DMG_NOTARY_STATUS" "$MANIFEST_PATH"
/usr/bin/plutil -insert dmgNotarizationId -string "$DMG_NOTARY_ID" "$MANIFEST_PATH"
/usr/bin/plutil -insert stapled -bool "$STAPLED" "$MANIFEST_PATH"
/usr/bin/plutil -insert distributionReady -bool "$DISTRIBUTION_READY" "$MANIFEST_PATH"
/usr/bin/plutil -insert friendTestReady -bool "$FRIEND_TEST_READY" "$MANIFEST_PATH"
/usr/bin/plutil -insert gatekeeperOverrideRequired -bool "$GATEKEEPER_OVERRIDE_REQUIRED" "$MANIFEST_PATH"
CONTENT_BUNDLED="$(/usr/bin/plutil -extract contentBundled raw -o - "$BUILD_METADATA" 2>/dev/null || echo false)"
if [[ -n "$CONTENT_LIBRARY" && "$CONTENT_BUNDLED" != "true" ]]; then
  echo "The app was built without its content library; refusing to label the package as the self-use build." >&2
  exit 1
fi
if [[ "$CONTENT_BUNDLED" == "true" && "$DISTRIBUTION" != "0" ]]; then
  echo "The app carries private content; it cannot become a friend-test or distribution package." >&2
  exit 1
fi
/usr/bin/plutil -insert contentBundled -bool "$CONTENT_BUNDLED" "$MANIFEST_PATH"
if [[ "$CONTENT_BUNDLED" == "true" ]]; then
  /usr/bin/plutil -insert edition -string "自用版·不可分发" "$MANIFEST_PATH"
  /usr/bin/plutil -insert volumeName -string "$VOLUME_NAME" "$MANIFEST_PATH"
  for key in contentLibraryVersion contentLibraryVerifiedBy; do
    /usr/bin/plutil -insert "$key" -string "$(/usr/bin/plutil -extract "$key" raw -o - "$BUILD_METADATA")" "$MANIFEST_PATH"
  done
  for key in contentLibraryFiles contentLibraryBytes; do
    /usr/bin/plutil -insert "$key" -integer "$(/usr/bin/plutil -extract "$key" raw -o - "$BUILD_METADATA")" "$MANIFEST_PATH"
  done
fi
/usr/bin/plutil -convert json "$MANIFEST_PATH"

if [[ -n "$CONTENT_LIBRARY" ]]; then
  echo "Created the self-use DMG with private content (自用版·不可分发). Never send it to anyone." >&2
elif [[ "$DISTRIBUTION" == "0" ]]; then
  echo "Created an ad-hoc test DMG. It is explicitly not ready for distribution." >&2
elif [[ "$DISTRIBUTION" == "2" ]]; then
  echo "Created an unnotarized friend-test DMG. Gatekeeper requires Control-click → Open." >&2
fi
echo "$DMG_PATH"
echo "$MANIFEST_PATH"
