from functools import lru_cache

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    host: str = "0.0.0.0"
    port: int = 8001
    mongodb_uri: str
    ollama_url: str = "http://llm:11434"
    ollama_model: str = "qwen2.5:1.5b"
    # Tiempo máximo de la respuesta del LLM. El backend y el proxy del frontend
    # esperan un poco más, para que el error lo devuelva este servicio.
    llm_timeout: float = 45.0
    # La extracción de criterios es opcional: si tarda, se sigue sin ella.
    extract_timeout: float = 10.0
    # Tope total de una respuesta en streaming: al vencer se entrega lo que
    # haya (el backend corta a los 120 s).
    chat_max_seconds: float = 100.0
    # Tope total por texto, reintentos incluidos (el backend corta a los
    # 100 s). Una sinopsis larga son ~300 tokens de salida (~30 s en CPU).
    translate_timeout: float = 85.0
    max_history: int = 10
    max_candidates: int = 6
    # Cada cuánto se recarga el índice de títulos (el saneamiento los modifica).
    titles_ttl_seconds: int = 600


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
