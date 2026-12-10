#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SPEECH_RUNTIME="$ROOT_DIR/artifacts/speech-runtime/python"
[[ "$(uname -m)" == "arm64" ]] || { echo "French speech requires Apple Silicon." >&2; exit 1; }
command -v uv >/dev/null || { echo "Install uv before preparing the bundled speech runtime." >&2; exit 1; }
if [[ ! -x "$SPEECH_RUNTIME/bin/python3.12" ]]; then
  uv python install 3.12.13
  PYTHON_SOURCE="$(uv python find --managed-python 3.12.13)"
  PYTHON_PREFIX="$("$PYTHON_SOURCE" -I -c 'import sys; print(sys.base_prefix)')"
  mkdir -p "$(dirname "$SPEECH_RUNTIME")"
  /usr/bin/ditto "$PYTHON_PREFIX" "$SPEECH_RUNTIME"
fi
uv pip install --python "$SPEECH_RUNTIME/bin/python3.12" \
  --target "$SPEECH_RUNTIME/lib/python3.12/site-packages" \
  -r "$ROOT_DIR/script/speech-requirements.txt"
"$SPEECH_RUNTIME/bin/python3.12" -B -I -c 'import mlx.core as mx, mlx_audio, librosa; assert mx.metal.is_available()'
echo "Speech runtime ready: $SPEECH_RUNTIME"
