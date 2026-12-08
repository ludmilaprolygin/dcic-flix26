from datetime import UTC, datetime

import pytest

from cleaning_agent.cleaning_rules import (
    is_spam_comment,
    normalize_genres,
    normalize_imdb_rating,
    normalize_review_date,
    normalize_review_rating,
    normalize_runtime,
    normalize_title,
    normalize_year,
)


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("  Blade   Runner\t ", "Blade Runner"),
        ("", None),
        (None, None),
    ],
)
def test_normalize_title(value: object, expected: str | None) -> None:
    assert normalize_title(value) == expected


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("1994", 1994),
        ("2015è", 2015),
        (1890, 1890),
        ("1880", None),
        ("not a year", None),
        (-1994, None),
    ],
)
def test_normalize_year(value: object, expected: int | None) -> None:
    assert normalize_year(value, current_year=2026) == expected


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("120 min", 120),
        (120, 120),
        ("-12", None),
        (0, None),
        ("unknown", None),
    ],
)
def test_normalize_runtime(value: object, expected: int | None) -> None:
    assert normalize_runtime(value) == expected


def test_normalize_genres_splits_trims_and_deduplicates() -> None:
    assert normalize_genres(" Action, Drama,action , ") == ["Action", "Drama"]


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("4", 4),
        (" 5 ", 5),
        ("4.0", 4),
        (3, 3),
        (2.0, 2),
        ("4.5", None),
        (0, None),
        (-1, None),
        (6, None),
        (999, None),
        ("none", None),
        (None, None),
        (True, None),
    ],
)
def test_normalize_review_rating(value: object, expected: int | None) -> None:
    assert normalize_review_rating(value) == expected


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("8.4", 8.4),
        (6, 6.0),
        ("11", None),
        ("not rated", None),
    ],
)
def test_normalize_imdb_rating(value: object, expected: float | None) -> None:
    assert normalize_imdb_rating(value) == expected


@pytest.mark.parametrize("comment", ["", "  ", "...", "…", "none", "test", "asdf"])
def test_detects_spam_comments(comment: str) -> None:
    assert is_spam_comment(comment)


def test_keeps_substantive_comment() -> None:
    assert not is_spam_comment("This is a test of a thoughtful movie review.")


def test_normalizes_text_date_to_utc() -> None:
    assert normalize_review_date("2025-09-01T08:57:51+02:00") == datetime(
        2025, 9, 1, 6, 57, 51, tzinfo=UTC
    )
    assert normalize_review_date("not a date") is None
