"""Create an editable reduction and map the engraved noteheads to performance time."""

import re
from collections import defaultdict
from fractions import Fraction
from io import BytesIO

import cairosvg
import verovio
from lxml import etree
from PIL import Image


def reduction(piece, grid):
    from music21 import (
        chord,
        clef,
        duration,
        key,
        layout,
        metadata,
        meter,
        note,
        pitch,
        stream,
        tempo,
    )

    score = stream.Score()
    score.metadata = metadata.Metadata()
    score.metadata.title = piece.title or "Piano"
    score.metadata.composer = ""
    staff = []
    for h in "RL":
        part = stream.PartStaff()
        part.insert(0, clef.TrebleClef() if h == "R" else clef.BassClef())
        part.insert(0, key.KeySignature(piece.fifths))
        part.insert(0, meter.TimeSignature(piece.meter))
        if h == "R":
            for q, bpm in piece.tempo:
                part.insert(
                    Fraction(round(q * grid), grid),
                    tempo.MetronomeMark(number=round(bpm, 2)),
                )
        groups = defaultdict(list)
        for n in piece.notes:
            if n.h == h:
                groups[round(n.q * grid)].append(n)

        def rest(start, end):
            if end > start:
                part.insert(
                    Fraction(start, grid),
                    note.Rest(quarterLength=Fraction(end - start, grid)),
                )

        limit = max(1, round(piece.length * grid), max(groups, default=0) + 1)
        keys = sorted(groups)
        prev = 0
        for start, following in zip(keys, keys[1:] + [limit]):
            rest(prev, start)
            ns = groups[start]
            # Melody/accompaniment view. Release times still come from the unquantized file.
            end = min(
                following, max(start + 1, round(max(n.q + n.d for n in ns) * grid))
            )
            if following - end == 1 and following - start > 2:
                end = following
            ps = {}
            for n in ns:
                p = pitch.Pitch(n.spelling) if n.spelling else pitch.Pitch(midi=n.p)
                if (
                    not n.spelling
                    and piece.fifths < 0
                    and p.accidental
                    and p.accidental.alter > 0
                ):
                    p = p.getEnharmonic()
                ps[n.p] = p
            item = (
                note.Note(next(iter(ps.values())))
                if len(ps) == 1
                else chord.Chord(list(ps.values()))
            )
            item.duration = duration.Duration(Fraction(end - start, grid))
            part.insert(Fraction(start, grid), item)
            prev = end
        rest(prev, limit)
        part.makeMeasures(inPlace=True)
        part.makeTies(inPlace=True)
        part.makeRests(fillGaps=True, inPlace=True)
        staff.append(part)
        score.insert(0, part)
    score.insert(0, layout.StaffGroup(staff, symbol="brace", barTogether=True))
    return score


def write_score(piece, path, grid):
    doc = piece.written if piece.written is not None else reduction(piece, grid)
    doc.write("musicxml", fp=str(path))


def coords(svg, times):
    # Verovio emits a second, nested SVG in 1/10 units. Work directly in that viewBox.
    root = etree.fromstring(
        svg.encode(), etree.XMLParser(resolve_entities=False, no_network=True)
    )
    inner = root.xpath('.//*[@class="definition-scale"]')[0]
    _, _, width, height = map(float, inner.attrib["viewBox"].split())
    margin = inner.xpath('.//*[@class="page-margin"]')[0]

    def shift(x):
        z = re.search(r"translate\(\s*([-\d.]+)[, ]+([-\d.]+)", x.get("transform", ""))
        return tuple(map(float, z.groups())) if z else (0, 0)

    ox, oy = shift(margin)
    heads = []
    for measure in root.xpath('.//*[@class="measure"]'):
        for index, staff in enumerate(measure.xpath('./*[@class="staff"]')):
            for obj in staff.xpath('.//*[@class="note"]'):
                glyph = obj.xpath('.//*[@class="notehead"]/*')
                uid = obj.get("id")
                if not glyph or uid not in times:
                    continue
                x, y = shift(glyph[0])
                q, end, pitch = times[uid]
                heads.append(
                    (q, end, "R" if index == 0 else "L", x + ox + 110, y + oy, pitch)
                )
    return heads, width, height


