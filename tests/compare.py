"""Run a paired note-onset check on two versions of the original bundled score."""

import subprocess
import sys
import tempfile
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from follow import align
from piece import load
from sound import play
from transcribe import analyze


def compare(piece, source, delay, engine):
    found, duration, bpm, pedals, _ = analyze(source, engine=engine)
    remaining = found.copy()
    errors = []
    for n in piece.notes:
        target = piece.time(n.q) + delay
        choices = [v for v in remaining if v[2] == n.p and abs(v[0] - target) <= 0.05]
        if choices:
            hit = min(choices, key=lambda v: abs(v[0] - target))
            errors.append(abs(hit[0] - target) * 1000)
            remaining.remove(hit)
    print(
        source.stem,
        engine,
        "matches",
        len(errors),
        "missed",
        len(piece.notes) - len(errors),
        "extra",
        len(remaining),
        "median ms",
        round(median(errors), 2) if errors else "n/a",
        "BPM",
        bpm,
        "pedal intervals",
        len(pedals) // 2,
        flush=True,
    )
    clean = load(ROOT / "examples" / "dusk.json")
    clean.engine = engine
    report = align(clean, found, duration)
    print("aligned groups", report["matched"], "/", report["groups"], flush=True)


def main():
    with tempfile.TemporaryDirectory() as path:
        folder = Path(path)
        for delay in [0, 0.37]:
            piece = load(ROOT / "examples" / "dusk.json")
            if delay:
                piece.tempo = [
                    (0, 98),
                    (5, 105),
                    (11, 114),
                    (17, 96),
                    (20, 116),
                    (26, 109),
                    (28, 85),
                ]
                piece.pedals = [
                    (a + q, v)
                    for a in range(0, 32, 4)
                    for q, v in [(0.08, 127), (3.62, 0)]
                ]
                for n in piece.notes:
                    n.d *= 0.79
                piece.finalize()
            source = folder / "regular.wav"
            if play(piece, source) != "FluidSynth":
                raise RuntimeError(
                    "Use FluidSynth and a GM piano bank for this benchmark"
                )
            if delay:
                shifted = folder / "variable.wav"
                subprocess.run(
                    [
                        "ffmpeg",
                        "-v",
                        "error",
                        "-nostdin",
                        "-i",
                        str(source),
                        "-af",
                        "adelay=370:all=1",
                        str(shifted),
                    ],
                    check=True,
                )
                source = shifted
            for engine in ["basic", "piano"]:
                compare(piece, source, delay, engine)


if __name__ == "__main__":
    main()
