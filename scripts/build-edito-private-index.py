#!/usr/bin/env python3
"""Build a local-only Édito B2 transcript index from the learner's own PDF.

The output contains commercial textbook text and must stay under private-data/.
It is intentionally excluded from Git; the application remains usable without it,
but student-book tracks then fall back to playback-only mode.
"""

from __future__ import annotations

import argparse
import json
import re
from datetime import datetime, timezone
from pathlib import Path

import pdfplumber


TRACK_RE = re.compile(r"piste(\d{3})", re.IGNORECASE)
MARKER_RE = re.compile(
    r"(?m)^(?:(?P<printed>\d{1,2})\s+)?Page\s+(?P<page>\d+)\s*(?P<title>[^\n]*)$"
)
PRIVATE_GLYPHS_RE = re.compile(r"[\ue000-\uf8ff]")
SPEAKER_RE = re.compile(r"^[A-ZÀ-ÖØ-ÝŒÆ][^:]{0,80}:\s*")
FOOTER_RE = re.compile(
    r"^(?:Transcriptions|Documents audios|\d{3}\s+I\s+.+|.+\s+I\s+\d{3})$",
    re.IGNORECASE,
)


def audio_track_numbers(audio_dir: Path) -> list[int]:
    tracks: list[int] = []
    for path in audio_dir.iterdir():
        if not path.is_file() or path.suffix.lower() != ".mp3":
            continue
        match = TRACK_RE.search(path.name)
        if match:
            tracks.append(int(match.group(1)))
    return sorted(set(tracks))


def transcription_pages(pdf: pdfplumber.PDF) -> tuple[int, int]:
    start: int | None = None
    end: int | None = None
    for index, page in enumerate(pdf.pages):
        text = page.extract_text() or ""
        if start is None and "Transcriptions" in text and "Documents audios" in text:
            start = index
            continue
        if start is not None and "Transcriptions" in text and "Documents vidéos" in text:
            end = index
            break
    if start is None or end is None or end <= start:
        raise RuntimeError("未找到 Édito B2 的音频转录页范围。")
    return start, end


def extract_columns(pdf: pdfplumber.PDF, start: int, end: int) -> str:
    columns: list[str] = []
    for page in pdf.pages[start:end]:
        midpoint = page.width / 2
        top = 30
        bottom = page.height - 36
        for box in ((0, top, midpoint, bottom), (midpoint, top, page.width, bottom)):
            columns.append(page.crop(box).extract_text(x_tolerance=2, y_tolerance=3) or "")
    return "\n".join(columns)


def clean_transcript(raw: str) -> str:
    raw = raw.replace("\u0002", "").replace("\u00ad", "")
    raw = PRIVATE_GLYPHS_RE.sub("", raw)
    raw = re.sub(r"(?<=\w)-\n(?=\w)", "", raw)
    lines: list[str] = []
    for source_line in raw.splitlines():
        line = source_line.strip()
        if not line or FOOTER_RE.match(line):
            continue
        line = re.sub(r"\[[^\]]+\]", " ", line).strip()
        line = SPEAKER_RE.sub("", line).strip()
        if line:
            lines.append(line)
    text = " ".join(lines)
    text = re.sub(r"(?<!\w)[a-h]\.\s*", "", text)
    return re.sub(r"\s+", " ", text).strip()


def build_index(pdf_path: Path, audio_dir: Path) -> dict[str, object]:
    available_tracks = audio_track_numbers(audio_dir)
    if not available_tracks:
        raise RuntimeError("学生用书音频目录中没有可识别的 MP3。")

    with pdfplumber.open(pdf_path) as pdf:
        start, end = transcription_pages(pdf)
        extracted = extract_columns(pdf, start, end)

    markers = list(MARKER_RE.finditer(extracted))
    marker_tracks: list[int] = []
    for marker in markers:
        printed = marker.group("printed")
        marker_tracks.append(int(printed) if printed else (marker_tracks[-1] + 1 if marker_tracks else 1))
    if marker_tracks != list(range(marker_tracks[0], marker_tracks[-1] + 1)):
        raise RuntimeError("教材中的音轨编号不是连续序列，停止生成索引。")
    if not set(available_tracks).issubset(marker_tracks):
        raise RuntimeError("音频目录包含教材转录区中不存在的音轨编号。")

    tracks: list[dict[str, object]] = []
    for index, (track_number, marker) in enumerate(zip(marker_tracks, markers, strict=True)):
        next_start = markers[index + 1].start() if index + 1 < len(markers) else len(extracted)
        title = marker.group("title").strip(" ,，–—-")
        raw_body = extracted[marker.end():next_start]
        if title.endswith("L’Exil vaut le") and raw_body.lstrip().startswith("voyage"):
            title = f"{title} voyage"
            raw_body = raw_body.lstrip()[len("voyage"):]
        transcript = clean_transcript(raw_body)
        if len(transcript) < 20:
            raise RuntimeError(f"音轨 {track_number:03d} 的转录过短。")
        tracks.append(
            {
                "trackNumber": track_number,
                "page": int(marker.group("page")),
                "title": title or f"音轨 {track_number:03d}",
                "transcript": transcript,
            }
        )

    return {
        "schemaVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "source": {
            "title": "Édito B2, 4e édition (2022) 学生用书",
            "pdfFileName": pdf_path.name,
            "audioFolderName": audio_dir.name,
            "audioTrackNumbers": available_tracks,
            "missingAudioTrackNumbers": sorted(set(marker_tracks) - set(available_tracks)),
            "copyrightBoundary": "local-private-index-only",
        },
        "tracks": tracks,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdf", required=True, type=Path)
    parser.add_argument("--audio-dir", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()

    payload = build_index(args.pdf.expanduser().resolve(), args.audio_dir.expanduser().resolve())
    output = args.output.expanduser().resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"已生成 {len(payload['tracks'])} 条本地转录：{output}")


if __name__ == "__main__":
    main()
