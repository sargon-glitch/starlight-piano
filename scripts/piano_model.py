"""Local decoding of Kong et al.'s piano ONNX model. See references/piano-model.md."""

import numpy as np
from fetch_model import verify
from transcribe import decode

RATE = 16000
FPS = 100
OUTPUTS = [
    "reg_onset_output",
    "reg_offset_output",
    "frame_output",
    "velocity_output",
    "reg_pedal_onset_output",
    "reg_pedal_offset_output",
    "pedal_frame_output",
]


def predict(sound, model_path):
    import onnxruntime as ort

    ort.disable_telemetry_events()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(verify(model_path)), opts, providers=["CPUExecutionProvider"]
    )
    # Keep the middle 5 s of overlapping 10 s contexts. Each retained frame
    # has an integer location on the original sample clock, including the tail.
    frames = (len(sound) + 159) // 160
    output = np.empty((frames, 355), dtype=np.float32)
    for start in range(0, frames, 500):
        block = sound[start * 160 : start * 160 + 10 * RATE]
        if len(block) < 10 * RATE:
            block = np.pad(block, (0, 10 * RATE - len(block)))
        values = session.run(OUTPUTS, {"waveform": block[None, :]})
        first = start + 250 if start else 0
        end = min(frames, start + 750)
        output[first:end] = np.concatenate(values, axis=2)[
            0, first - start : end - start
        ]
        if end == frames:
            break
    return output


def peaks(x, threshold, gap):
    # Include attacks on frame zero. Select one maximum per short attack.
    candidates = np.flatnonzero(
        (x >= threshold) & (x > np.r_[-1, x[:-1]]) & (x >= np.r_[x[1:], -1])
    )
    out = []
    for idx in candidates:
        if not out or idx - out[-1] >= gap:
            out.append(int(idx))
        elif x[idx] > x[out[-1]]:
            out[-1] = int(idx)
    return out


def refine(x, i):
    if i <= 0 or i >= len(x) - 1:
        return i / FPS
    a, b, c = map(float, x[i - 1 : i + 2])
    return (i + max(-0.5, min(0.5, (c - a) / (2 * max(1e-6, 2 * b - a - c))))) / FPS


def pedal_events(x, duration):
    # A down state must persist. Offset peaks can resolve a rapid re-pedal.
    down, up, level = x[:, -3:].T
    releases = set(peaks(up, 0.25, 7))
    starts = peaks(down, 0.3, 10)
    changes = []
    i = 0
    while i < len(x) - 4:
        if level[i] < 0.55 or np.mean(level[i : i + 5]) < 0.53:
            i += 1
            continue
        attack = min(
            (j for j in starts if i - 8 <= j <= i + 5),
            key=lambda j: abs(j - i),
            default=i,
        )
        begin = refine(down, attack) if attack in starts else i / FPS
        if changes:
            begin = max(begin, changes[-1][0] + 0.001)
        i += 5
        while i < len(x):
            if (i in releases and np.min(level[i : i + 7]) < 0.6) or (
                level[i] < 0.42 and np.mean(level[i : i + 4]) < 0.45
            ):
                break
            i += 1
        release = min(
            (j for j in range(max(0, i - 7), min(len(x), i + 6)) if j in releases),
            key=lambda j: abs(j - i),
            default=i,
        )
        end = min(duration, refine(up, release) if release in releases else i / FPS)
        if end - begin >= 0.09:
            changes.extend([(begin, 127), (end, 0)])
        i += 1
    return changes


def notes_from_frames(x, duration, threshold):
    result = []
    for key in range(88):
        onset, offset, level, velocity = x[:, key:352:88].T
        starts = peaks(onset, threshold, 5)
        for start, stop in zip(starts, starts[1:] + [len(level)]):
            if max(level[start : min(start + 8, stop)]) < 0.10:
                continue
            a = refine(onset, start)
            # Keep physical releases separate from sustain and from the next strike.
            ends = np.flatnonzero(level[start + 3 : stop] < 0.10)
            end = start + 3 + int(ends[0]) if len(ends) else stop
            lo, hi = max(start + 3, end - 12), min(end + 10, stop)
            if lo < hi and offset[lo:hi].max() >= 0.3:
                peak = lo + int(offset[lo:hi].argmax())
                b = refine(offset, peak)
            else:
                b = end / FPS
            b = min(duration, b, refine(onset, stop) if stop < len(level) else duration)
            if b - a >= 0.024:
                result.append(
                    (
                        a,
                        b,
                        key + 21,
                        max(1, min(127, round(float(velocity[start]) * 128))),
                    )
                )
    if not result:
        raise ValueError(
            "No piano attacks detected. Check the recording and threshold."
        )
    return sorted(result)


def extract_piano(source, model_path, threshold):
    sound = decode(source, RATE)
    duration = len(sound) / RATE
    frames = predict(sound, model_path)
    return (
        notes_from_frames(frames, duration, threshold),
        duration,
        pedal_events(frames, duration),
    )
