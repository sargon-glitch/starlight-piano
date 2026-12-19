"""Use a supplied MusicXML performance map without guessing its attack times."""

import json
import math
from bisect import bisect_right
from collections import defaultdict, deque
from statistics import median


def bind_notes(piece, path, duration):
    if piece.written is None:
        raise ValueError("A timing map needs a two-staff MusicXML score")
    rows = json.loads(path.read_text(encoding="utf-8"))["notes"]
    if len(rows) != len(piece.notes):
        raise ValueError("Timing map and score have different note counts")
    index = defaultdict(deque)
    for row in sorted(rows, key=lambda r: float(r["onset"])):
        staff = int(row["staff"])
        t, end = float(row["onset"]), float(row["offset"])
        velocity = int(row.get("vel", 76))
        if (
            staff not in (1, 2)
            or not 0 <= t < end
            or not math.isfinite(end)
            or not 1 <= velocity <= 127
        ):
            raise ValueError("Invalid staff, time or velocity in note map")
        index[int(row["measure"]), "RL"[staff - 1], int(row["midi"])].append(
            (t, end, velocity)
        )
    beats = defaultdict(list)
    for hand, part in zip("RL", piece.written.parts):
        bars = list(part.getElementsByClass("Measure"))
        starts = [float(m.offset + part.offset) for m in bars]
        for n in piece.notes:
            if n.h != hand:
                continue
            i = bisect_right(starts, n.q + 1e-7) - 1
            if i < 0 or not index[bars[i].number, hand, n.p]:
                raise ValueError(
                    f"Score and timing map disagree near beat {n.q:g} in hand {hand}"
                )
            t, end, n.v = index[bars[i].number, hand, n.p].popleft()
            beats[n.q].append(t)
            n.performance = (t, end)
    anchors = []
    for q, times in sorted(beats.items()):
        t = median(times)
        if not anchors or t > anchors[-1][1] + 0.026:
            anchors.append((q, t))
    if len(anchors) < 2:
        anchors = [(0, 0), (1, 0.5)]
    if anchors[0][0] > 0:
        q, t = anchors[0]
        anchors.insert(0, (0, max(0, t - 0.5 * q)))
        if not t:
            anchors.pop(0)
    piece.clock(anchors)
    piece.engine = "note-map"
    if any(n.performance[0] >= duration for n in piece.notes):
        piece.warnings.append(
            "Some mapped attacks fall beyond the recording. Check the ending."
        )
    return dict(
        matched=len(beats),
        groups=len(beats),
        matchedPitches=len(rows),
        source="note-map",
    )
