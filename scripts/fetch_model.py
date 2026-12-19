#!/usr/bin/env python3
"""Fetch the optional piano ONNX checkpoint. This command never reads user music."""

import argparse
import hashlib
import os
import tempfile
from pathlib import Path
from urllib.request import urlopen

URL = (
    "https://huggingface.co/ossia-music/piano-transcription-onnx/resolve/"
    "909c172ce0fc045c2953644aa7b9c85a7d428447/piano_transcription.onnx"
)
EXPECTED = "0e451a3dc04c4eba1b7ba980264ccaeafe45b115252d3d5892bbc5764c45356e"
SIZE = 154214202


def location():
    return Path(
        os.environ.get("STARLIGHT_PIANO_MODEL", "~/.cache/starlight-piano/piano.onnx")
    ).expanduser()


def verify(path):
    if not path.is_file() or path.stat().st_size != SIZE:
        raise ValueError(
            "Piano model missing or incomplete. See python scripts/fetch_model.py --help"
        )
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(block)
    if digest.hexdigest() != EXPECTED:
        raise ValueError("Piano model checksum mismatch. Refusing to load it.")
    return path


def fetch(path):
    if path.exists():
        return verify(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as d:
        candidate = Path(d) / "download"
        with urlopen(URL, timeout=120) as src, candidate.open("wb") as dest:
            while block := src.read(1024 * 1024):
                if dest.tell() + len(block) > SIZE:
                    raise ValueError("Unexpected download size")
                dest.write(block)
        verify(candidate)
        candidate.replace(path)
    return path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description=__doc__
        + " ~154 MB. Qiuqiang Kong et al., CC BY 4.0, ONNX conversion by Ossia. See references/piano-model.md."
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=location(),
        help="destination (default ~/.cache/starlight-piano/piano.onnx)",
    )
    args = parser.parse_args()
    print("Verified:", fetch(args.out))
