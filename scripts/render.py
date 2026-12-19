#!/usr/bin/env python3
"""Render Starlight Piano without uploading music or using a web service."""

import argparse
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path

from engrave import pages, ribbon, write_score
from fingering import plan
from piece import load, write_midi
from sound import play

HERE = Path(__file__).resolve().parent


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path)
    p.add_argument("--out", type=Path, required=True, help="dedicated output folder")
    p.add_argument("--bpm", type=float, help="override quarter-note BPM")
    p.add_argument(
        "--split",
        type=int,
        help="first MIDI pitch for right hand, overrides track hints",
    )
    p.add_argument(
        "--grid",
        type=int,
        choices=(2, 3, 4, 6, 8),
        default=4,
        help="notation divisions per quarter",
    )
    p.add_argument(
        "--threshold", type=float, default=0.70, help="audio attack threshold"
    )
    p.add_argument(
        "--recording",
        type=Path,
        help="retain original recording, already synchronized unless --align is given",
    )
    p.add_argument(
        "--note-times",
        type=Path,
        help="supply exact per-note JSON times for MusicXML and --recording",
    )
    p.add_argument(
        "--start",
        type=float,
        default=0,
        help="first playback second of a video excerpt",
    )
    p.add_argument(
        "--engine",
        choices=["auto", "basic", "piano"],
        default="auto",
        help="auto uses piano if installed locally",
    )
    p.add_argument(
        "--piano-model", type=Path, help="path to verified optional piano ONNX file"
    )
    p.add_argument(
        "--include-pedal",
        action="store_true",
        help="include inferred pedal candidates in MIDI after review",
    )
    p.add_argument(
        "--align",
        action="store_true",
        help="align the score to matching attacks in --recording",
    )
    p.add_argument(
        "--view",
        choices=["classic", "floating"],
        default="classic",
        help="fixed systems or a continuously following score",
    )
    p.add_argument(
        "--fifths",
        type=int,
        choices=range(-7, 8),
        help="key signature for newly engraved scores, negative for flats",
    )
    p.add_argument(
        "--hands",
        choices=["crystal", "simple"],
        help="synthesized hands (default crystal). Cannot be combined with --keyboard-crop",
    )
    p.add_argument(
        "--steady-camera",
        action="store_true",
        help="lock the piano camera while retaining wrist and finger motion",
    )
    p.add_argument(
        "--no-current",
        action="store_true",
        help="disable crystal finger filaments but keep contact lights",
    )
    p.add_argument(
        "--keyboard-crop",
        type=str,
        metavar="X:Y:W:H",
        help="use the keyboard and hands from the corresponding input video or --recording",
    )
    p.add_argument(
        "--keyboard-tilt",
        type=float,
        default=0.0,
        help="rectify a slanted keyboard before cropping, in source pixels per side",
    )
    p.add_argument("--sf2", type=Path, help="custom GM instrument bank")
    p.add_argument("--fps", type=int, choices=(24, 25, 30, 50, 60), default=30)
    p.add_argument("--size", choices=("720", "1080"), default="720")
    p.add_argument("--meteors", choices=("off", "sparse", "normal"), default="normal")
    p.add_argument("--seconds", type=float, help="render only this many seconds")
    p.add_argument(
        "--prepare-only", action="store_true", help="stop before video encoding"
    )
    p.add_argument(
        "--force",
        action="store_true",
        help="replace earlier outputs in the specified folder",
    )
    a = p.parse_args()
    source = a.input.resolve()
    if not source.is_file():
        p.error("input file does not exist")
    if a.bpm is not None and not 5 <= a.bpm <= 480:
        p.error("BPM must be 5–480")
    if not 0.1 <= a.threshold <= 0.95 or (
        a.seconds is not None and not 0.1 <= a.seconds <= 21600
    ):
        p.error("invalid threshold or seconds")
    if not math.isfinite(a.start) or a.start < 0:
        p.error("--start must be a nonnegative time")
    if a.note_times and (not a.recording or a.align or not a.note_times.is_file()):
        p.error(
            "--note-times requires a JSON map and --recording, and replaces --align"
        )
    if a.align and not a.recording:
        p.error("--align needs --recording and a matching score or MIDI")
    if a.engine == "basic" and a.piano_model:
        p.error("Use --engine piano with --piano-model")
    footage = None
    if a.keyboard_crop and a.hands:
        p.error("--hands and --keyboard-crop select different hand sources")
    if (a.steady_camera or a.no_current) and (a.keyboard_crop or a.hands == "simple"):
        p.error("--steady-camera and --no-current are for crystal hands only")
    if a.keyboard_tilt and not a.keyboard_crop:
        p.error("--keyboard-tilt requires --keyboard-crop")
    if a.keyboard_crop:
        from footage import inspect_video

        try:
            footage = inspect_video(
                (a.recording or source).resolve(), a.keyboard_crop, a.keyboard_tilt
            )
        except (ValueError, OSError, subprocess.CalledProcessError) as error:
            p.error(str(error))
    out = a.out.resolve()
    if source.parent == out or out.is_file():
        p.error("use a separate output directory")
    if out.exists() and any(out.iterdir()) and not a.force:
        p.error("output folder is not empty. Use a new path or --force")
    for binary in ["ffmpeg", "ffprobe", "node"] if not a.prepare_only else []:
        if not shutil.which(binary):
            p.error("Missing " + binary)
    out.mkdir(parents=True, exist_ok=True)
    piece = load(source, a.bpm, a.split, a.threshold, a.engine, a.piano_model)
    if a.fifths is not None:
        if piece.written is not None:
            p.error("Retain the written key signature in MusicXML")
        piece.fifths = a.fifths
    alignment = None
    if a.recording:
        if not a.recording.is_file() or a.recording.resolve().parent == out:
            p.error("Provide a separate recording outside the output folder")
        if piece.original_seconds:
            p.error("Use --recording with notes, not with a second audio file")
        info = json.loads(
            subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-select_streams",
                    "a:0",
                    "-show_entries",
                    "stream=codec_type:format=duration",
                    "-of",
                    "json",
                    str(a.recording.resolve()),
                ]
            )
        )
        if not info.get("streams"):
            p.error("The recording has no audio stream")
        duration = float(info["format"]["duration"])
        if a.note_times:
            from note_map import bind_notes

            try:
                alignment = bind_notes(piece, a.note_times, duration)
            except (ValueError, KeyError, TypeError) as error:
                p.error(f"Invalid timing map: {error}")
        elif a.align:
            from follow import align
            from transcribe import analyze

            attacks, duration, _, piece.pedal_candidates, piece.engine = analyze(
                a.recording.resolve(), a.threshold, a.engine, a.piano_model
            )
            alignment = align(piece, attacks, duration)
        elif abs(piece.time(piece.length) - duration) > 1.0:
            piece.warnings.append(
                "Score length differs from recording by more than 1s. Review sync before sharing"
            )
        piece.duration = duration
    if piece.engine == "piano":
        candidates = [
            {"time": round(time, 6), "cc64": value}
            for time, value in piece.pedal_candidates
        ]
        (out / "pedal-candidates.json").write_text(
            json.dumps(candidates, indent=1), encoding="utf-8"
        )
        if piece.pedal_candidates:
            if piece.pedals:
                piece.warnings.append(
                    "Preserved written MIDI pedal. Inferred CC64 saved separately."
                )
            elif a.include_pedal:
                piece.pedals = [
                    (piece.quarter(t), v) for t, v in piece.pedal_candidates
                ]
                piece.warnings.append(
                    "Included estimated pedal. Verify releases in performance.mid."
                )
            else:
                piece.warnings.append(
                    "Estimated pedal saved for review only. Use --include-pedal to export CC64."
                )
    elif a.include_pedal:
        p.error("--include-pedal requires piano transcription of audio or --align")
    if a.start >= piece.duration:
        p.error("--start exceeds the playback duration")
    length = min(piece.duration - a.start, a.seconds or piece.duration)
    data = plan(
        piece,
        infer_fingers=not footage,
        window=(a.start, a.start + length) if a.start else None,
    )
    if footage:
        data["keyboardSource"] = footage
    write_midi(piece, out / "performance.mid")
    xml = out / "score.musicxml"
    write_score(piece, xml, a.grid)
    data["pages"] = pages(piece, xml, out, a.grid)
    if a.view == "floating":
        data["ribbon"] = ribbon(piece, xml, out, a.grid)
    audio = (
        a.recording.resolve()
        if a.recording
        else source
        if piece.original_seconds
        else out / "piano.wav"
    )
    sound = (
        "source" if a.recording or piece.original_seconds else play(piece, audio, a.sf2)
    )
    frames = math.ceil(length * a.fps)
    data.update(
        fps=a.fps,
        frames=frames,
        duration=length,
        start=a.start,
        tempo=piece.tempo,
        lead=piece.lead,
        view=a.view,
        hands="source" if footage else (a.hands or "crystal"),
        steady=a.steady_camera,
        current=not a.no_current,
        alignment=alignment,
        engine=piece.engine or "score",
        pedals=[[round(piece.time(q), 6), v] for q, v in piece.pedals],
        meter=piece.meter,
        meteors=a.meteors,
        sound=sound,
        warnings=sorted(set(piece.warnings)),
    )
    manifest = out / "timeline.json"
    manifest.write_text(
        json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    print(
        f"{len(piece.notes)} notes / {len(data['pages'])} systems / {sound} / {length:.2f}s",
        flush=True,
    )
    if alignment:
        print(
            f"Alignment: {alignment['matched']}/{alignment['groups']} attack groups matched ({piece.engine})"
        )
    for warning in data["warnings"]:
        print("Review:", warning, file=sys.stderr)
    if a.prepare_only:
        return
    W, H = (1920, 1080) if a.size == "1080" else (1280, 720)
    player = ["node", str(HERE / "stage.js"), str(manifest), str(W)]
    movie = out / "piano.mp4"
    temp = out / "rendering.mp4"
    video_map = ["-map", "0:v:0"]
    if footage:
        from footage import filter_args

        video_map = filter_args(footage, W, H, a.fps, length, start=a.start)
    args = [
        "ffmpeg",
        "-v",
        "error",
        "-nostdin",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        f"{W}x{444 * W // 1280 if footage else H}",
        "-r",
        str(a.fps),
        "-i",
        "pipe:0",
        "-i",
        str(audio),
        *video_map,
        "-map",
        "1:a:0",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "16",
        "-pix_fmt",
        "yuv420p",
        "-threads",
        "3",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-af",
        f"atrim=start={a.start:.9f},asetpts=PTS-STARTPTS,apad",
        "-t",
        f"{frames / a.fps:.8f}",
        "-map_metadata",
        "-1",
        "-movflags",
        "+faststart",
        str(temp),
    ]
    with subprocess.Popen(player, stdout=subprocess.PIPE) as proc:
        try:
            subprocess.run(args, check=True, stdin=proc.stdout)
        finally:
            proc.stdout.close()
        if proc.wait():
            raise RuntimeError("Stage renderer failed")
    streams = json.loads(
        subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(temp)]
        )
    )["streams"]
    if (
        len(streams) != 2
        or int(streams[0]["nb_frames"]) != frames
        or streams[1]["codec_type"] != "audio"
        or abs(float(streams[1].get("duration", 0)) - frames / a.fps) > 0.05
    ):
        raise RuntimeError("Video verification failed")
    temp.replace(movie)
    print(movie)


if __name__ == "__main__":
    main()
