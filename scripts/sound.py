"""An offline FluidSynth performance with a small built-in synthesis fallback."""

import os
import wave
from pathlib import Path

import numpy as np

RATE = 44100


def sample_events(piece):
    events = []
    for n in piece.notes:
        ch = int(n.h == "L")
        events.extend(
            [
                (round(piece.time(n.q) * RATE), 2, ch, n.p, n.v),
                (round(piece.time(n.q + n.d) * RATE), 1, ch, n.p, 0),
            ]
        )
    for q, v in piece.pedals:
        for ch in range(2):
            events.append((round(piece.time(q) * RATE), 0, ch, 64, v))
    return sorted(events)


def play(piece, target, requested=None):
    candidates = [
        os.getenv("PIANO_SF2", ""),
        "/usr/share/sounds/sf2/default-GM.sf2",
        "/usr/share/sounds/sf2/FluidR3_GM.sf2",
        "/usr/share/sounds/sf2/TimGM6mb.sf2",
        "/opt/homebrew/share/soundfonts/default.sf2",
    ]
    bank = requested or next((p for p in candidates if Path(p).is_file()), None)
    count = round(piece.duration * RATE)
    with wave.open(str(target), "wb") as wav:
        wav.setparams((2, 2, RATE, 0, "NONE", "not compressed"))
        if bank:
            try:
                import fluidsynth

                synth = fluidsynth.Synth(samplerate=float(RATE), gain=0.64)
                sf = synth.sfload(str(bank))
                if sf < 0:
                    raise ValueError(f"Could not load {bank}")
                for i in (0, 1):
                    synth.program_select(i, sf, 0, 0)
            except (ImportError, OSError, ValueError, AttributeError) as exc:
                if requested:
                    raise RuntimeError(
                        "Cannot load FluidSynth or requested piano SoundFont"
                    ) from exc
                bank = None
        if not bank:
            piece.warnings.append(
                "No FluidSynth bank found. Used the built-in additive piano"
            )
            approximate(piece, wav, count)
            return "additive"
        p = 0
        active = {}
        for end, kind, ch, key, velocity in sample_events(piece) + [
            (count, 3, 0, 0, 0)
        ]:
            end = min(count, end)
            while end > p:
                k = min(end - p, RATE)
                block = synth.get_samples(k).reshape(-1, 2)
                if p + k > count - 4096:
                    fade = np.minimum(1, (count - np.arange(p, p + k)) / 4096)
                    block = (block * fade[:, None]).astype("<i2")
                wav.writeframesraw(block.tobytes())
                p += k
            if kind == 2:
                synth.noteon(ch, key, velocity)
                active[ch, key] = active.get((ch, key), 0) + 1
            if kind == 1:
                active[ch, key] = active.get((ch, key), 1) - 1
                if active[ch, key] == 0:
                    synth.noteoff(ch, key)
            if kind == 0:
                synth.cc(ch, 64, velocity)
        synth.delete()
    return "FluidSynth"


def approximate(piece, wav, count):
    # Inharmonic strings, short hammer transient and exponential damper.
    buffer = np.zeros((count, 2), dtype="f")
    for n in piece.notes:
        start = round(piece.time(n.q) * RATE)
        sustain = piece.time(n.q + n.d) - piece.time(n.q)
        length = min(count - start, round(min(sustain + 0.51, 12) * RATE))
        t = np.arange(length, dtype="f") / RATE
        f = 440 * 2 ** ((n.p - 69) / 12)
        y = np.zeros_like(t)
        for k in range(1, min(11, int(21000 / f) + 1)):
            phase = 2 * np.pi * f * k * (1 + 0.000081 * k * k) * t
            y += (
                (np.sin(phase) + 0.48 * np.sin(phase * 1.0011))
                * (k**-1.44)
                * np.exp(-t * (0.44 + 0.47 * k + f * 0.00039))
            )
        y *= (
            np.minimum(1, t * 270)
            * np.exp(-np.maximum(0, t - sustain) * 12)
            * n.v
            / 127
        )
        pan = np.clip(0.5 + (n.p - 60) / 150, 0.18, 0.82)
        buffer[start : start + length] += y[:, None] * np.sqrt([1 - pan, pan])
    peak = max(0.01, np.max(abs(buffer)))
    wav.writeframesraw((buffer * (26500 / peak)).astype("<i2").tobytes())
