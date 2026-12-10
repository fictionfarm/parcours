#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-run}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="Parcours"
APP_BUNDLE="$ROOT_DIR/build/$APP_NAME.app"
APP_BINARY="$APP_BUNDLE/Contents/MacOS/$APP_NAME"
BUNDLE_ID="com.xiu.parcours"

pkill -x "$APP_NAME" >/dev/null 2>&1 || true
"$ROOT_DIR/script/build_macos_app.sh" debug >/dev/null

open_app() {
  /usr/bin/open -n "$APP_BUNDLE"
}

listening_port() {
  /usr/sbin/lsof -nP -a -p "$1" -iTCP -sTCP:LISTEN -Fn 2>/dev/null \
    | /usr/bin/sed -n 's/^n127\.0\.0\.1:\([0-9][0-9]*\)$/\1/p' \
    | /usr/bin/head -n 1
}

case "$MODE" in
  run)
    open_app
    ;;
  --debug|debug)
    lldb -- "$APP_BINARY"
    ;;
  --logs|logs)
    open_app
    /usr/bin/log stream --info --style compact --predicate "process == \"$APP_NAME\""
    ;;
  --telemetry|telemetry)
    open_app
    /usr/bin/log stream --info --style compact --predicate "subsystem == \"$BUNDLE_ID\" OR process == \"$APP_NAME\""
    ;;
  --verify|verify)
    open_app
    for _ in {1..40}; do
      APP_PID="$(/usr/bin/pgrep -x "$APP_NAME" | /usr/bin/tail -n 1 || true)"
      if [[ -n "$APP_PID" ]]; then
        HELPER_PID="$(/usr/bin/pgrep -P "$APP_PID" -f '/Contents/Helpers/ParcoursRuntime' \
          | /usr/bin/head -n 1 || true)"
        SYNC_PORT="$(listening_port "$APP_PID" || true)"
        FEATURE_PORT=""
        if [[ -n "$HELPER_PID" ]]; then
          FEATURE_PORT="$(listening_port "$HELPER_PID" || true)"
        fi
        if [[ -n "$SYNC_PORT" && -n "$FEATURE_PORT" ]]; then
          FEATURE_STATUS="$(/usr/bin/curl --silent --output /dev/null --write-out '%{http_code}' \
            --max-time 1 "http://127.0.0.1:$FEATURE_PORT/api/health" || true)"
          SYNC_STATUS="$(/usr/bin/curl --silent --output /dev/null --write-out '%{http_code}' \
            --max-time 1 "http://127.0.0.1:$SYNC_PORT/api/health" || true)"
          if [[ "$FEATURE_STATUS" == "200" && "$SYNC_STATUS" == "401" ]]; then
            echo "$APP_NAME is running; feature=127.0.0.1:$FEATURE_PORT; sync=127.0.0.1:$SYNC_PORT."
            exit 0
          fi
        fi
      fi
      sleep 0.5
    done
    echo "$APP_NAME did not make both local services healthy within 20 seconds." >&2
    exit 1
    ;;
  --build-only|build)
    echo "$APP_BUNDLE"
    ;;
  *)
    echo "usage: $0 [run|--debug|--logs|--telemetry|--verify|--build-only]" >&2
    exit 2
    ;;
esac
