"""Extracción determinística de criterios de búsqueda a partir del mensaje.

Todo lo de este módulo es puro (sin Mongo ni LLM) para poder testearlo.
"""

import re
import unicodedata
from dataclasses import dataclass, field

# Géneros canónicos del catálogo (los que usa `movies.genres`).
GENRES = [
    "Action",
    "Adventure",
    "Animation",
    "Biography",
    "Comedy",
    "Crime",
    "Documentary",
    "Drama",
    "Family",
    "Fantasy",
    "Film-Noir",
    "History",
    "Horror",
    "Music",
    "Musical",
    "Mystery",
    "Romance",
    "Sci-Fi",
    "Sport",
    "Thriller",
    "War",
    "Western",
]

# Sinónimos (normalizados: minúsculas y sin tildes) en español e inglés.
_GENRE_SYNONYMS: dict[str, list[str]] = {
    "Action": ["accion", "action"],
    "Adventure": ["aventura", "aventuras", "adventure"],
    "Animation": ["animacion", "animada", "animadas", "animado", "animados", "animation"],
    "Biography": ["biografia", "biografica", "biograficas", "biopic", "biography"],
    "Comedy": ["comedia", "comedias", "comica", "comicas", "comedy"],
    "Crime": ["policial", "policiales", "crimen", "criminal", "crime", "mafia", "gangsters"],
    "Documentary": ["documental", "documentales", "documentary"],
    "Drama": ["drama", "dramas", "dramatica", "dramaticas"],
    "Family": ["familiar", "familiares", "para chicos", "para ninos", "family"],
    "Fantasy": ["fantasia", "fantastica", "fantasticas", "fantasy"],
    "Film-Noir": ["cine negro", "noir"],
    "History": ["historica", "historicas", "historico", "historicos"],
    "Horror": ["terror", "horror", "miedo"],
    "Music": ["musica"],
    "Musical": ["musical", "musicales"],
    "Mystery": ["misterio", "misterios", "mystery"],
    "Romance": ["romantica", "romanticas", "romantico", "romanticos", "romance"],
    "Sci-Fi": [
        "ciencia ficcion",
        "ciencia-ficcion",
        "sci-fi",
        "sci fi",
        "scifi",
        "science fiction",
        "ficcion cientifica",
    ],
    "Sport": ["deporte", "deportes", "deportiva", "deportivas", "sport", "sports"],
    "Thriller": ["suspenso", "suspense", "thriller", "thrillers"],
    "War": ["guerra", "guerras", "belica", "belicas", "war"],
    "Western": ["western", "westerns", "del oeste", "vaqueros"],
}

_GENRE_PATTERNS = [
    (genre, re.compile(r"(?<![a-z])(?:" + "|".join(re.escape(s) for s in syns) + r")(?![a-z])"))
    for genre, syns in _GENRE_SYNONYMS.items()
]


