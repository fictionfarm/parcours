"""Fetch only the pinned, publicly licensed assets described by the model manifest."""
import hashlib
import json
from pathlib import Path
from huggingface_hub import hf_hub_download

root = Path(__file__).resolve().parents[1]
directory = root / "models/tts/qwen3-tts-1.7b-fr"
manifest = json.loads((directory / "parcours-voice.json").read_text())
for asset in manifest["assets"]:
    target = directory / asset["path"]
    if not target.exists():
        if asset["path"] in ("reference.wav", "reference.txt"):
            raise RuntimeError("Restore the original synthetic reference from this repository.")
        hf_hub_download(
            "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit", asset["path"],
            revision=manifest["conversionRevision"], local_dir=directory, token=False,
        )
    digest = hashlib.file_digest(target.open("rb"), "sha256").hexdigest()
    if target.stat().st_size != asset["bytes"] or digest != asset["sha256"]:
        raise RuntimeError(f"Asset mismatch; preserve and replace the damaged file: {asset['path']}")
print("Pinned French speech model verified.")
