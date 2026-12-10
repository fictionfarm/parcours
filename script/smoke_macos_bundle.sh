#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE_APP="${1:-$ROOT_DIR/build/Parcours.app}"
TIMEOUT_SECONDS="${PARCOURS_SMOKE_TIMEOUT:-20}"

fail() {
  echo "macOS bundle smoke test failed: $*" >&2
  if [[ -n "${LOG_PATH:-}" && -f "$LOG_PATH" ]]; then
    /usr/bin/tail -n 80 "$LOG_PATH" >&2 || true
  fi
  exit 1
}

[[ -d "$SOURCE_APP" ]] || fail "app bundle does not exist: $SOURCE_APP"
[[ -x "$SOURCE_APP/Contents/MacOS/Parcours" ]] || fail "main executable is missing"

TEMP_BASE="${TMPDIR:-/tmp}"
TEMP_BASE="${TEMP_BASE%/}"
SMOKE_ROOT="$(/usr/bin/mktemp -d "$TEMP_BASE/parcours-bundle-smoke.XXXXXX")"
SMOKE_ROOT="$(/bin/realpath "$SMOKE_ROOT")"
COPIED_APP="$SMOKE_ROOT/Parcours.app"
HOME_DIR="$SMOKE_ROOT/home"
DATA_DIR="$SMOKE_ROOT/data"
TEMP_DIR="$SMOKE_ROOT/tmp"
LOG_PATH="$SMOKE_ROOT/parcours.log"
APP_PID=""
HELPER_PID=""
SPEECH_PID=""

cleanup() {
  if [[ -n "$APP_PID" ]] && /bin/kill -0 "$APP_PID" 2>/dev/null; then
    /bin/kill -TERM "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
  if [[ -n "$HELPER_PID" ]] && /bin/kill -0 "$HELPER_PID" 2>/dev/null; then
    /bin/kill -TERM "$HELPER_PID" 2>/dev/null || true
  fi
  if [[ -n "$SPEECH_PID" ]] && /bin/kill -0 "$SPEECH_PID" 2>/dev/null; then
    /bin/kill -TERM "$SPEECH_PID" 2>/dev/null || true
  fi
  # A self-use bundle carries a read-only content library.
  /bin/chmod -R u+w "$SMOKE_ROOT" 2>/dev/null || true
  /bin/rm -rf "$SMOKE_ROOT"
}
trap cleanup EXIT INT TERM

mkdir -p "$HOME_DIR" "$DATA_DIR" "$TEMP_DIR"
/usr/bin/ditto "$SOURCE_APP" "$COPIED_APP"
APP_BINARY="$COPIED_APP/Contents/MacOS/Parcours"

listening_port() {
  /usr/sbin/lsof -nP -a -p "$1" -iTCP -sTCP:LISTEN -Fn 2>/dev/null \
    | /usr/bin/sed -n 's/^n127\.0\.0\.1:\([0-9][0-9]*\)$/\1/p' \
    | /usr/bin/head -n 1
}

child_helper() {
  /usr/bin/pgrep -P "$1" -f '/Contents/Helpers/ParcoursRuntime' 2>/dev/null \
    | /usr/bin/head -n 1
}

/usr/bin/env -i \
  HOME="$HOME_DIR" \
  USER="${USER:-parcours-smoke}" \
  LOGNAME="${LOGNAME:-${USER:-parcours-smoke}}" \
  PATH="/usr/bin:/bin:/usr/sbin:/sbin" \
  TMPDIR="$TEMP_DIR/" \
  LANG="${LANG:-en_US.UTF-8}" \
  PARCOURS_DATA_DIR="$DATA_DIR" \
  "$APP_BINARY" >"$LOG_PATH" 2>&1 &
APP_PID=$!

FEATURE_PORT=""
SYNC_PORT=""
for ((attempt = 0; attempt < TIMEOUT_SECONDS * 4; attempt += 1)); do
  /bin/kill -0 "$APP_PID" 2>/dev/null || fail "copied app exited before becoming ready"
  HELPER_PID="$(child_helper "$APP_PID" || true)"
  if [[ -n "$HELPER_PID" ]]; then
    FEATURE_PORT="$(listening_port "$HELPER_PID" || true)"
  fi
  SYNC_PORT="$(listening_port "$APP_PID" || true)"
  if [[ -n "$FEATURE_PORT" && -n "$SYNC_PORT" ]]; then
    HEALTH="$(/usr/bin/curl --silent --show-error --fail --max-time 1 \
      "http://127.0.0.1:$FEATURE_PORT/api/health" 2>/dev/null || true)"
    if [[ "$HEALTH" == *'"ok":true'* && "$HEALTH" == *'"service":"parcours-local"'* ]]; then
      break
    fi
  fi
  /bin/sleep 0.25
done

