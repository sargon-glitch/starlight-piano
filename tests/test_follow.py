"""Reproducible checks for the audio clock, pedal candidates and moving view."""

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
from engrave import pages, ribbon, write_score
from fetch_model import verify
from fingering import plan
from follow import align
from piano_model import notes_from_frames, pedal_events
from piece import load, write_midi
from transcribe import pulse

DEMO = ROOT / "examples" / "dusk.json"


class FollowTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.out = Path(self.tmp.name)
        self.song = load(DEMO)

    def test_clock_io(self):
        # Different tempos in three passages and a lead-in. One chord tone
        # is deliberately delayed. One note is missing and one extra is heard.
        def clock(q):
            return 0.37 + q * 0.56 + max(0, q - 6) * 0.12 - max(0, q - 17) * 0.21

        guide = []
        for i, n in enumerate(self.song.notes):
            if i == 12:
                continue
            t = clock(n.q) + (0.028 if i == 1 else 0)
            guide.append((t, t + 0.125, n.p, 92))
        guide.append((1.72, 1.89, 100, 50))
        self.song.engine = "piano"
        metrics = align(self.song, guide, clock(32) + 0.3)
        self.assertGreater(metrics["coverage"], 0.94)
        self.assertLess(metrics["matchedPitches"], 73)
        self.assertEqual(len(metrics["fromScore"]), 1)
        self.assertEqual(metrics["fromScore"][0]["pitch"], self.song.notes[12].p)
        for q in [4, 8, 12, 16, 20, 24, 28]:
            self.assertAlmostEqual(self.song.time(q), clock(q), places=5)
            self.assertAlmostEqual(self.song.quarter(clock(q)), q, places=5)
        events = plan(self.song)["events"]
        self.assertEqual(len(events), 73)
        self.assertAlmostEqual(events[1]["start"], 0.398, places=5)
        self.assertEqual(events[1]["velocity"], 92)
        mid = self.out / "played.mid"
        write_midi(self.song, mid)
        read = load(mid)
        self.assertEqual(len(read.notes), len(events))
        for e in events:
            self.assertLess(
                min(
                    abs(e["start"] - read.time(n.q))
                    for n in read.notes
                    if n.p == e["pitch"]
                ),
                0.001,
            )

    def test_mismatch(self):
        with self.assertRaisesRegex(ValueError, "matched"):
            align(
                self.song, [(k * 0.5, k * 0.5 + 0.2, 103, 68) for k in range(30)], 18.0
            )

    def test_pulse(self):
        notes = [
            (0.11 + (q + offset) * 60 / 130, 0, 60, 80)
            for q in range(0, 64, 4)
            for offset in (0, 1, 2, 2.75, 3, 3.5)
        ]
        self.assertEqual(pulse(notes), 130)
        self.assertEqual(pulse(notes[:2], 88), 88)

    def test_note_and_pedal_heads(self):
        mat = np.zeros((150, 355), np.float32)
        k = 60 - 21
        for n in [0, 40, 90]:
            mat[n, k] = 0.92
            mat[n, k + 264] = 0.65
            mat[n : n + 25, k + 176] = 0.8
            mat[n + 25, k + 88] = 0.9
        mat[12:102, -1] = 0.93
        mat[10, -3] = 0.72
        mat[102, -2] = 0.89
        notes = notes_from_frames(mat, 1.5, 0.70)
        self.assertEqual([n[2:] for n in notes], [(60, 83)] * 3)
        self.assertAlmostEqual(notes[0][1], 0.25, places=4)
        self.assertEqual(pedal_events(mat, 1.5), [(0.10, 127), (1.02, 0)])
        self.assertEqual(pedal_events(mat * 0, 1.5), [])
        with self.assertRaisesRegex(ValueError, "No piano"):
            notes_from_frames(mat * 0, 1.5, 0.7)

    def test_rolled_chord_timing(self):
        # Same hand, same notation grid slot, distinct performed times and releases.
        n = next(n for n in self.song.notes if n.q == 4 and n.p == 70)
        n.q += 0.058
        n.d = 0.46
        self.song.finalize()
        xml = self.out / "score.musicxml"
        write_score(self.song, xml, 4)
        rows = pages(self.song, xml, self.out)
        strip = ribbon(self.song, xml, self.out)
        self.assertGreater(len(strip["tiles"]), 1)
        self.assertEqual(len(strip["notes"]), len(self.song.notes))
        actual = next(x for x in strip["notes"] if x[5] == 70 and x[0] < 3)
        self.assertAlmostEqual(actual[0], self.song.time(n.q), places=5)
        self.assertAlmostEqual(actual[1], self.song.time(n.q + n.d), places=5)
        self.assertTrue(
            any(
                abs(x[0] - actual[0]) < 0.0001 and x[4] == "R"
                for row in rows
                for x in row["notes"]
            )
        )
        d = plan(self.song)
        d.update(
            view="floating",
            duration=self.song.duration,
            fps=30,
            ribbon=strip,
            pages=rows,
        )
        manifest = self.out / "timeline.json"
        manifest.write_text(json.dumps(d))
        subprocess.run(
            ["node", str(ROOT / "tests" / "camera.js"), str(manifest)], check=True
        )
        subprocess.run(
            ["node", str(ROOT / "scripts" / "stage.js"), str(manifest), "1280", "150"],
            check=True,
        )
        self.assertGreater((self.out / "frame-150.png").stat().st_size, 10000)

    def test_bad_checkpoint(self):
        file = self.out / "piano.onnx"
        file.write_bytes(b"not a model")
        with self.assertRaisesRegex(ValueError, "incomplete"):
            verify(file)

    @unittest.skipUnless(
        os.environ.get("PIANO_TEST"), "set PIANO_TEST=1 and install optional checkpoint"
    )
    def test_full_model(self):
        from fetch_model import location
        from sound import play
        from transcribe import analyze

        src = self.out / "recording.wav"
        play(self.song, src)
        notes, length, bpm, pedals, engine = analyze(
            src, engine="piano", model=location()
        )
        self.assertEqual(engine, "piano")
        self.assertGreater(len(notes), 10)
        self.assertAlmostEqual(length, self.song.duration, places=3)
        self.assertTrue(53 <= bpm <= 186)
        self.assertTrue(all(0 <= t <= length and v in (0, 127) for t, v in pedals))
