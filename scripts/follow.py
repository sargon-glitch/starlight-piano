"""Monotone alignment of a written performance to matching recorded note attacks."""

import math
from bisect import bisect_left
from collections import defaultdict
from statistics import median


def group(items, window):
    groups = []
    for time, pitch in sorted(items):
        if not groups or time - groups[-1][0] > window:
            groups.append((time, {}))
        groups[-1][1].setdefault(pitch, time)
    return groups


def pairs(score, audio):
    # Banded global sequence alignment. Skip penalties allow missing and added
    # notes. Sparse timing prior disambiguates repeated chords and short rests.
    m, n = len(score), len(audio)
    half = max(20, min(320, math.ceil(n * 0.20)))
    span_s = max(0.01, score[-1][0] - score[0][0])
    span_a = max(0.01, audio[-1][0] - audio[0][0])
    pos = [(t - audio[0][0]) / span_a for t, _ in audio]
    back = []
    prev = {j: -0.55 * j for j in range(min(half, n) + 1)}
    for i, (q, left) in enumerate(score, 1):
        at = round(i * n / m)
        lo, hi = max(1, at - half), min(n, at + half)
        cur = {0: -0.8 * i} if lo == 1 else {}
        expected = (q - score[0][0]) / span_s
        row = bytearray(hi - lo + 1)
        for j in range(lo, hi + 1):
            right = audio[j - 1][1]
            common = left.keys() & right.keys()
            similarity = 2 * len(common) / (len(left) + len(right))
            match = (
                (1 + 2.0 * similarity - 1.7 * abs(pos[j - 1] - expected))
                if common
                else -2
            )
            win = max(
                (prev.get(j - 1, -math.inf) + match, 1),
                (prev.get(j, -math.inf) - 0.8, 2),
                (cur.get(j - 1, -math.inf) - 0.55, 3),
            )
            cur[j], row[j - lo] = win
        back.append((lo, row))
        prev = cur
    i, j = m, n
    hits = []
    while i and j:
        lo, row = back[i - 1]
        if not 0 <= j - lo < len(row):
            break
        op = row[j - lo]
        if op == 1:
            q, left = score[i - 1]
            right = audio[j - 1][1]
            common = left.keys() & right.keys()
            if common:
                hits.append((q, median(right[p] for p in common), len(common)))
            i -= 1
            j -= 1
        elif op == 2:
            i -= 1
        else:
            j -= 1
    return list(reversed(hits))


def articulation(piece, detected):
    """Use only nearby strikes on the written key. Never add a detected pitch."""
    by_key = defaultdict(list)
    for a, b, p, v in sorted(detected):
        by_key[p].append((a, b, v))
    used = set()
    unmatched = []
    following = {}
    for n in reversed(piece.notes):
        at, off = piece.time(n.q), piece.time(n.q + n.d)
        candidates = by_key[n.p]
        idx = bisect_left(candidates, (at,))
        close = [
            hit
            for hit in candidates[max(0, idx - 1) : idx + 1]
            if abs(hit[0] - at) < min(0.060, (off - at) * 0.42)
            and (n.p, hit[0]) not in used
        ]
        off = min(off, following.get(n.p, off))
        if close:
            start, release, velocity = min(close, key=lambda hit: abs(hit[0] - at))
            used.add((n.p, start))
            at = max(start, piece.lead)
            # Keep finger contact visible at 24–30 fps and avoid interpreting
            # resonance under sustain as a key being held beyond its value.
            if piece.engine == "piano":
                n.v = velocity
                off = min(off, max(at + 0.085, release))
        else:
            unmatched.append(
                {
                    "quarter": round(n.q, 6),
                    "pitch": n.p,
                    "hand": n.h,
                    "time": round(at, 6),
                }
            )
        if off > at:
            n.performance = (at, off)
            following[n.p] = at
    return len(used), unmatched[::-1]


def align(piece, detected, duration):
    """Change only the performance clock. Keep the pitches and notation intact."""
    score = group(((n.q, n.p) for n in piece.notes), 0.035)
    audio = group(((a, p) for a, _, p, _ in detected), 0.045)
    if min(len(score), len(audio)) < 4:
        raise ValueError(
            "Too few distinct attacks to align. Supply a longer matching excerpt."
        )
    matches = pairs(score, audio)
    # Retain an increasing clock, rejecting isolated matches with implausible speed.
    clean = []
    for k, (q, t, count) in enumerate(matches):
        if clean:
            pq, pt, _ = clean[-1]
            slope = (t - pt) / (q - pq)
            reference = (piece.time(q) - piece.time(pq)) / (q - pq)
            if not max(0.14, reference * 0.35) <= slope <= min(3, reference * 2.8):
                continue
            if k + 1 < len(matches):
                nq, nt, _ = matches[k + 1]
                s = (nt - t) / (nq - q)
                if not 0.28 * slope <= s <= 3.6 * slope and abs(
                    slope - reference
                ) > abs(s - reference):
                    continue
        clean.append((q, float(t), count))
    fraction = len(clean) / len(score)
    if (
        fraction < 0.60
        or sum(h[2] for h in clean) < 0.44 * len(piece.notes)
        or len(clean) < 4
    ):
        raise ValueError(
            f"Only {fraction:.0%} of attack groups matched. Check key, repeats and recording before using --align."
        )
    points = [(q, t) for q, t, _ in clean]
    first, t0 = points[0]
    if first > 0:
        start = max(0.0, t0 - piece.time(first))
        if t0 - start < 0.13 * first:
            raise ValueError("Recording is missing the start of the score.")
        points.insert(0, (0.0, start))
    last, tl = points[-1]
    end = tl + piece.time(piece.length) - piece.time(last)
    if end > duration + 0.45 and last < score[-1][0]:
        raise ValueError("Recording appears to end before the last written notes.")
    if last < piece.length:
        if duration <= tl:
            raise ValueError("Recording ends too early.")
        points.append((piece.length, min(duration, end)))
    if fraction < 0.90:
        piece.warnings.append(
            "Review gaps between alignment anchors and check repeated passages."
        )
    piece.clock(points)
    piece.duration = duration
    detailed, unmatched = articulation(piece, detected)
    return {
        "matched": len(clean),
        "groups": len(score),
        "coverage": round(fraction, 4),
        "matchedPitches": sum(h[2] for h in clean),
        "individualAttacks": detailed,
        "fromScore": unmatched,
        "anchors": [[round(q, 6), round(t, 6)] for q, t in points],
    }