def normalize(text: str) -> str:
    """Minúsculas, sin tildes, signos de puntuación como espacios."""
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    text = re.sub(r"[^a-z0-9'\-]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


@dataclass
class Criteria:
    genres: list[str] = field(default_factory=list)
    year_from: int | None = None
    year_to: int | None = None
    keywords: list[str] = field(default_factory=list)

    def is_empty(self) -> bool:
        return not (self.genres or self.year_from or self.year_to or self.keywords)


def extract_genres(text: str) -> list[str]:
    norm = normalize(text)
    return [genre for genre, pattern in _GENRE_PATTERNS if pattern.search(norm)]


def _decade(two_digits: str) -> int:
    d = int(two_digits)
    return 1900 + d if d >= 20 else 2000 + d


# "los 90" es una década, pero "los 10 mejores" no.
_DECADE_2 = re.compile(
    r"(?:anos|decada de(?:l| los)?|los|de los)\s*'?(\d0)s?(?![0-9])"
    r"(?!\s+(?:mejores|peores|peliculas|pelis|films|titulos|primeras|ultimas|minutos))"
)
_DECADE_4 = re.compile(r"(?:anos|decada de(?:l| los)?|los|de los)\s+(1[89]\d0|20[0-2]0)(?![0-9])")
_DECADE_EN = re.compile(r"(?<![0-9])(1[89]\d0|20[0-2]0)'?s(?![a-z])|(?<![0-9])'?(\d0)'?s(?![a-z])")
_BEFORE = re.compile(
    r"(?:antes de(?:l)?|before|anterior(?:es)? a|previa a)\s+(?:los\s+|del\s+)?(\d{4})"
)
_AFTER = re.compile(
    r"(?:despues de(?:l)?|after|posterior(?:es)? a|desde|a partir de(?:l)?)\s+(?:los\s+|el\s+)?(\d{4})"
)
_YEAR = re.compile(r"(?:de|del|en|in|from|ano)\s+(19\d\d|20\d\d)(?![0-9])")


def extract_years(text: str) -> tuple[int | None, int | None]:
    """Devuelve (desde, hasta) a partir de décadas, años o rangos."""
    norm = normalize(text)
    year_from: int | None = None
    year_to: int | None = None

    if m := _DECADE_4.search(norm):
        start = int(m.group(1))
        year_from, year_to = start, start + 9
    elif m := _DECADE_2.search(norm):
        start = _decade(m.group(1))
        year_from, year_to = start, start + 9
    elif m := _DECADE_EN.search(norm):
        start = int(m.group(1)) if m.group(1) else _decade(m.group(2))
        year_from, year_to = start, start + 9

    if m := _BEFORE.search(norm):
        year_to = int(m.group(1)) - 1
    if m := _AFTER.search(norm):
        year_from = int(m.group(1))

    if year_from is None and year_to is None and (m := _YEAR.search(norm)):
        year_from = year_to = int(m.group(1))

    return year_from, year_to


# Temas frecuentes → términos en inglés para `$text` (las sinopsis están en
# inglés). Evita una llamada extra al LLM en los pedidos más comunes.
_THEMES: dict[str, list[str]] = {
    "twist": [
        "giro inesperado",
        "giros inesperados",
        "giro",
        "vuelta de tuerca",
        "final sorpresa",
        "final inesperado",
        "final sorprendente",
        "twist",
        "twists",
    ],
    "time travel": [
        "viaje en el tiempo",
        "viajes en el tiempo",
        "viajes temporales",
        "time travel",
    ],
    "space": ["espacio", "espacial", "espaciales", "astronauta", "astronautas", "space"],
    "robot": ["robot", "robots", "androide", "androides", "inteligencia artificial", "android"],
    "zombie": ["zombie", "zombies", "zombi", "zombis"],
    "vampire": ["vampiro", "vampiros", "vampire", "vampires"],
    "alien": ["extraterrestre", "extraterrestres", "alienigena", "alienigenas", "aliens"],
    "revenge": ["venganza", "vengarse", "revenge"],
    "heist": ["atraco", "atracos", "robo", "robos", "golpe maestro", "heist", "robbery"],
    "serial killer": ["asesino serial", "asesino en serie", "asesinos seriales", "serial killer"],
    "ghost": ["fantasma", "fantasmas", "casa embrujada", "embrujada", "ghost", "haunted"],
    "dream": ["sueno", "suenos", "dream", "dreams"],
    "dystopian future": ["distopia", "distopico", "distopica", "dystopia", "dystopian"],
    "apocalypse": ["apocalipsis", "post apocaliptico", "postapocaliptico", "fin del mundo"],
    "superhero": ["superheroe", "superheroes", "superhero"],
    "dinosaur": ["dinosaurio", "dinosaurios", "dinosaur"],
    "shark": ["tiburon", "tiburones", "shark"],
    "virtual reality simulation": ["realidad virtual", "simulacion", "virtual reality"],
    "memory amnesia": ["amnesia", "memoria", "recuerdos"],
    "conspiracy": ["conspiracion", "conspiraciones", "conspiracy"],
    "spy": ["espia", "espias", "espionaje", "spy", "spies"],
    "prison": ["prision", "carcel", "prison"],
    "christmas": ["navidad", "navidena", "christmas"],
    "dog": ["perro", "perros", "dog"],
    "boxing": ["boxeo", "boxeador", "boxing"],
    "friendship": ["amistad", "amigos", "friendship"],
    "high school": ["secundaria", "colegio", "adolescentes", "high school"],
}
_THEME_PATTERNS = [
    (term, re.compile(r"(?<![a-z])(?:" + "|".join(re.escape(s) for s in syns) + r")(?![a-z])"))
    for term, syns in _THEMES.items()
]


def extract_keywords(text: str) -> list[str]:
    norm = normalize(text)
    return [term for term, pattern in _THEME_PATTERNS if pattern.search(norm)]


# Palabras que suelen ir con mayúscula sin ser nombres (inicio de oración,
# fórmulas de pedido) y que no conviene buscar en sinopsis ni reparto.
_NOT_NAMES_TEXT = """como cual cuales que quien quienes donde cuando cuanto por para porque recomendame
    recomenda recomendas recomiendame recomienda quiero queria busco buscame decime dime
    conoces sabes sabias hay hola buenas buenos gracias una uno unas unos un el la los las lo
    algo alguna alguno algun pelicula peliculas peli pelis film films serie series me mi mis
    tu te y o u e en de del con sin tambien otra otro otras otros mas menos dame necesito
    estoy tengo esta este esa ese eso esto si no ok dale bueno genial perfecto listo ademas
    pero aunque entonces cine the a an what which who where when how why i movie movies tell
    recommend is are can could do does did and or any some please thanks hi hello"""
_NOT_NAMES = frozenset(_NOT_NAMES_TEXT.split())
_NAME_TOKEN = re.compile(r"[A-Za-zÀ-ÿ0-9][\w'-]*")


def extract_names(text: str, limit: int = 4) -> list[str]:
    """Nombres propios del mensaje (personajes, actores, lugares): palabras con
    mayúscula o con letras y números ("C3PO"); las consecutivas se agrupan
    ("Tom Hanks")."""
    genre_words = {w for syns in _GENRE_SYNONYMS.values() for s in syns for w in s.split()}
    groups: list[list[str]] = []
    prev_end = -2  # fin del último nombre agregado
    for m in _NAME_TOKEN.finditer(text):
        token = m.group(0)
        norm = normalize(token)
        mixed = any(c.isdigit() for c in token) and any(c.isalpha() for c in token)
        if not (
            (token[0].isupper() or mixed)
            and len(norm) >= 3
            and norm not in _NOT_NAMES
            and norm not in genre_words
        ):
            continue
        # Pegado al anterior por un solo espacio: mismo nombre ("Tom Hanks").
        if groups and text[prev_end : m.start()] == " ":
            groups[-1].append(token)
        else:
            groups.append([token])
        prev_end = m.end()
    return list(dict.fromkeys(" ".join(g) for g in groups))[:limit]


def name_pattern(name: str) -> str:
    """Regex tolerante para buscar un nombre: "C3PO" encuentra "C-3PO"."""
    chars = [re.escape(c) for c in normalize(name).replace("-", "").replace("'", "") if c != " "]
    words = normalize(name).split()
    if len(words) > 1:
        return r"\b" + r"\s+".join(re.escape(w) for w in words) + r"\b"
    return r"\b" + r"[-\s]?".join(chars) + r"\b"


def extract_rules(text: str) -> Criteria:
    year_from, year_to = extract_years(text)
    return Criteria(
        genres=extract_genres(text),
        year_from=year_from,
        year_to=year_to,
        keywords=extract_keywords(text),
    )


@dataclass(frozen=True)
class TitleEntry:
    id: str
    title: str
    year: int | None
    votes: int


class TitleIndex:
    """Índice en memoria de títulos para detectar películas nombradas."""

    # Títulos de una palabra que coinciden con palabras comunes generan falsos
    # positivos ("Up", "Her", "Drama"); se exige que sean largos o se escriban
    # con mayúscula en el mensaje original.
    MIN_SINGLE_WORD = 7

    def __init__(self, entries: list[TitleEntry]):
        self.by_norm: dict[str, list[TitleEntry]] = {}
        aliases: dict[str, list[TitleEntry]] = {}
        for entry in entries:
            key = normalize(entry.title)
            if len(key) < 3:
                continue
            self.by_norm.setdefault(key, []).append(entry)
            # "Star Wars: Episode V - The Empire Strikes Back" también se
            # reconoce como "The Empire Strikes Back" (sólo alias de varias palabras).
            parts = re.split(r":\s+|\s+-\s+", entry.title)
            alias = normalize(parts[-1]) if len(parts) > 1 else ""
            if " " in alias and len(alias) >= 8:
                aliases.setdefault(alias, []).append(entry)
        for alias, bucket in aliases.items():
            self.by_norm.setdefault(alias, bucket)  # un título real tiene prioridad
        for bucket in self.by_norm.values():
            bucket.sort(key=lambda e: e.votes, reverse=True)

    def __len__(self) -> int:
        return len(self.by_norm)

    def lookup(self, title: str) -> TitleEntry | None:
        bucket = self.by_norm.get(normalize(title))
        return bucket[0] if bucket else None

    def find_mentions(self, text: str, limit: int = 4) -> list[TitleEntry]:
        """Títulos del catálogo que aparecen en el texto (los más largos primero)."""
        norm = f" {normalize(text)} "
        found: list[str] = []
        for key in self.by_norm:
            if f" {key} " not in norm:
                continue
            # Palabra corta: sólo cuenta si en el original va con mayúscula.
            if (
                " " not in key
                and len(key) < self.MIN_SINGLE_WORD
                and not re.search(rf"(?<!\w){re.escape(self.by_norm[key][0].title)}(?!\w)", text)
            ):
                continue
            found.append(key)
        # Si "star wars" y "star wars episode v" coinciden, queda el más largo.
        found.sort(key=len, reverse=True)
        kept: list[str] = []
        for key in found:
            if not any(f" {key} " in f" {longer} " for longer in kept):
                kept.append(key)
        return [self.by_norm[key][0] for key in kept[:limit]]


_BOLD = re.compile(r"\*\*(.+?)\*\*")
_TRAILING_YEAR = re.compile(r"\s*\((\d{4})\)\s*$")


def _bold_title(raw: str) -> str:
    return _TRAILING_YEAR.sub("", raw).strip(" \"'«»")


def bold_titles(reply: str) -> list[str]:
    """Títulos que el LLM marcó en negrita, sin el año entre paréntesis.

    Ignora rótulos en negrita ("**Sinopsis:**", "**Dirección**: ...").
    """
    titles = []
    for m in _BOLD.finditer(reply):
        raw = m.group(1).strip()
        if raw.endswith(":") or reply[m.end() : m.end() + 1] == ":":
            continue
        titles.append(_bold_title(raw))
    return titles


def unbold(reply: str, titles: set[str]) -> str:
    """Quita la negrita a los títulos indicados."""
    return _BOLD.sub(
        lambda m: m.group(1) if _bold_title(m.group(1)) in titles else m.group(0), reply
    )


def embolden(reply: str, title: str) -> str:
    """Pone en negrita la primera mención de `title` (sacándole comillas)."""
    if re.search(r"\*\*\W*" + re.escape(title), reply, re.IGNORECASE):
        return reply
    pattern = re.compile(r"[\"“«']?(" + re.escape(title) + r")[\"”»']?(?!\w)", re.IGNORECASE)
    return pattern.sub(lambda m: f"**{m.group(1)}**", reply, count=1)
