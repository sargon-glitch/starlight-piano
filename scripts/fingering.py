"""Short-horizon piano fingering. Positions are in white-key units."""

from itertools import combinations
from statistics import mean

KEY = (0, 0.44, 1, 1.56, 2, 3, 3.41, 4, 4.5, 5, 5.59, 6)
REST = (-2.28, -1.04, -0.18, 0.73, 1.75)
BLACK = {1, 3, 6, 8, 10}


def xkey(p):
    return 7 * (p // 12) + KEY[p % 12]


def solve_hand(performance, hand, warnings):
    sign = 1 if hand == "R" else -1
    events = [e for e in performance if e["hand"] == hand]
    if not events:
        return []
    # Make a chord for each attack, preserving fingers of overlapping held notes.
    groups = []
    for e in events:
        if not groups or e["start"] - groups[-1][0]["start"] > 0.025:
            groups.append([])
        groups[-1].append(e)
    rows, alive = [], {}
    for new in groups:
        t = new[0]["start"]
        alive = {p: e for p, e in alive.items() if e["end"] > t + 0.015}
        alive.update({e["pitch"]: e for e in new})
        while len(alive) > 5 or max(alive) - min(alive) > 16:
            victim = min(alive, key=lambda p: (alive[p]["start"], alive[p]["velocity"]))
            del alive[victim]
            warnings.append(
                "Some stretches or overlapping releases exceed one hand. All keys remain lit"
            )
        pitches = sorted(alive, reverse=(sign < 0))
        states = []
        for fingers in combinations(range(5), len(pitches)):
            targets = [xkey(p) - sign * REST[f] for p, f in zip(pitches, fingers)]
            palm = mean(targets)
            score = sum((x - palm) ** 2 for x in targets) * 1.9
            # Reward the long fingers for raised black keys.
            for p, f in zip(pitches, fingers):
                score += (
                    (1.8, 0, 0, 0.12, 1.24)
                    if p % 12 in BLACK
                    else (0.14, 0.07, 0.08, 0.17, 0.32)
                )[f]
            if len(pitches) == 1:
                score += 0.17 * abs(fingers[0] - 2)
            mapping = dict(zip(pitches, fingers))
            cost, parent = score, 0
            if rows:
                dt = t - rows[-1][0]
                prev = rows[-1][1]

                def transition(s):
                    last_palm, prior, base_cost, _ = s
                    delta = abs(palm - last_palm)
                    c = (
                        base_cost
                        + score
                        + (0.48 * delta**2 + 0.27 * delta)
                        / max(0.42, min(2.0, dt * 2.5))
                    )
                    for p, f in mapping.items():
                        if p in prior and f != prior[p]:
                            c += 110 if alive[p]["start"] < t - 0.025 else 0.65
                        elif f in prior.values() and p not in prior:
                            c += max(0, 1.4 - dt * 2)
                    return c

                cost, parent = min((transition(s), j) for j, s in enumerate(prev))
            states.append((palm, mapping, cost, parent))
        rows.append((t, states, dict(alive)))
    best = min(range(len(rows[-1][1])), key=lambda i: rows[-1][1][i][2])
    wrist = []
    for t, states, alive in reversed(rows):
        x, mapping, cost, best = states[best]
        wrist.append([t, round(x, 4)])
        for p, f in mapping.items():
            if "finger" not in alive[p] or abs(t - alive[p]["start"]) < 0.026:
                alive[p]["finger"] = f + 1
    return wrist[::-1]


def plan(piece, *, infer_fingers=True, window=None):
    # Room on both sides of an excerpt lets the wrists anticipate its edges.
    notes = piece.notes
    if window:
        nearby = [
            n
            for n in notes
            if piece.played(n)[1] >= window[0] - 1.55
            and piece.played(n)[0] < window[1] + 1.4
        ]
        notes = nearby or notes

    def key_off(n):
        start, end = piece.played(n)
        if piece.engine == "note-map" and infer_fingers:
            # Mapped offset can include resonance. Cap the physical hold by
            # the notated value without editing the audio or exported MIDI.
            end = min(
                end, start + 0.92 * max(0.09, piece.time(n.q + n.d) - piece.time(n.q))
            )
        return round(end, 6)

    events = [
        dict(
            pitch=n.p,
            hand=n.h,
            velocity=n.v,
            start=round(piece.played(n)[0], 6),
            end=key_off(n),
        )
        for n in notes
    ]
    events.sort(key=lambda e: (e["start"], e["pitch"]))
    if not infer_fingers:
        return {"events": events}
    wrists = {h: solve_hand(events, h, piece.warnings) for h in "LR"}
    lo, hi = min(xkey(n.p) for n in notes), max(xkey(n.p) for n in notes)
    count = min(52, max(23, int(hi - lo + 6)))
    first = max(12, min(64 - count, round((lo + hi - count + 1) / 2)))
    return {"events": events, "wrists": wrists, "first": first, "count": count}