[[ -n "$HELPER_PID" ]] || fail "bundled Node helper did not start"
[[ -n "$FEATURE_PORT" ]] || fail "feature service did not listen on loopback"
[[ -n "$SYNC_PORT" ]] || fail "sync service did not listen on loopback"
[[ "$FEATURE_PORT" != "$SYNC_PORT" ]] || fail "feature and sync services selected the same port"

HELPER_COMMAND="$(/bin/ps -ww -p "$HELPER_PID" -o command=)"
HELPER_EXECUTABLE="${HELPER_COMMAND%% *}"
SERVER_ENTRY="$(printf '%s\n' "$HELPER_COMMAND" | /usr/bin/awk '{print $2}')"
[[ "$(/bin/realpath "$HELPER_EXECUTABLE")" == "$(/bin/realpath "$COPIED_APP/Contents/Helpers/ParcoursRuntime")" ]] \
  || fail "helper process is not using the runtime inside the copied app"
[[ "$(/bin/realpath "$SERVER_ENTRY")" == "$(/bin/realpath "$COPIED_APP/Contents/Resources/RuntimeApp/server/index.mjs")" ]] \
  || fail "helper process is not using the server inside the copied app"
if [[ "$HELPER_COMMAND" == *"$ROOT_DIR/"* ]]; then
  fail "helper process still depends on the source checkout"
fi

HELPER_CWD="$(/usr/sbin/lsof -a -p "$HELPER_PID" -d cwd -Fn 2>/dev/null \
  | /usr/bin/sed -n 's/^n//p' | /usr/bin/head -n 1)"
[[ "$(/bin/realpath "$HELPER_CWD")" == "$(/bin/realpath "$COPIED_APP/Contents/Resources/RuntimeApp")" ]] \
  || fail "helper working directory is outside the copied app: $HELPER_CWD"

SYNC_STATUS="$(/usr/bin/curl --silent --output /dev/null --write-out '%{http_code}' \
  --max-time 2 "http://127.0.0.1:$SYNC_PORT/api/health" || true)"
[[ "$SYNC_STATUS" == "401" ]] \
  || fail "sync service did not enforce its per-run authorization token (HTTP $SYNC_STATUS)"

SPEECH_STATUS="$(/usr/bin/curl --silent --fail --max-time 5 "http://127.0.0.1:$FEATURE_PORT/api/speech/status")"
[[ "$SPEECH_STATUS" == *'"available":true'* && "$SPEECH_STATUS" == *'qwen3-tts-1.7b-fr-8bit'* ]] \
  || fail "bundled French voice is unavailable"
/usr/bin/curl --silent --show-error --fail --max-time 100 \
  -H 'Content-Type: application/json' \
  --data '{"text":"Bonjour, nous apprenons le français.","speed":1}' \
  "http://127.0.0.1:$FEATURE_PORT/api/speech/french" -o "$SMOKE_ROOT/speech.wav" \
  || fail "bundled offline French speech failed"
"$COPIED_APP/Contents/Resources/RuntimeApp/SpeechRuntime/bin/python3.12" -B -I -c \
  'import sys,wave; w=wave.open(sys.argv[1]); assert w.getframerate()==24000 and w.getnchannels()==1 and w.getnframes()>2400' \
  "$SMOKE_ROOT/speech.wav" || fail "bundled speech returned invalid audio"
SPEECH_PID="$(/usr/bin/pgrep -P "$HELPER_PID" -f '/SpeechRuntime/bin/python3.12' | /usr/bin/head -n 1)"
[[ -n "$SPEECH_PID" ]] || fail "speech did not use the bundled Python runtime"

/bin/kill -TERM "$APP_PID"
for ((attempt = 0; attempt < 40; attempt += 1)); do
  if ! /bin/kill -0 "$APP_PID" 2>/dev/null; then break; fi
  /bin/sleep 0.25
done
if /bin/kill -0 "$APP_PID" 2>/dev/null; then
  fail "copied app did not terminate"
fi
wait "$APP_PID" 2>/dev/null || true
APP_PID=""

for ((attempt = 0; attempt < 40; attempt += 1)); do
  if ! /bin/kill -0 "$HELPER_PID" 2>/dev/null; then break; fi
  /bin/sleep 0.25
done
if /bin/kill -0 "$HELPER_PID" 2>/dev/null; then
  fail "bundled Node helper survived after the app exited"
fi
HELPER_PID=""

for ((attempt = 0; attempt < 40; attempt += 1)); do
  if ! /bin/kill -0 "$SPEECH_PID" 2>/dev/null; then break; fi
  /bin/sleep 0.25
done
if /bin/kill -0 "$SPEECH_PID" 2>/dev/null; then fail "speech worker survived after the app exited"; fi
SPEECH_PID=""

echo "isolated bundle smoke passed; feature=127.0.0.1:$FEATURE_PORT; sync=127.0.0.1:$SYNC_PORT"
