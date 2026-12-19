"""Performance data are in quarter notes, independent of video frame rate."""

import json
import math
import zipfile
from bisect import bisect_right
from collections import defaultdict, deque
from dataclasses import dataclass, field
from fractions import Fraction
from statistics import median

import mido


@dataclass
class Note:
    q: float
    d: float
    p: int
    v: int = 75
    h: str = ""
    spelling: str = ""
    performance: tuple | None = None
    written_finger: int | None = None


@dataclass
class Piece:
    notes: list = field(default_factory=list)
    tempo: list = field(default_factory=lambda: [(0.0, 120.0)])
    meter: str = "4/4"
    fifths: int = 0
    length: float = 0.0
    pedals: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    title: str = ""
    written: object = None
    original_seconds: float = 0.0
    lead: float = 0.0
    engine: str = ""
    pedal_candidates: list = field(default_factory=list)

    def finalize(self):
        self.notes.sort(key=lambda n: (n.q, n.p))
        if not self.notes:
            raise ValueError("No pitched piano notes found")
        if any(n.p < 21 or n.p > 108 for n in self.notes):
            raise ValueError("Use an 88-key piano arrangement in the range A0–C8")
        if any(
            n.q < 0
            or n.d <= 0
            or not math.isfinite(n.q + n.d)
            or n.v not in range(1, 128)
            for n in self.notes
        ):
            raise ValueError("Invalid note time, duration or velocity")
        self.length = max(self.length, max(n.q + n.d for n in self.notes))
        self.tempo = sorted(dict(self.tempo).items())
        if self.tempo[0][0] != 0:
            self.tempo.insert(0, (0.0, 120.0))
        if any(bpm <= 0 or not math.isfinite(bpm) for _, bpm in self.tempo):
            raise ValueError("Invalid tempo")
        self.pedals = sorted(dict.fromkeys(self.pedals), key=lambda v: v[0])
        elapsed, self.ticks, self.seconds, self.bpms = self.lead, [], [], []
        for q, bpm in self.tempo:
            if self.ticks:
                elapsed += (q - self.ticks[-1]) * 60 / self.bpms[-1]
            self.ticks.append(q)
            self.seconds.append(elapsed)
            self.bpms.append(bpm)
        self.duration = self.original_seconds or self.time(self.length) + 0.72
        return self

    def played(self, n):
        return n.performance or (self.time(n.q), self.time(n.q + n.d))

    def clock(self, points):
        self.ticks = [q for q, t in points]
        self.seconds = [t for q, t in points]
        self.bpms = [
            60 * (q2 - q) / (t2 - t) for (q, t), (q2, t2) in zip(points, points[1:])
        ]
        self.bpms.append(self.bpms[-1])
        self.lead = self.seconds[0]

    def quarter(self, t):
        i = max(0, bisect_right(self.seconds, t) - 1)
        return max(0, self.ticks[i] + (t - self.seconds[i]) * self.bpms[i] / 60)

    def time(self, q):
        i = max(0, bisect_right(self.ticks, q) - 1)
        return self.seconds[i] + (q - self.ticks[i]) * 60 / self.bpms[i]


def assign_hands(notes, split=60):
    # Keep close chords together. A bass separated by a wide interval takes priority.
    items = sorted(notes, key=lambda x: (x.q, x.p))
    i = 0
    while i < len(items):
        j = i + 1
        while j < len(items) and items[j].q - items[i].q < 0.065:
            j += 1
        group = sorted(items[i:j], key=lambda n: n.p)

        def cost(k):
            value = 0
            for side, preferred in [(group[:k], split - 9), (group[k:], split + 7)]:
                if side:
                    span = side[-1].p - side[0].p
                    value += 4 * max(span - 12, 0) ** 2 + 100 * max(len(side) - 5, 0)
                    value += sum((n.p - preferred) ** 2 * 0.016 for n in side)
            if k and k < len(group):
                value += 1.8 - 0.6 * min(14, group[k].p - group[k - 1].p)
            return value

        cut = min(range(len(group) + 1), key=cost)
        for k, n in enumerate(group):
            if not n.h:
                n.h = "L" if k < cut else "R"
        i = j


def from_json(path):
    from music21 import pitch

    x = json.loads(path.read_text(encoding="utf-8"))
    result = Piece(
        tempo=[(0.0, float(x["bpm"]))],
        meter=x.get("meter", "4/4"),
        fifths=int(x.get("fifths", 0)),
    )
    result.title = str(x.get("title", ""))
    total = 4 * Fraction(result.meter)
    q = Fraction(0)
    for number, bar in enumerate(x["bars"], 1):
        if "bpm" in bar:
            result.tempo.append((float(q), float(bar["bpm"])))
        for h in ["R", "L"]:
            pos = Fraction(0)
            for entry in bar[h].split():
                keys, dur, *vel = entry.split(":")
                d = Fraction(dur)
                if d <= 0:
                    raise ValueError(f"Bar {number} has a non-positive duration")
                if keys != "R":
                    for name in keys.split("+"):
                        k = pitch.Pitch(name.replace("b", "-"))
                        if k.octave is None:
                            raise ValueError(f"Please specify the octave for {name}")
                        result.notes.append(
                            Note(
                                float(q + pos),
                                float(d),
                                k.midi,
                                int(vel[0]) if vel else (68 if h == "L" else 86),
                                h,
                                k.nameWithOctave,
                            )
                        )
                pos += d
            if pos != total:
                raise ValueError(
                    f"Bar {number}, {h}: got {pos} quarters, expected {total}"
                )
        q += total
    result.length = float(q)
    return result


