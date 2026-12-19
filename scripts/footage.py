"""Use a keyboard region from the very same video that supplies the soundtrack."""

import json
import math
import subprocess


def inspect_video(source, crop, tilt):
    try:
        x, y, w, h = map(int, crop.split(":"))
    except ValueError as exc:
        raise ValueError("Specify X:Y:W:H in pixels for the keyboard region.") from exc
    if min(x, y) < 0 or min(w, h) < 2 or any(n % 2 for n in (x, y, w, h)):
        raise ValueError("Use even crop coordinates and positive even dimensions.")
    info = json.loads(
        subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(source)]
        )
    )
    videos = [
        s
        for s in info["streams"]
        if s["codec_type"] == "video"
        and not s.get("disposition", {}).get("attached_pic")
    ]
    audio = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    if not videos or not audio:
        raise ValueError(
            "The performance must be a video containing its own audio track."
        )
    v = videos[0]
    if any(s.get("rotation", 0) for s in v.get("side_data_list", [])):
        raise ValueError(
            "Normalize camera rotation before selecting the keyboard region."
        )
    if x + w > v["width"] or y + h > v["height"]:
        raise ValueError("Keyboard region is outside the video frame.")
    if not math.isfinite(tilt) or abs(tilt) >= v["height"] / 2:
        raise ValueError("Invalid keyboard perspective correction.")
    return {
        "mode": "source",
        "crop": [x, y, w, h],
        "tilt": tilt,
        "sourceSize": [v["width"], v["height"]],
        "stream": v["index"],
        "offset": float(v.get("start_time", 0)) - float(audio.get("start_time", 0)),
        "videoDuration": float(v.get("duration", 0)),
    }


def filter_args(info, width, height, fps, duration, *, start=0):
    """Return FFmpeg options for one directly synchronized lower strip."""
    x, y, w, h = info["crop"]
    tilt = info["tilt"]
    offset = info["offset"]
    if abs(offset) > 0.25:
        raise ValueError(
            "Audio and video start more than 250 ms apart. Check the source edit."
        )
    if (
        info["videoDuration"]
        and info["videoDuration"] + offset + 0.25 < duration + start
    ):
        raise ValueError(
            "The source keyboard is shorter than the audio. Check the source edit."
        )
    bottom = height - 444 * width // 1280
    filters = [f"setpts=PTS-STARTPTS+({offset:.9f})/TB", f"fps={fps}:start_time=0"]
    if start:
        filters.extend([f"trim=start={start:.9f}", "setpts=PTS-STARTPTS"])
    if tilt:
        filters.append(
            f"perspective=x0=0:y0={tilt}:x1=W:y1={-tilt}:x2=0:y2=H+({tilt}):x3=W:y3=H-({tilt}):interpolation=cubic"
        )
    filters.extend(
        [
            f"crop={w}:{h}:{x}:{y}",
            f"scale={width}:{bottom}:flags=lanczos",
            "setsar=1",
            "format=yuv420p",
            "tpad=stop_mode=clone:stop_duration=0.35",
        ]
    )
    graph = (
        "[0:v]format=yuv420p,setsar=1[sky];"
        f"[1:{info['stream']}]" + ",".join(filters) + "[hands];"
        "[sky][hands]vstack=inputs=2:shortest=1[video]"
    )
    return ["-filter_complex_threads", "2", "-filter_complex", graph, "-map", "[video]"]
