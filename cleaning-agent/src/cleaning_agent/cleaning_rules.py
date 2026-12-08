from __future__ import annotations

import re
from datetime import UTC, date, datetime
from typing import Any

_YEAR_RE = re.compile(r"(?<!\d)(\d{4})(?!\d)")
_RUNTIME_RE = re.compile(r"^\s*(-?\d+)\s*(?:min(?:ute)?s?)?\s*$", re.IGNORECASE)
_SPAM_VALUES = {
    "asdf",
    "lorem ipsum",
    "n/a",
    "na",
    "none",
    "null",
    "test",
    "testing",
}
_PUNCTUATION_ONLY_RE = re.compile(r"^[\W_…]+$", re.UNICODE)
_DATE_FORMATS = (
    "%Y-%m-%d",
    "%Y/%m/%d",
    "%m/%d/%Y",
    "%d/%m/%Y",
    "%Y-%m-%d %H:%M:%S",
    "%m/%d/%Y %H:%M:%S",
)


def normalize_title(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    title = " ".join(value.split())
    return title or None


def normalize_year(value: Any, *, current_year: int | None = None) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        year = value
    elif isinstance(value, float) and value.is_integer():
        year = int(value)
    elif isinstance(value, str):
        match = _YEAR_RE.search(value)
        if match is None:
            return None
        year = int(match.group(1))
    else:
        return None

    upper_bound = current_year if current_year is not None else datetime.now(UTC).year + 1
    return year if 1888 <= year <= upper_bound else None


def normalize_runtime(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        runtime = value
    elif isinstance(value, float) and value.is_integer():
        runtime = int(value)
    elif isinstance(value, str):
        match = _RUNTIME_RE.fullmatch(value)
        if match is None:
            return None
        runtime = int(match.group(1))
    else:
        return None
    return runtime if runtime > 0 else None


def normalize_genres(value: Any) -> list[str]:
    candidates = value.split(",") if isinstance(value, str) else value
    if not isinstance(candidates, list):
        return []

    genres: list[str] = []
    seen: set[str] = set()
    for candidate in candidates:
        if not isinstance(candidate, str):
            continue
        genre = " ".join(candidate.split())
        key = genre.casefold()
        if genre and key not in seen:
            genres.append(genre)
            seen.add(key)
    return genres


def normalize_imdb_rating(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        try:
            rating = float(value.strip())
        except ValueError:
            return None
    elif isinstance(value, (int, float)):
        rating = float(value)
    else:
        return None
    if not 0 <= rating <= 10:
        return None
    return rating


def normalize_review_rating(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        try:
            number = float(value.strip())
        except ValueError:
            return None
    elif isinstance(value, (int, float)):
        number = float(value)
    else:
        return None
    if not number.is_integer():
        return None
    rating = int(number)
    return rating if 1 <= rating <= 5 else None


def is_spam_comment(value: Any) -> bool:
    if not isinstance(value, str):
        return True
    comment = " ".join(value.split()).casefold()
    return not comment or comment in _SPAM_VALUES or bool(_PUNCTUATION_ONLY_RE.fullmatch(comment))


def normalize_review_date(value: Any) -> datetime | None:
    if isinstance(value, dict) and "$date" in value:
        value = value["$date"]
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, date):
        parsed = datetime(value.year, value.month, value.day, tzinfo=UTC)
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        timestamp = float(value)
        if abs(timestamp) >= 100_000_000_000:
            timestamp /= 1000
        try:
            parsed = datetime.fromtimestamp(timestamp, tz=UTC)
        except (OverflowError, OSError, ValueError):
            return None
    elif isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            parsed = datetime.fromisoformat(text)
        except ValueError:
            parsed = None
            for date_format in _DATE_FORMATS:
                try:
                    parsed = datetime.strptime(text, date_format)
                    break
                except ValueError:
                    continue
            if parsed is None:
                return None
    else:
        return None

    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def comparable_values_equal(before: Any, after: Any) -> bool:
    return type(before) is type(after) and before == after