def from_midi(path, force_split=False):
    f = mido.MidiFile(str(path))
    if f.type == 2 or f.ticks_per_beat <= 0:
        raise ValueError("Please supply a synchronous PPQN MIDI file")
    result, tracks, meters, signatures = Piece(), [], [], []
    for track in f.tracks:
        pending, tick, notes = defaultdict(deque), 0, []
        for ev in track:
            tick += ev.time
            q = tick / f.ticks_per_beat
            if ev.type == "set_tempo":
                result.tempo.append((q, mido.tempo2bpm(ev.tempo)))
            elif ev.type == "time_signature":
                meters.append((q, f"{ev.numerator}/{ev.denominator}"))
            elif ev.type == "key_signature":
                signatures.append((q, ev.key))
            elif getattr(ev, "channel", 9) != 9:
                if ev.type == "control_change" and ev.control == 64:
                    result.pedals.append((q, ev.value))
                if ev.type == "note_on" and ev.velocity:
                    pending[ev.channel, ev.note].append((q, ev.velocity))
                elif (
                    ev.type in ("note_on", "note_off") and pending[ev.channel, ev.note]
                ):
                    start, vel = pending[ev.channel, ev.note].popleft()
                    if q > start:
                        notes.append(Note(start, q - start, ev.note, vel))
        for (_, p), queue in pending.items():
            for start, vel in queue:
                notes.append(
                    Note(start, max(0.125, tick / f.ticks_per_beat - start), p, vel)
                )
                result.warnings.append("Repaired MIDI note without note-off")
        if notes:
            tracks.append(notes)
            result.length = max(result.length, tick / f.ticks_per_beat)
    if meters:
        result.meter = min(meters)[1]
        if len({m for _, m in meters}) > 1:
            result.warnings.append(
                "Meter changes in MIDI simplified to the first meter for display"
            )
    if signatures:
        from music21 import key

        result.fifths = key.Key(min(signatures)[1].replace("b", "-")).sharps
    if len(tracks) == 2 and not force_split:
        tracks.sort(key=lambda t: median(n.p for n in t))
        for hand, track in zip("LR", tracks):
            for n in track:
                n.h = hand
    elif len(tracks) > 2:
        result.warnings.append(
            "Merged pitched MIDI tracks. Check the part split or use a piano reduction"
        )
    result.notes = sum(tracks, [])
    return result


def from_xml(path, force_split=False):
    from defusedxml import ElementTree as safe
    from music21 import articulations, chord, converter, key, meter, stream, tempo

    if path.suffix.lower() == ".mxl":
        with zipfile.ZipFile(path) as archive:
            manifest = safe.fromstring(archive.read("META-INF/container.xml"))
            name = next(
                el.get("full-path")
                for el in manifest.iter()
                if el.tag.endswith("rootfile")
            )
            if archive.getinfo(name).file_size > 50_000_000:
                raise ValueError("Score is too large")
            data = archive.read(name)
    else:
        data = path.read_bytes()
    safe.fromstring(data)
    s = converter.parseData(data.decode("utf-8-sig"), format="musicxml")
    if not isinstance(s, stream.Score):
        raise ValueError("Expected one piano score")
    if s.recurse().getElementsByClass("Repeat"):
        s = s.expandRepeats()
    parts = list(s.parts)
    piece = Piece(length=float(s.highestTime))
    ts = s.recurse().getElementsByClass(meter.TimeSignature).first()
    ks = s.recurse().getElementsByClass(key.KeySignature).first()
    if ts:
        piece.meter = ts.ratioString
    if ks:
        piece.fifths = ks.sharps
    for mm in s.recurse().getElementsByClass(tempo.MetronomeMark):
        if mm.getQuarterBPM():
            piece.tempo.append(
                (float(mm.getOffsetInHierarchy(s)), float(mm.getQuarterBPM()))
            )
    if len(parts) == 2 and not force_split:
        piece.written = s
    for i, part in enumerate(parts):
        # music21 collects chord fingerings low to high even when the
        # source lists notes in reverse. Match that order before stripTies
        # so both the motion plan and exported score use the same pairing.
        for group in part.recurse().getElementsByClass(chord.Chord):
            if any(isinstance(a, articulations.Fingering) for a in group.articulations):
                ordered = sorted(group.notes, key=lambda n: n.pitch.ps)
                if tuple(ordered) != group.notes:
                    group.notes = ordered
        merged = part.stripTies(matchByPitch=True)
        for ev in merged.flatten().notes:
            if ev.duration.isGrace or ev.quarterLength <= 0:
                piece.warnings.append("Grace notes are not played")
                continue
            # music21 merges chord members' technical marks. Only use a
            # complete, one-to-one fingering in score order. Guessing a
            # partial annotation could put a number on the wrong pitch.
            marks = [
                mark
                for mark in ev.articulations
                if isinstance(mark, articulations.Fingering)
            ]
            if marks and (
                piece.written is None
                or len(marks) != len(ev.pitches)
                or any(
                    m.fingerNumber not in range(1, 6) or m.alternate or m.substitution
                    for m in marks
                )
            ):
                piece.warnings.append(
                    f"Check incomplete or ambiguous fingering near beat {float(ev.offset):g}"
                )
                marks = []
            for k, pp in enumerate(ev.pitches):
                piece.notes.append(
                    Note(
                        float(ev.offset + part.offset),
                        float(ev.quarterLength),
                        pp.midi,
                        ev.volume.velocity or (84 if i == 0 else 67),
                        "RL"[i] if piece.written is not None else "",
                        pp.nameWithOctave,
                        written_finger=marks[k].fingerNumber if marks else None,
                    )
                )
    return piece


