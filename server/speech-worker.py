"""Offline French speech worker. The host supplies one fixed model directory."""
import base64
import contextlib
import io
import json
import os
from pathlib import Path
import signal
import sys
import threading
import time
import wave


def watch_parent(parent):
    while True:
        time.sleep(0.5)
        if os.getppid() != parent:
            os.kill(os.getpid(), signal.SIGTERM)


threading.Thread(target=watch_parent, args=(os.getppid(),), daemon=True).start()
model_dir = Path(sys.argv[1]).resolve()
config = json.loads((model_dir / "parcours-voice.json").read_text())
# Library diagnostics must never share the JSON protocol stream.
with contextlib.redirect_stdout(sys.stderr):
    import mlx.core as mx
    import numpy as np
    from mlx_audio.tts.utils import load_model

    model = load_model(str(model_dir))
reference_text = (model_dir / "reference.txt").read_text().strip()


def generate(text, speed):
    mx.random.seed(config["seed"])
    budget = max(128, min(2000, len(text) * 4))
    chunks = list(model.generate(
        text=text, ref_audio=str(model_dir / "reference.wav"),
        ref_text=reference_text, lang_code="French",
        temperature=config["temperature"], max_tokens=budget, verbose=False,
    ))
    if not chunks:
        raise ValueError("empty")
    samples = np.concatenate([np.asarray(chunk.audio) for chunk in chunks])
    sample_rate = chunks[0].sample_rate
    # A full decoding budget is not a completed utterance. Do not play a
    # truncated or looping generation as if it were successful speech.
    if samples.size >= (budget - 1) * 1920:
        raise ValueError("incomplete")
    if sample_rate != 24000 or samples.ndim != 1 or samples.size < 2400:
        raise ValueError("invalid audio")
    if not np.isfinite(samples).all() or np.sqrt(np.mean(samples ** 2)) < 0.001:
        raise ValueError("silent audio")
    if speed != 1:
        import librosa
        samples = librosa.effects.time_stretch(samples, rate=speed)
    peak = float(np.max(np.abs(samples)))
    if peak > 0.98:
        samples = samples * (0.98 / peak)
    pcm = np.rint(np.clip(samples, -1, 1) * 32767).astype("<i2")
    output = io.BytesIO()
    with wave.open(output, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(sample_rate)
        audio.writeframes(pcm.tobytes())
    return {"wave": base64.b64encode(output.getvalue()).decode("ascii")}


for line in sys.stdin:
    request_id = None
    try:
        request = json.loads(line)
        request_id = request["id"]
        text = request["text"]
        speed = request["speed"]
        if not isinstance(text, str) or not 0 < len(text.strip()) <= 500:
            raise ValueError("invalid text")
        if not isinstance(speed, (float, int)) or not 0.7 <= speed <= 1.3:
            raise ValueError("invalid speed")
        with contextlib.redirect_stdout(sys.stderr):
            result = generate(text.strip(), speed)
        response = {"id": request_id, **result}
    except Exception:
        # Text and model exceptions can contain private reading material.
        response = {"id": request_id, "error": "本次朗读未能完整生成，请重试或分成较短的句子。"}
    print(json.dumps(response, ensure_ascii=False), flush=True)
