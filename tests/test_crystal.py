"""Check poses with an original performance and a repeated black-key octave."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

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

    def test_repeated_fifth_allows_busy_thumb(self):
        for hand, pair in (("L", [5, 1]), ("R", [1, 5])):
            for low in (42, 48, 56, 58, 63):
                notes = [
                    Note(q, 0.8, p, 75, hand) for q in range(4) for p in (low, low + 7)
                ]
                d = plan(Piece(notes=notes).finalize())
                self.assertEqual([e["finger"] for e in d["events"]], pair * 4)

        # Hold a higher F with the left thumb while repeating A flat + E flat.
        notes = [Note(0, 4, 65, 75, "L")] + [
            Note(q, 0.8, p, 75, "L") for q in range(4) for p in (56, 63)
        ]
        data = plan(Piece(notes=notes).finalize())
        for e in data["events"]:
            self.assertEqual(e["finger"], {56: 5, 63: 2, 65: 1}[e["pitch"]])

    def test_written_fingering_before_heuristic(self):
        def note(name, octave, number, chord=""):
            mark = ""
            if number:
                mark = (
                    f"<notations><technical><fingering>{number}</fingering>"
                    "</technical></notations>"
                )
            return (
                f"<note>{chord}<pitch><step>{name}</step><alter>-1</alter>"
                f"<octave>{octave}</octave></pitch><duration>1</duration>"
                f"<type>quarter</type>{mark}</note>"
            )

        def read(number, *, descending=False):
            chord = note("A", 3, 5) + note("E", 4, number, "<chord/>")
            if descending:
                chord = note("E", 4, number) + note("A", 3, 5, "<chord/>")
            xml = f"""<score-partwise version="4.0">
            <part-list><score-part id="R"><part-name>Treble</part-name></score-part>
            <score-part id="L"><part-name>Bass</part-name></score-part></part-list>
            <part id="R"><measure number="1">
            <attributes><divisions>1</divisions></attributes>
            {note("A", 5, 4) * 4}</measure></part>
            <part id="L"><measure number="1">
            <attributes><divisions>1</divisions></attributes>
            {chord * 4}</measure></part></score-partwise>"""
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "marked.musicxml"
                path.write_text(xml)
                return load(path)

        piece = read(2)
        data = plan(piece)
        self.assertFalse(piece.warnings)
        for event in data["events"]:
            self.assertEqual(event["finger"], event["writtenFinger"])
            self.assertEqual(event["finger"], {56: 5, 63: 2, 80: 4}[event["pitch"]])

        descending = read(2, descending=True)
        self.assertEqual(plan(descending)["events"], data["events"])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "saved.musicxml"
            descending.written.write("musicxml", fp=str(path))
            self.assertEqual(plan(load(path))["events"], data["events"])

        def inspect(planned, duration):
            planned.update(hands="crystal", fps=60, frames=round(duration * 60))
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "timeline.json"
                path.write_text(json.dumps(planned))
                report = subprocess.check_output(
                    ["node", str(ROOT / "scripts/check-hands.js"), str(path)]
                )
                return json.loads(report)["writtenFingering"]

        self.assertEqual(inspect(data, piece.duration), {"marked": 12, "conflicts": 0})
        for event in plan(piece, infer_fingers=False)["events"]:
            self.assertNotIn("finger", event)
            self.assertNotIn("writtenFinger", event)
        partial = read(None)
        self.assertTrue(any("ambiguous" in msg for msg in partial.warnings))
        left = [e for e in plan(partial)["events"] if e["hand"] == "L"]
        self.assertEqual([e["finger"] for e in left], [5, 1] * 4)
        conflict = read(5)
        self.assertEqual(
            inspect(plan(conflict), conflict.duration), {"marked": 12, "conflicts": 4}
        )
        self.assertTrue(any("fingering conflict" in msg for msg in conflict.warnings))

    def test_reachable_held_thumb_during_wrist_shift(self):
        for hand, thumb, little, leap in (("L", 65, 56, 41), ("R", 60, 69, 84)):
            for pitch in (little, leap):
                notes = [
                    Note(0, 4, thumb, 75, hand, written_finger=1),
                    Note(1, 2, pitch, 75, hand, written_finger=5),
                ]
                self.check(Piece(notes=notes).finalize(), "held.js")

    def test_fast_leaps_move_the_palm(self):
        # An octave and a fifth in both hands every half beat also stresses framing.
        notes = [
            Note(q / 2, 0.4, p + 19 * (q % 2), 80, h)
            for q in range(12)
            for h, p in (("L", 36), ("L", 43), ("R", 72), ("R", 79))
        ]
        piece = Piece(notes=notes).finalize()
        data = plan(piece)
        data.update(hands="crystal", fps=60, frames=round(60 * piece.duration))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "timeline.json"
            path.write_text(json.dumps(data))
            report = json.loads(
                subprocess.check_output(
                    ["node", str(ROOT / "scripts/check-hands.js"), str(path)]
                )
            )
        self.assertEqual(report["clippedContactFrames"], 0)
        self.assertEqual(report["clippedAttackContacts"], 0)
        self.assertLess(report["motion"]["L"]["palmJerkRmsPxPerFrame3"], 3)
        self.assertLess(report["metacarpal"]["maxLength"], 1.0)
        self.assertFalse([i for i in report["issues"] if "metacarpal" in i[1]])
        self.assertLess(report["bones"]["maxRelativeError"], 1e-9)
        self.assertEqual(report["missing"], 0)

    def test_off_grid_leaps_and_octave_continuity(self):
        def timeline(notes):
            piece = Piece(notes=notes).finalize()
            data = plan(piece)
            data.update(
                hands="crystal",
                fps=60,
                duration=piece.duration,
                frames=round(60 * piece.duration),
            )
            return data

        cases = {
            "octaves": [
                timeline([Note(0.4, 0.7, p, 80, h) for p in (low, low + 12)])
                for h in "LR"
                for low in (48, 49)
            ],
            "leaps": [
                timeline(
                    [
                        Note(0.402 + i * 0.136, 0.116, 44 + 24 * (i % 2), 80, h)
                        for i in range(8)
                    ]
                )
                for h in "LR"
            ],
            "short": timeline(
                [
                    Note(0.402, 0.006, p, 80, h)
                    for p, h in [(48, "L"), (60, "R"), (64, "R")]
                ]
            ),
            "wide": timeline([Note(0.402, 0.7, p, 80, "L") for p in (40, 60)]),
            "ninth": timeline([Note(0.402, 0.7, p, 80, "L") for p in (48, 62)]),
            "over": timeline([Note(0.402, 0.7, p, 80, "L") for p in (49, 65)]),
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "cases.json"
            path.write_text(json.dumps(cases))
            subprocess.run(
                ["node", str(ROOT / "tests/reach.js"), str(path)], check=True
            )

    def test_thumb_web_and_reflections(self):
        # Reposition both hands between a black-key and a white-key fifth.
        notes = [
            Note(q, 0.8, p + 2 * q, 80, h)
            for q in (0, 1)
            for h, p in (("L", 56), ("L", 63), ("R", 68), ("R", 75))
        ]
        self.check(Piece(notes=notes).finalize(), "thumb-web.js")

    def test_thumb_curls_inward_on_black_fifths(self):
        notes = [
            Note(q, 0.7, p, 80, h)
            for q in range(4)
            for h, p in (("L", 56), ("L", 63), ("R", 68), ("R", 75))
        ]
        self.check(Piece(notes=notes).finalize(), "fifths.js")

    def test_repeated_black_octaves(self):
        notes = [
            Note(q, 1.5, p, 86, h)
            for q in (0, 1.5)
            for h, p in (("R", 63), ("R", 75), ("L", 42), ("L", 54))
        ]
        self.check(Piece(notes=notes).finalize())

    def test_strip_uses_absolute_time(self):
        data = plan(load(ROOT / "examples/dusk.musicxml"))
        data.update(start=4.0, fps=60, frames=120, duration=2, hands="crystal")
        with tempfile.TemporaryDirectory() as tmp:
            manifest = Path(tmp) / "timeline.json"
            manifest.write_text(json.dumps(data))
            png = Path(tmp) / "hands.png"
            cmd = [
                "node",
                str(ROOT / "scripts/check-hands.js"),
                str(manifest),
                "--strip",
                str(png),
                "5.0",
            ]
            report = json.loads(subprocess.check_output(cmd))
            self.assertEqual(report["stripTimes"], [4.8667, 5, 5.1333])
            with Image.open(png) as sheet:
                self.assertEqual(sheet.size, (1280, 966))
                self.assertNotEqual(
                    sheet.crop((0, 46, 1280, 322)).tobytes(),
                    sheet.crop((0, 368, 1280, 644)).tobytes(),
                )

            cmd[-2:] = [str(Path(tmp) / "last.png"), "5.999"]
            last = json.loads(subprocess.check_output(cmd))
            self.assertEqual(last["stripTimes"][-1], 5.9833)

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
