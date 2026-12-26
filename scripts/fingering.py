"""Short-horizon piano fingering. Positions are in white-key units."""

from itertools import combinations
from statistics import mean

KEY = (0, 0.44, 1, 1.56, 2, 3, 3.41, 4, 4.5, 5, 5.59, 6)
REST = (-2.28, -1.04, -0.18, 0.73, 1.75)
BLACK = {1, 3, 6, 8, 10}


def xkey(p):
    return 7 * (p // 12) + KEY[p % 12]


def attack_groups(performance, hand):
    groups = []
    for e in performance:
        if e["hand"] != hand:
            continue
        if not groups or e["start"] - groups[-1][0]["start"] > 0.025:
            groups.append([])
        groups[-1].append(e)
    return groups


def solve_hand(performance, hand, warnings):
    sign = 1 if hand == "R" else -1
    groups = attack_groups(performance, hand)
    if not groups:
        return []
    # Re-articulating a bare fifth is different from playing two notes
    # within a held chord or reaching for a later note during a legato run.
    shapes = [tuple(sorted(e["pitch"] for e in group)) for group in groups]
    rows, alive = [], {}
    for index, new in enumerate(groups):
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
        repeated_fifth = (
            len(new) == len(pitches) == 2
            and abs(pitches[0] - pitches[1]) == 7
            and any(
                0 <= other < len(groups)
                and shapes[other] == shapes[index]
                and abs(groups[other][0]["start"] - t) <= 1.25
                for other in (index - 1, index + 1)
            )
        )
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
            # A stable outer pair can land as a unit even on two black
            # keys. Keep this a preference, so an occupied digit or the
            # approach to the next voicing can still outweigh it.
            if repeated_fifth and fingers == (0, 4):
                score -= 1.25 + (1.60 if pitches[0] % 12 in BLACK else 0.0)
            if len(pitches) == 1:
                score += 0.17 * abs(fingers[0] - 2)
            mapping = dict(zip(pitches, fingers))
            # Prefer a playable held note, then the marked fingers, then
            # the smoother path. Compare costs in that order.
            missed = sum(
                e["writtenFinger"] != mapping.get(e["pitch"], -1) + 1
                for e in new
                if "writtenFinger" in e
            )
            cost, parent = (0, missed, score), 0
            if rows:
                dt = t - rows[-1][0]
                candidates = []
                for j, state in enumerate(rows[-1][1]):
                    last_palm, prior, (switches, misses, base_cost), _ = state
                    delta = abs(palm - last_palm)
                    c = (
                        base_cost
                        + score
                        + (0.48 * delta**2 + 0.27 * delta)
                        / max(0.42, min(2.0, dt * 2.5))
                    )
                    for p, f in mapping.items():
                        if p in prior and f != prior[p]:
                            if alive[p]["start"] < t - 0.025:
                                switches += 1
                            else:
                                c += 0.65
                        elif f in prior.values() and p not in prior:
                            c += max(0, 1.4 - dt * 2)
                    candidates.append(((switches, misses + missed, c), j))
                cost, parent = min(candidates)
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
    for event in performance:
        if event["hand"] != hand:
            continue
        if "writtenFinger" in event and event.get("finger") != event["writtenFinger"]:
            warnings.append(
                f"Check fingering conflict in {hand} at {event['start']:.3f}s, "
                f"MIDI {event['pitch']}, written {event['writtenFinger']}"
            )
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
        {
            "pitch": n.p,
            "hand": n.h,
            "velocity": n.v,
            "start": round(piece.played(n)[0], 6),
            "end": key_off(n),
        }
        for n in notes
    ]
    if infer_fingers:
        for n, event in zip(notes, events):
            if n.written_finger is not None:
                event["writtenFinger"] = n.written_finger
    events.sort(key=lambda e: (e["start"], e["pitch"]))
    if not infer_fingers:
        return {"events": events}
    wrists = {h: solve_hand(events, h, piece.warnings) for h in "LR"}
    lo, hi = min(xkey(n.p) for n in notes), max(xkey(n.p) for n in notes)
    count = min(52, max(23, int(hi - lo + 6)))
    # In close shots the rig caps hand size at 56.8 logical pixels per
    # unit. Showing at least 27 keys keeps the nominal hand/key ratio for
    # chords wider than an octave without resizing the hands mid-phrase.
    if count < 27:
        for hand in "LR":
            for group in attack_groups(events, hand):
                pitches = [e["pitch"] for e in group if e.get("finger")]
                if pitches and max(pitches) - min(pitches) > 12:
                    count = 27
                    break
    first = max(12, min(64 - count, round((lo + hi - count + 1) / 2)))
    return {"events": events, "wrists": wrists, "first": first, "count": count}
