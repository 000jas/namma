"""Executed inside the configured Colab Enterprise CUDA runtime."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from google.cloud import storage


def execute(bucket_name, prefix, source_commit):
    bucket = storage.Client().bucket(bucket_name)
    job = Path(tempfile.mkdtemp(prefix="namma-"))
    source = job / "source"
    subprocess.run(["git", "clone", "--quiet", "https://github.com/000jas/namma", str(source)], check=True)
    subprocess.run(["git", "-C", str(source), "checkout", "--quiet", source_commit], check=True)
    manifest = json.loads(bucket.blob(prefix + "/submission.json").download_as_bytes())
    (job / "inputs").mkdir()
    (job / "job.json").write_text(json.dumps(manifest))
    for index, item in enumerate(manifest["files"]):
        if not item["plan"]:
            name = f'{index}.{item["ext"]}'
            bucket.blob(prefix + "/inputs/" + name, generation=int(item["generation"])).download_to_filename(job / "inputs" / name)
    env = {**os.environ, "PYTHONPATH": str(source), "NAMMA_TRAIN_PYTHON": sys.executable}
    process = subprocess.Popen([sys.executable, "-u", str(source / "namma-space/reconstruction/run.py"), str(job)],
                               env=env, stdout=subprocess.PIPE, text=True)
    for line in process.stdout:
        print(line, end="", flush=True)
        if line.strip() == "NAMMA_PHASE reconstruction":
            bucket.blob(prefix + "/phase").upload_from_string("reconstruction")
    if process.wait():
        raise RuntimeError("RoomSplat reconstruction failed. See notebook execution logs.")
    model = job / "viewer/scene.splat"
    if not 32 <= model.stat().st_size <= 160 * 1024**2 or model.stat().st_size % 32:
        raise ValueError("Invalid or oversized model.")
    for name in ["cameras.json", "scene.splat"]:
        bucket.blob(prefix + "/viewer/" + name).upload_from_filename(job / "viewer" / name)
