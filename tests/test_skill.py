"""Run from the Skill folder with python -m unittest discover -s tests."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

from PIL import Image
import mido

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from piece import load, write_midi
from engrave import pages, write_score
from fingering import plan
from read_sheet import prepare
from sound import play

DEMO = ROOT / "examples" / "dusk.json"


class SkillTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.out = Path(self.temp.name)
        self.song = load(DEMO)

    def test_bad_measure(self):
        data = json.loads(DEMO.read_text(encoding="utf-8"))
        data["bars"][1]["L"] = "A2:1"
        target = self.out / "bad.json"
        target.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "Bar 2, L"):
            load(target)

    def test_midi_and_tempo_map(self):
        self.song.tempo.append((8.0, 72.0))
        self.song.pedals = [(0.0, 127), (1.0, 0)]
        self.song.finalize()
        mid = self.out / "song.mid"
        write_midi(self.song, mid)
        other = load(mid)
        self.assertEqual(len(other.notes), 73)
        self.assertAlmostEqual(other.time(10), 8 * 60 / 108 + 2 * 60 / 72, places=4)
        self.assertEqual(other.fifths, -1)
        self.assertEqual({n.h for n in other.notes}, {"R", "L"})
        self.assertIn((0.0, 127), other.pedals)

    def test_split_and_zero_velocity(self):
        f = mido.MidiFile(ticks_per_beat=480)
        t = f.add_track()
        for n in [36, 64, 67, 71]:
            t.append(mido.Message("note_on", note=n, velocity=90))
        for n in [36, 64, 67, 71]:
            t.append(
                mido.Message("note_on", note=n, velocity=0, time=480 if n == 36 else 0)
            )
        mid = self.out / "both.mid"
        f.save(str(mid))
        result = load(mid)
        self.assertEqual([n.h for n in result.notes], list("LRRR"))
        self.assertEqual([n.h for n in load(mid, split=65).notes], list("LLRR"))
        self.assertTrue(all(n.d == 1 for n in result.notes))

    def test_grand_staff_roundtrip(self):
        xml = self.out / "s.musicxml"
        write_score(self.song, xml, 4)
        reloaded = load(xml)
        self.assertAlmostEqual(reloaded.duration, self.song.duration, places=4)
        self.assertEqual(
            [(n.p, n.h, n.q, n.d) for n in self.song.notes],
            [(n.p, n.h, n.q, n.d) for n in reloaded.notes],
        )
        lines = pages(self.song, xml, self.out)
        self.assertGreaterEqual(len(lines), 2)
        self.assertEqual(sum(len(row["notes"]) for row in lines), 73)
        for row in lines:
            for a, b, x, y, h in row["notes"]:
                self.assertTrue(0 <= a < b and 0 < x < 1280 and 0 < y < 230)
                self.assertTrue(
                    any(
                        n.h == h and abs(self.song.time(n.q) - a) < 0.002
                        for n in self.song.notes
                    )
                )
        with zipfile.ZipFile(self.out / "s.mxl", "w") as z:
            z.writestr(
                "META-INF/container.xml",
                '<container><rootfiles><rootfile full-path="s.musicxml"/></rootfiles></container>',
            )
            z.write(xml, "s.musicxml")
        self.assertEqual(len(load(self.out / "s.mxl").notes), 73)

    def test_wrist_and_contacts(self):
        obj = plan(self.song)
        obj.update(fps=30, frames=555)
        path = self.out / "data.json"
        path.write_text(json.dumps(obj))
        subprocess.run(
            ["node", str(ROOT / "tests" / "contacts.js"), str(path)], check=True
        )

    def test_page_prep(self):
        page = Image.new("RGB", (360, 640), "white")
        photo = self.out / "photo.png"
        page.save(photo)
        self.assertEqual(len(prepare(photo, self.out / "pages")), 1)
        import shutil

        if shutil.which("pdftoppm"):
            pdf = self.out / "score.pdf"
            page.save(pdf, save_all=True, append_images=[page])
            self.assertEqual(len(prepare(pdf, self.out / "score-pages")), 2)

    def test_audio(self):
        wav = self.out / "test.wav"
        play(self.song, wav)
        recognized = load(wav, bpm=108, threshold=0.6, engine="basic")
        self.assertAlmostEqual(recognized.duration, self.song.duration, places=3)
        self.assertGreater(len(recognized.notes), 8)
        self.assertTrue(recognized.warnings)

    @unittest.skipUnless(
        os.environ.get("VIDEO_TEST"), "set VIDEO_TEST=1 to test full encoding"
    )
    def test_video(self):
        out = self.out / "render"
        subprocess.run(
            [
                sys.executable,
                str(ROOT / "scripts" / "render.py"),
                str(DEMO),
                "--out",
                str(out),
                "--seconds",
                "1.5",
            ],
            check=True,
        )
        data = json.loads(
            subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-of",
                    "json",
                    "-show_streams",
                    str(out / "piano.mp4"),
                ]
            )
        )
        video, audio = data["streams"]
        self.assertEqual(
            (video["codec_name"], int(video["nb_frames"]), audio["codec_name"]),
            ("h264", 45, "aac"),
        )
        self.assertTrue(abs(float(video["duration"]) - float(audio["duration"])) < 0.04)


if __name__ == "__main__":
    unittest.main()
