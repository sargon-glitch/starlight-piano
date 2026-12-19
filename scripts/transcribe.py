"""Local piano transcription. ONNX model courtesy of Spotify, see ../assets."""

import hashlib
import subprocess
from pathlib import Path

import numpy as np

RATE = 22050
HOP = 256
MODEL = Path(__file__).resolve().parents[1] / "assets" / "basic-pitch.onnx"


def activations(sound):
    import onnxruntime as ort

    ort.disable_telemetry_events()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    if (
        hashlib.sha256(MODEL.read_bytes()).hexdigest()
        != "2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec"
    ):
        raise ValueError("Basic Pitch model missing or changed")
    session = ort.InferenceSession(str(MODEL), opts, providers=["CPUExecutionProvider"])
    # Fixed-hop overlap-save. Both retained boundaries stay on the original sample clock.
    batch = np.pad(sound, (16 * HOP, 43844))
    chunks = []
    for start in range(0, len(sound), 140 * HOP):
        window = batch[start : start + 43844][None, :, None]
        out = session.run(
            ["StatefulPartitionedCall:1", "StatefulPartitionedCall:2"],
            {session.get_inputs()[0].name: window},
        )
        chunks.append(np.stack(out)[:, 0, 16:156])
    return np.concatenate(chunks, axis=1)[:, : (len(sound) + HOP - 1) // HOP]


def tempo_guess(strength):
    # Test the pulse and its subdivision. A performer can supply a better BPM.
    env = np.maximum(0, strength - np.median(strength))
    if len(env) < 240 or env.max() < 0.1:
        return 100
    scores = {}
    for bpm in range(55, 181):
        lag = 60 * RATE / HOP / bpm
        score = 0
        for factor, weight in [(1, 1), (2, 0.42), (0.5, 0.26), (3, 0.23)]:
            k = round(lag * factor)
            if 0 < k < len(env):
                score += weight * float(env[k:] @ env[:-k])
        scores[bpm] = score * np.exp(-0.18 * np.log(bpm / 105) ** 2)
    return max(scores, key=scores.get)


def decode(source, rate):
    audio = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-nostdin",
            "-i",
            str(source),
            "-map",
            "0:a:0",
            "-ac",
            "1",
            "-ar",
            str(rate),
            "-f",
            "f32le",
            "-",
        ]
    )
    sound = np.frombuffer(audio, dtype="<f4")
    if not len(sound) or np.max(abs(sound)) < 0.0001:
        raise ValueError("Recording is empty or silent")
    return sound


def extract(source, threshold=0.70):
    sound = decode(source, RATE)
    duration = len(sound) / RATE
    frames, attacks = activations(sound / max(0.08, abs(sound).max()))
    lift = np.maximum(0.0, frames - np.pad(frames, ((3, 0), (0, 0)))[:-3])
    peaks = np.maximum(attacks, lift * 0.91)
    strength = np.max(peaks, axis=1)
    result = []
    for idx in range(88):
        sal = np.r_[0.0, peaks[:, idx], 0.0]
        held = frames[:, idx]
        candidates = np.flatnonzero(
            (sal[1:-1] >= threshold) & (sal[1:-1] > sal[:-2]) & (sal[1:-1] >= sal[2:])
        )
        starts = []
        for point in candidates:
            if starts and point - starts[-1] < 6:
                if peaks[point, idx] > peaks[starts[-1], idx]:
                    starts[-1] = point
            else:
                starts.append(point)
        for start, stop in zip(starts, starts[1:] + [len(held)]):
            end, gap = start, 0
            for frame in range(start, stop):
                if held[frame] > threshold * 0.54:
                    end, gap = frame + 1, 0
                else:
                    gap += 1
                if gap > 5:
                    break
            if end - start < 6:
                continue
            t = max(0.0, start * HOP / RATE - 0.012)
            v = int(np.clip(np.percentile(held[start:end], 75) * 120, 35, 117))
            result.append((t, min(duration, end * HOP / RATE), idx + 21, v))
    if not result:
        raise ValueError(
            "No stable notes detected. Try clean isolated piano or a lower --threshold."
        )
    return sorted(result), duration, int(tempo_guess(strength))


def pulse(notes, fallback=100):
    """Resolve half/double tempo by how attacks fit quarters and subdivisions."""
    starts = np.asarray([float(n[0]) for n in notes])
    starts = starts[np.r_[True, np.diff(starts) > 0.037]]
    if len(starts) < 6 or np.ptp(starts) < 2.5:
        return fallback
    # A global estimate for regular playing only. A tempo map requires a score.
    # Combine local inter-onset intervals with global phase coherence.
    best = (-1, fallback)
    times = starts - starts[0]
    times = times[:2400]
    for bpm in range(53, 187):
        cycles = times * bpm / 60.0
        d = cycles - np.rint(cycles)
        local = np.diff(cycles)
        pairs = np.mean(np.exp(-(((local - 1) / 0.09) ** 2))) + 0.64 * np.mean(
            np.exp(-(((local - 0.5) / 0.08) ** 2))
        )

        def coherence(freq, d=d):
            return abs(np.mean(np.exp(2j * np.pi * freq * d)))

        rating = (
            0.47 * pairs + 0.3 * coherence(1) + 0.42 * coherence(2) + 0.3 * coherence(4)
        ) * np.exp(-0.4 * np.log(bpm / 108) ** 2)
        best = max(best, (rating, bpm))
    return int(best[1])


def analyze(source, threshold=0.70, engine="auto", model=None):
    from fetch_model import location

    chosen = model or location()
    if engine == "auto":
        engine = "piano" if model or chosen.is_file() else "basic"
    if engine == "piano":
        from fetch_model import verify
        from piano_model import extract_piano

        if not chosen.is_file():
            verify(chosen)
        notes, duration, pedals = extract_piano(source, chosen, threshold)
        fallback = 100
    else:
        notes, duration, fallback = extract(source, threshold)
        pedals = []
    guess = pulse(notes, fallback)
    return notes, duration, guess, pedals, engine
