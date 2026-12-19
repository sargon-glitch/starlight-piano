"""Keep original hand footage tied to its own soundtrack."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from footage import inspect_video, filter_args
from piece import load
from fingering import plan

DEMO = ROOT / "examples/dusk.mp4"


class KeyboardVideoTests(unittest.TestCase):
    def test_source_details(self):
        clip = inspect_video(DEMO, "0:444:1280:276", 0)
        self.assertEqual(clip["sourceSize"], [1280, 720])
        self.assertNotIn(
            "finger",
            plan(load(ROOT / "examples/dusk.json"), infer_fingers=False)["events"][0],
        )
        self.assertIn("scale=1920:414", filter_args(clip, 1920, 1080, 30, 3)[3])
        with self.assertRaisesRegex(ValueError, "shorter"):
            filter_args(clip, 1280, 720, 30, 55)

    def test_bad_region(self):
        for crop in [
            "0:0:0:12",
            "3:0:100:100",
            "0:-4:1280:720",
            "0:0:1920:1080",
            "unknown",
        ]:
            with self.assertRaises(ValueError):
                inspect_video(DEMO, crop, 0)
        with self.assertRaisesRegex(ValueError, "perspective"):
            inspect_video(DEMO, "0:0:1280:720", float("nan"))

    @unittest.skipUnless(
        os.environ.get("VIDEO_TEST"), "set VIDEO_TEST=1 for actual encoding"
    )
    def test_source_render(self):
        with tempfile.TemporaryDirectory() as folder:
            dst = Path(folder) / "out"
            subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "scripts/render.py"),
                    str(ROOT / "examples/dusk.json"),
                    "--recording",
                    str(DEMO),
                    "--keyboard-crop",
                    "0:444:1280:276",
                    "--seconds",
                    "0.6",
                    "--out",
                    str(dst),
                ],
                check=True,
            )
            data = json.loads((dst / "timeline.json").read_text())
            self.assertEqual(data["keyboardSource"]["mode"], "source")
            self.assertNotIn("wrists", data)

            def pixels(path):
                raw = subprocess.check_output(
                    [
                        "ffmpeg",
                        "-v",
                        "error",
                        "-i",
                        str(path),
                        "-vf",
                        "crop=1280:276:0:444,scale=256:56",
                        "-frames:v",
                        "18",
                        "-pix_fmt",
                        "gray",
                        "-f",
                        "rawvideo",
                        "-",
                    ]
                )
                return (
                    np.frombuffer(raw, dtype=np.uint8)
                    .astype(float)
                    .reshape(18, 56, 256)
                )

            self.assertLess(
                np.abs(pixels(DEMO) - pixels(dst / "piano.mp4")).mean(), 2.0
            )
