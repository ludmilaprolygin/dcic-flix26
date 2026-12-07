import re

import pytest

from assistant.criteria import (
    TitleEntry,
    TitleIndex,
    bold_titles,
    embolden,
    extract_genres,
    extract_keywords,
    extract_names,
    extract_years,
    name_pattern,
    unbold,
)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Recomendame una película de ciencia ficción", ["Sci-Fi"]),
        ("algo de terror o suspenso", ["Horror", "Thriller"]),
        ("una comedia romántica", ["Comedy", "Romance"]),
        ("a sci-fi movie", ["Sci-Fi"]),
        ("una historia de amor", []),
        ("una película de acción", ["Action"]),
    ],
)
def test_extract_genres(text, expected):
    assert extract_genres(text) == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("ciencia ficción de los años 90", (1990, 1999)),
        ("algo de los 80", (1980, 1989)),
        ("una de la década del 70", (1970, 1979)),
        ("movies from the 1990s", (1990, 1999)),
        ("thrillers de los 2000", (2000, 2009)),
        ("algo antes de 1960", (None, 1959)),
        ("algo después de 2010", (2010, None)),
        ("una película de 1994", (1994, 1994)),
        ("los 10 mejores thrillers", (None, None)),
        ("recomendame algo", (None, None)),
    ],
)
def test_extract_years(text, expected):
    assert extract_years(text) == expected


@pytest.fixture
def index():
    return TitleIndex(
        [
            TitleEntry("1", "Inception", 2010, 2_000_000),
            TitleEntry("2", "Interstellar", 2014, 1_500_000),
            TitleEntry("3", "Up", 2009, 900_000),
            TitleEntry("4", "Star Wars", 1977, 1_200_000),
            TitleEntry("5", "Star Wars: Episode V - The Empire Strikes Back", 1980, 1_100_000),
            TitleEntry("6", "Alien", 1979, 800_000),
            TitleEntry("7", "Inception", 1990, 10),
        ]
    )


def test_find_mentions(index):
    found = index.find_mentions("¿Qué tienen en común Inception e Interstellar?")
    assert [e.id for e in found] == ["2", "1"]  # el homónimo con más votos


def test_short_titles_need_capital(index):
    assert index.find_mentions("me gusta alien") == []
    assert [e.id for e in index.find_mentions("me gustó Alien")] == ["6"]
    assert index.find_mentions("pick something up") == []


def test_longest_title_wins(index):
    found = index.find_mentions("algo como Star Wars: Episode V - The Empire Strikes Back")
    assert [e.id for e in found] == ["5"]


def test_bold_titles_and_unbold():
    reply = "Te recomiendo **Inception** (2010) y **Fake Movie (1999)**."
    assert bold_titles(reply) == ["Inception", "Fake Movie"]
    assert (
        unbold(reply, {"Fake Movie"}) == "Te recomiendo **Inception** (2010) y Fake Movie (1999)."
    )


def test_extract_keywords():
    assert extract_keywords("ciencia ficción de los 90 con un giro inesperado") == ["twist"]
    assert extract_keywords("algo con viajes en el tiempo y robots") == ["time travel", "robot"]
    assert extract_keywords("una comedia para el domingo") == []


def test_embolden():
    assert embolden('Te recomiendo "Alien Nation" (1996).', "Alien Nation") == (
        "Te recomiendo **Alien Nation** (1996)."
    )
    assert embolden("Mirá **Alien Nation** ya", "Alien Nation") == "Mirá **Alien Nation** ya"


def test_bold_labels_are_not_titles():
    reply = "**Predator 2** (1990)\n- **Sinopsis:** algo\n- **Dirección**: Stephen Hopkins"
    assert bold_titles(reply) == ["Predator 2"]


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Cómo se llama la pelicula donde aparecen Yoda y C3PO?", ["Yoda", "C3PO"]),
        ("Recomendame algo con Tom Hanks", ["Tom Hanks"]),
        ("Quiero una de Terror de los 80", []),
        ("recomendame una comedia", []),
    ],
)
def test_extract_names(text, expected):
    assert extract_names(text) == expected


def test_name_pattern_tolerates_hyphens():
    assert re.search(name_pattern("C3PO"), "R2-D2 and C-3PO flee", re.IGNORECASE)
    assert re.search(name_pattern("Tom Hanks"), "Tom  Hanks", re.IGNORECASE)
    assert not re.search(name_pattern("Yoda"), "Yodalicious", re.IGNORECASE)


def test_title_alias():
    index = TitleIndex(
        [TitleEntry("5", "Star Wars: Episode V - The Empire Strikes Back", 1980, 1_100_000)]
    )
    assert index.lookup("The Empire Strikes Back").id == "5"
    assert [e.id for e in index.find_mentions("me gustó The Empire Strikes Back")] == ["5"]
