#!/usr/bin/env python3
"""Prepare ordered pages for visual transcription or run a local Audiveris executable."""

import argparse
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageOps


def prepare(source, out, omr=None):
    if not source.is_file():
        raise FileNotFoundError(source)
    if out.exists() and any(out.iterdir()):
        raise ValueError("Use a new folder to keep pages of different scores separate")
    out.mkdir(parents=True, exist_ok=True)
    if omr:
        program = shutil.which(omr)
        if program is None:
            raise RuntimeError(
                "Audiveris not installed. Run without --audiveris for visual reading."
            )
        subprocess.run(
            [program, "-batch", "-export", "-output", str(out), "--", str(source)],
            check=True,
        )
        files = sorted(
            p for p in out.rglob("*") if p.suffix.lower() in [".musicxml", ".mxl"]
        )
        if not files:
            raise ValueError(
                "No MusicXML returned. Review the Audiveris log and use visual transcription."
            )
        return files
    if source.suffix.lower() == ".pdf":
        if not shutil.which("pdftoppm"):
            raise RuntimeError("Install Poppler for PDF input or supply scans directly")
        subprocess.run(
            [
                "pdftoppm",
                "-r",
                "230",
                "-scale-to",
                "3000",
                "-png",
                str(source),
                str(out / "page"),
            ],
            check=True,
        )
        return sorted(out.glob("page-*.png"), key=lambda p: int(p.stem.split("-")[-1]))
    target = out / "page-1.png"
    with Image.open(source) as im:
        frame = ImageOps.exif_transpose(im).convert("RGBA")
        paper = Image.new("RGB", frame.size, "white")
        paper.paste(frame, mask=frame.getchannel("A"))
        paper.save(target)
    return [target]


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("--out", required=True, type=Path)
    p.add_argument(
        "--audiveris",
        nargs="?",
        const="audiveris",
        help="optional path to locally installed Audiveris",
    )
    args = p.parse_args()
    for path in prepare(args.source.resolve(), args.out.resolve(), args.audiveris):
        print(path)