def performance_index(piece, grid):
    indexed = defaultdict(list)
    for n in piece.notes:
        indexed[n.h, round(n.q * grid), n.p].append(n)
    return indexed


def note_times(piece, grid, indexed, q, end, hand, pitch):
    at, off = piece.time(q), piece.time(end)
    if piece.written is None or piece.engine:
        # A rolled chord can occupy one printed column. Its member pitches
        # retain their individual onset/release times on the audio clock.
        nearby = indexed.get((hand, round(q * grid), pitch))
        if nearby:
            if piece.written is not None:
                nearby = [n for n in nearby if abs(n.q - q) < 1e-5]
            if nearby:
                return [piece.played(n) for n in nearby]
    return [(at, off)]


def engraving(xml, floating=False):
    tool = verovio.toolkit()
    tool.setOptions(
        {
            "pageWidth": 1920,
            "pageHeight": 1350,
            "header": "none",
            "footer": "none",
            "pageMarginLeft": 24,
            "pageMarginRight": 24,
            "pageMarginTop": 20,
            "pageMarginBottom": 20,
            "spacingStaff": 8,
            "spacingLinear": 0.30,
            "scale": 50,
            "minLastJustification": 0.0,
            "systemMaxPerPage": 1,
            "adjustPageHeight": True,
            "svgViewBox": True,
            "breaks": "auto",
        }
    )
    if floating:
        tool.setOptions(
            {
                "breaks": "none",
                "adjustPageWidth": True,
                "pageMarginTop": 8,
                "pageMarginBottom": 8,
                "pageMarginLeft": 38,
                "pageMarginRight": 14,
                "spacingStaff": 5,
                "spacingLinear": 0.54,
            }
        )
    if not tool.loadFile(str(xml)) or not tool.getPageCount():
        raise ValueError("Verovio could not engrave this score")
    times = {}
    for evt in tool.renderToTimemap():
        for uid in evt.get("on", []):
            times[uid] = [
                evt["qstamp"],
                evt["qstamp"] + 0.3,
                tool.getMIDIValuesForElement(uid).get("pitch"),
            ]
        for uid in evt.get("off", []):
            if uid in times:
                times[uid][1] = evt["qstamp"]
    return tool, times


def pages(piece, xml, directory, grid=4):
    tool, times = engraving(xml)
    indexed = performance_index(piece, grid)
    results = []
    for i in range(1, tool.getPageCount() + 1):
        root = etree.fromstring(
            tool.renderToSVG(i).encode(),
            etree.XMLParser(resolve_entities=False, no_network=True),
        )
        # Cairo lacks Verovio's custom metronome font. Keep tempo in the editable file.
        for el in root.xpath('.//*[@class="tempo"]'):
            el.getparent().remove(el)
        svg = etree.tostring(root, encoding="unicode")
        glyphs, w, h = coords(svg, times)
        if not glyphs:
            continue
        # Engraved glyph paths are resolution-independent. Oversample, trim real ink,
        # and apply a single identical scale to all glyph positions.
        scale = min(3800 / w, 1600 / h)
        W, H = round(w * scale), round(h * scale)
        png = cairosvg.svg2png(bytestring=svg.encode(), output_width=W, output_height=H)
        mask = Image.open(BytesIO(png)).convert("RGBA").getchannel("A")
        box = mask.getbbox()
        if not box:
            raise ValueError("Empty SVG after rasterization")
        mask = mask.crop(box)
        ratio = min(1198 / mask.width, 199 / mask.height)
        px, py = round(mask.width * ratio), round(mask.height * ratio)
        ox, oy = (1280 - px) / 2, (230 - py) / 2
        size = (px * 2, py * 2)
        ink = Image.new("RGBA", size, (237, 241, 255, 0))
        ink.putalpha(mask.resize(size, Image.Resampling.LANCZOS))
        name = f"line-{i:04d}.png"
        ink.save(directory / name)
        cues = []
        for q, end, hand, x, y, pitch in glyphs:
            for at, off in note_times(piece, grid, indexed, q, end, hand, pitch):
                cues.append(
                    [
                        round(at, 6),
                        round(max(at + 0.085, off), 6),
                        round(ox + (x * W / w - box[0]) * ratio, 2),
                        round(oy + (y * H / h - box[1]) * ratio, 2),
                        hand,
                    ]
                )
        results.append(
            dict(
                image=name,
                x=ox,
                y=oy,
                w=px,
                h=py,
                start=min(v[0] for v in cues),
                notes=sorted(cues),
                radius=round(106 * scale * ratio, 2),
            )
        )
    if not results:
        raise ValueError("No timed noteheads found. Check your piano staves.")
    results[0]["start"] = 0.0
    return results


