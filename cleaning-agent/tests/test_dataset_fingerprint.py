from pathlib import Path

import pytest

from cleaning_agent.dataset_fingerprint import compute_dataset_fingerprint


def test_fingerprint_is_stable_and_tracks_both_seed_files(tmp_path: Path) -> None:
    (tmp_path / "movies.json.gz").write_bytes(b"movies seed")
    (tmp_path / "reviews.json.gz").write_bytes(b"reviews seed")

    original = compute_dataset_fingerprint(tmp_path)

    assert original == compute_dataset_fingerprint(tmp_path)
    assert original.startswith("sha256:")

    (tmp_path / "reviews.json.gz").write_bytes(b"changed reviews seed")
    assert compute_dataset_fingerprint(tmp_path) != original


def test_fingerprint_fails_if_a_seed_file_is_missing(tmp_path: Path) -> None:
    (tmp_path / "movies.json.gz").write_bytes(b"movies seed")

    with pytest.raises(FileNotFoundError, match="reviews.json.gz"):
        compute_dataset_fingerprint(tmp_path)