def load(path, bpm=None, split=None, threshold=0.70, engine="auto", model=None):
    suffix = path.suffix.lower()
    if suffix == ".json":
        piece = from_json(path)
    elif suffix in (".mid", ".midi"):
        piece = from_midi(path, split is not None)
    elif suffix in (".musicxml", ".xml", ".mxl"):
        piece = from_xml(path, split is not None)
    elif suffix in (
        ".mp3",
        ".wav",
        ".flac",
        ".m4a",
        ".ogg",
        ".opus",
        ".aif",
        ".aiff",
        ".aac",
        ".mp4",
        ".mov",
    ):
        from transcribe import analyze

        found, duration, guess, pedals, engine = analyze(path, threshold, engine, model)
        lead = found[0][0]
        rate = (bpm or guess) / 60
        piece = Piece(
            tempo=[(0.0, rate * 60)],
            original_seconds=duration,
            length=(duration - lead) * rate,
            lead=lead,
            engine=engine,
            pedal_candidates=pedals,
        )
        piece.notes = [
            Note((a - lead) * rate, (b - a) * rate, p, v) for a, b, p, v in found
        ]
        piece.warnings.append(
            f"Audio transcription is approximate. Review attacks, hands and {rate * 60:g} BPM"
        )
    else:
        raise ValueError(
            "For a score photo or PDF first follow the recognition steps in SKILL.md"
        )
    if bpm:
        piece.tempo = [(0.0, float(bpm))]
        if piece.written is not None:
            from music21 import tempo

            for mm in list(
                piece.written.recurse().getElementsByClass(tempo.MetronomeMark)
            ):
                mm.activeSite.remove(mm)
            piece.written.parts[0].insert(0, tempo.MetronomeMark(number=float(bpm)))
    if split is not None:
        for n in piece.notes:
            n.h = "L" if n.p < split else "R"
    else:
        assign_hands(piece.notes)
    return piece.finalize()


def write_midi(piece, path):
    mf = mido.MidiFile(type=1, ticks_per_beat=960)

    delay = piece.lead * piece.bpms[0] / 60

    def track(items):
        t, last = mf.add_track(), 0
        for q, pri, msg in sorted(items, key=lambda v: v[:2]):
            tick = round(960 * q)
            msg.time = tick - last
            t.append(msg)
            last = tick
        t.append(
            mido.MetaMessage(
                "end_of_track", time=max(0, round(960 * (piece.length + delay)) - last)
            )
        )

    a, b = map(int, piece.meter.split("/"))
    keyname = [
        "Cb",
        "Gb",
        "Db",
        "Ab",
        "Eb",
        "Bb",
        "F",
        "C",
        "G",
        "D",
        "A",
        "E",
        "B",
        "F#",
        "C#",
    ][max(0, min(14, piece.fifths + 7))]
    track(
        [
            (0.0, 0, mido.MetaMessage("time_signature", numerator=a, denominator=b)),
            (0.0, 0, mido.MetaMessage("key_signature", key=keyname)),
        ]
        + [
            (
                q + delay if q else 0,
                1,
                mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm)),
            )
            for q, bpm in zip(piece.ticks, piece.bpms)
        ]
    )
    for channel, h in enumerate("RL"):
        events = [(0.0, 0, mido.MetaMessage("track_name", name=h))]
        for n in piece.notes:
            if n.h == h:
                at, off = n.q, n.q + n.d
                if n.performance:
                    at, off = map(piece.quarter, n.performance)
                events.extend(
                    [
                        (
                            at + delay,
                            3,
                            mido.Message(
                                "note_on", note=n.p, velocity=n.v, channel=channel
                            ),
                        ),
                        (
                            max(at + 1 / 960, off) + delay,
                            1,
                            mido.Message("note_off", note=n.p, channel=channel),
                        ),
                    ]
                )
        for q, v in piece.pedals:
            events.append(
                (
                    q + delay,
                    2,
                    mido.Message(
                        "control_change", control=64, value=v, channel=channel
                    ),
                )
            )
        track(events)
    mf.save(str(path))
