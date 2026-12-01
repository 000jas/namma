"""Private RoomSplat job entry point. Install the parent roomsplat package on the worker."""
import json
import os
from pathlib import Path
import subprocess
import sys

MAX_FRAMES = 240
MAX_SECONDS = 180


def media(command, *args):
    result = subprocess.run([command, "-v", "error", *args], check=True, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, text=True, timeout=180)
    return result.stdout


def prepare(directory):
    files = json.loads((directory / "job.json").read_text())["files"]
    images = directory / "images"
    images.mkdir()
    for index, file in enumerate(files):
        if file["plan"]:
            continue
        path = directory / "inputs" / f'{index}.{file["ext"]}'
        video = file["ext"] in ("mp4", "mov")
        demuxer = "mov" if video else "image2"
        source = ["-protocol_whitelist", "file", "-f", demuxer]
        if video:
            duration = float(media("ffprobe", *source, "-show_entries", "format=duration", "-of",
                             "default=noprint_wrappers=1:nokey=1", str(path)).strip())
            if not 0 < duration <= MAX_SECONDS:
                raise ValueError("Use videos of up to three minutes each.")
        left = MAX_FRAMES - len(list(images.glob("*.jpg")))
        remaining = sum(not item["plan"] for item in files[index + 1:])
        limit = max(1, min(120, (left - remaining) // (1 + sum(
            item["ext"] in ("mp4", "mov") for item in files[index + 1:])))) if video else 1
        resize = "scale=1600:1600:force_original_aspect_ratio=decrease"
        filters = f"fps={min(2, limit / duration):.8f},{resize}" if video else resize
        media("ffmpeg", "-nostdin", "-threads", "2", "-filter_threads", "2", *source, "-i", str(path),
              "-map", "0:v:0", "-vf", filters, "-q:v", "2",
              "-frames:v", str(limit), "-map_metadata", "-1", str(images / f"{index:03d}_%04d.jpg"))
        if not any(images.glob(f"{index:03d}_*.jpg")):
            raise ValueError(f"Input {index + 1} did not yield any usable images.")
    if len(list(images.glob("*.jpg"))) < 8:
        raise ValueError("Provide at least eight overlapping photos or a longer walkthrough.")

    return images


def run(directory):
    images = prepare(directory)
    print("NAMMA_PHASE reconstruction", flush=True)
    from roomsplat.config import get_gs_dir
    from roomsplat.pipeline.poses import estimate_poses
    from roomsplat.pipeline.train import train, find_ply
    from roomsplat.pipeline.export import ply_to_splat, write_cameras_json
    estimate_poses(frames_dir=images, output_dir=directory, method="colmap", matcher="exhaustive",
                   camera_model="PINHOLE", undistort=False)
    sparse = directory / "sparse" / "0"
    output = directory / "viewer"
    output.mkdir()
    write_cameras_json(sparse, output)
    if len(json.loads((output / "cameras.json").read_text())["cameras"]) < 8:
        raise ValueError("COLMAP could not register at least eight overlapping views.")
    iterations = int(os.environ.get("NAMMA_GS_ITERATIONS", "7000"))
    model = directory / "model"
    train(directory, model, get_gs_dir(), iterations=iterations, sh_degree=0,
          train_python=os.environ.get("NAMMA_TRAIN_PYTHON"))
    ply_to_splat(find_ply(model, iterations), output / "scene.splat")


if __name__ == "__main__":
    os.umask(0o077)
    run(Path(sys.argv[1]).resolve())
