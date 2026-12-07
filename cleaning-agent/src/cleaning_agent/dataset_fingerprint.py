from __future__ import annotations

import hashlib
from pathlib import Path

SEED_FILES = ("movies.json.gz", "reviews.json.gz")


def compute_dataset_fingerprint(dataset_dir: Path) -> str:
    digest = hashlib.sha256()
    digest.update(b"dcic-flix26-seed-v1\0")

    for filename in SEED_FILES:
        seed_path = dataset_dir / filename
        if not seed_path.is_file():
            raise FileNotFoundError(f"Required dataset seed file not found: {seed_path}")

        digest.update(filename.encode("utf-8"))
        digest.update(b"\0")
        with seed_path.open("rb") as seed_file:
            while chunk := seed_file.read(1024 * 1024):
                digest.update(chunk)

    return f"sha256:{digest.hexdigest()}"
