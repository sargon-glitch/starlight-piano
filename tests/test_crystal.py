"""Check poses with an original performance and a repeated black-key octave."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from fingering import plan
from piece import Note, Piece, load


class CrystalTests(unittest.TestCase):
    def check(self, piece, script="crystal.js"):
        data = plan(piece)
        data.update(hands="crystal", fps=60, frames=round(60 * piece.duration))
        with tempfile.TemporaryDirectory() as tmp:
            manifest = Path(tmp) / "timeline.json"
            manifest.write_text(json.dumps(data))
            subprocess.run(
                ["node", str(ROOT / "tests" / script), str(manifest)], check=True
            )

    def test_seeking_and_contact_on_musicxml(self):
        self.check(load(ROOT / "examples/dusk.musicxml"))

    def test_wrist_motion_camera_and_light(self):
        self.check(load(ROOT / "examples/dusk.musicxml"), "motion.js")

    def test_repeated_black_octaves(self):
        notes = [
            Note(q, 1.5, p, 86, h)
            for q in (0, 1.5)
            for h, p in (("R", 63), ("R", 75), ("L", 42), ("L", 54))
        ]
        self.check(Piece(notes=notes).finalize())

    def test_map_and_excerpt(self):
        from note_map import bind_notes

        piece = load(ROOT / "examples/dusk.musicxml")
        rows = [
            {
                "measure": 1 + int(n.q // 4),
                "staff": 1 if n.h == "R" else 2,
                "midi": n.p,
                "onset": piece.time(n.q) + 0.25,
                "offset": piece.time(n.q + n.d) + 0.25,
                "vel": 75,
            }
            for n in piece.notes
        ]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "map.json"
            path.write_text(json.dumps({"notes": rows[::-1]}))
            self.assertEqual(
                bind_notes(piece, path, piece.duration)["matchedPitches"], 73
            )
            self.assertEqual(piece.played(piece.notes[0])[0], 0.25)
            data = plan(piece, window=(2, 4))
            self.assertLess(len(data["events"]), len(rows))
            self.assertTrue(any(e["start"] < 2 for e in data["events"]))
            self.assertTrue(any(e["start"] > 4 for e in data["events"]))
            rows[0]["midi"] = 34
            path.write_text(json.dumps({"notes": rows}))
            with self.assertRaisesRegex(ValueError, "disagree"):
                bind_notes(piece, path, piece.duration)
