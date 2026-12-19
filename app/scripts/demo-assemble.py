"""Turn demo-labels.mjs's frames into demo-labels.mp4 + demo-labels.srt.

    python scripts/demo-assemble.py [outDir]

Each scene is squeezed (or stretched) to the length the plan gives it: frame
by frame, a scene's real start..end is mapped onto its planned seconds, and
the screen in between is simply not shown. Uses the ffmpeg binary that the
`imageio-ffmpeg` pip package ships, so nothing needs installing system-wide.
"""

import json
import os
import subprocess
import sys

import imageio_ffmpeg

FPS = 30


def srt_time(seconds):
    ms = round(seconds * 1000)
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"


def main(out):
    timeline = json.load(open(os.path.join(out, "timeline.json"), encoding="utf-8"))
    frames, scenes = timeline["frames"], timeline["scenes"]
    if not frames or not scenes:
        sys.exit("nothing recorded")

    # For each output frame, the last screencast frame painted at or before
    # the matching moment of the recording.
    picks = []
    for scene in scenes:
        real = max(scene["end"] - scene["start"], 1e-3)
        count = round(scene["seconds"] * FPS)
        for k in range(count):
            moment = scene["start"] + real * k / count
            shown = frames[0]["file"]
            for frame in frames:
                if frame["t"] > moment:
                    break
                shown = frame["file"]
            picks.append(shown)

    concat = os.path.join(out, "concat.txt")
    with open(concat, "w", encoding="utf-8") as fh:
        for name in picks:
            fh.write(f"file 'frames/{name}'\nduration {1 / FPS:.6f}\n")
        fh.write(f"file 'frames/{picks[-1]}'\n")   # concat needs the last one twice

    video = os.path.join(out, "demo-labels.mp4")
    subprocess.run([
        imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error",
        "-f", "concat", "-safe", "0", "-i", concat,
        "-vf", f"fps={FPS},format=yuv420p", "-c:v", "libx264", "-crf", "18",
        "-preset", "slow", "-movflags", "+faststart", video,
    ], check=True)

    with open(os.path.join(out, "demo-labels.srt"), "w", encoding="utf-8") as fh:
        at = 0.0
        for i, scene in enumerate(scenes, 1):
            fh.write(f"{i}\n{srt_time(at)} --> {srt_time(at + scene['seconds'])}\n"
                     f"{scene['caption']}\n\n")
            at += scene["seconds"]
    print(f"{video}  ({at:.0f} s, {len(scenes)} scenes)")


if __name__ == "__main__":
    main(os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "demo-out"))