def ribbon(piece, xml, directory, grid=4):
    """Render one continuous system in bounded-width tiles for the moving view."""
    tool, times = engraving(xml, True)
    indexed = performance_index(piece, grid)
    if tool.getPageCount() != 1:
        raise ValueError("Could not format continuous score. Use --view classic.")
    root = etree.fromstring(
        tool.renderToSVG(1).encode(),
        etree.XMLParser(resolve_entities=False, no_network=True),
    )
    for obj in root.xpath('.//*[@class="tempo"]'):
        obj.getparent().remove(obj)
    glyphs, w, h = coords(etree.tostring(root, encoding="unicode"), times)
    if not glyphs:
        raise ValueError("No timed noteheads found in continuous system")
    height = 196
    scale = height / h
    width = w * scale
    cues = []
    for q, end, hand, x, y, pitch in glyphs:
        for at, off in note_times(piece, grid, indexed, q, end, hand, pitch):
            cues.append(
                [
                    round(at, 6),
                    round(max(at + 0.085, off), 6),
                    round(x * scale, 3),
                    round(y * scale, 3),
                    hand,
                    pitch,
                ]
            )
    # Work in the nested SVG units. Exclude distant measures from each tile
    # so long performances don't need an enormous, single bitmap.
    inner = root.xpath('.//*[@class="definition-scale"]')[0]
    inner.set("width", "100%")
    inner.set("height", "100%")
    inner.set("preserveAspectRatio", "none")
    measures = []
    for obj in root.xpath('.//*[@class="measure"]'):
        lines = obj.xpath('./*[@class="staff"]/*[local-name()="path"]')
        if lines:
            pts = re.findall(r"[ML]\s*(-?[\d.]+)", lines[0].get("d", ""))
            if len(pts) >= 2:
                measures.append((obj, float(pts[0]), float(pts[-1])))
    tiles = []
    for offset in range(0, int(width) + 1, 1280):
        length = min(width - offset, 1280)
        if length <= 0:
            break
        left, right = offset / scale, (offset + length) / scale
        for obj, x0, x1 in measures:
            if x0 > right + 4000 or x1 < left - 4000:
                obj.set("display", "none")
            else:
                obj.attrib.pop("display", None)
        # Two logical pixels of bleed protect antialiasing at the seams.
        pad = 2
        inner.set("viewBox", f"{left - pad / scale} 0 {(length + 2 * pad) / scale} {h}")
        root.set("viewBox", f"0 0 {length + 2 * pad} {height}")
        root.set("preserveAspectRatio", "none")
        png = cairosvg.svg2png(
            bytestring=etree.tostring(root),
            output_width=round((length + 2 * pad) * 2),
            output_height=height * 2,
        )
        mask = Image.open(BytesIO(png)).convert("RGBA").getchannel("A")
        ink = Image.new("RGBA", mask.size, (239, 237, 255, 0))
        ink.putalpha(mask)
        name = f"ribbon-{len(tiles) + 1:04d}.png"
        ink.save(directory / name)
        tiles.append(dict(image=name, x=offset, w=length))
    return dict(
        tiles=tiles,
        notes=sorted(cues),
        radius=round(111 * scale, 4),
        height=height,
        width=width,
    )
