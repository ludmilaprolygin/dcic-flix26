# Proposal

## Why

La cátedra de Tópicos Avanzados de Desarrollo Web (DCIC-UNS) exige construir **DCIC-Flix26**, una plataforma de catálogo cinematográfico que demuestre ingeniería de sistemas distribuidos de punta a punta con un único `docker compose up --build`. Hoy el repositorio está vacío (solo `LICENSE` y `openspec/`, sin `dataset/`), por lo que necesitamos una arquitectura integral y un plan ejecutable antes de escribir código.

El desafío no es una función aislada: hay que coordinar microservicios heterogéneos, aislar redes, absorber interacciones por un broker, sanear datos con reglas + LLM, precomputar recomendaciones de baja latencia y manejar con elegancia el arranque en frío vs. el tibio.

## What Changes

- Se define una arquitectura de **9 contenedores** orquestados por Docker Compose: `frontend`, `backend`, `ingest-worker`, `cleaning-agent`, `audit-service`, `recommender`, `llm`, `mongodb`, `rabbitmq`.
- Se segmenta la red en cinco subredes (`fe_net`, `svc_net`, `data_net`, `mq_net`, `llm_net`) de modo que **el frontend no comparte red con MongoDB y no puede resolver su host**.
- Se incorpora un **ciclo de vida de estado** (`BOOTSTRAPPING → CLEANING → INDEXING → READY`) con detección de arranque en frío y tibio, persistido en volúmenes de Docker.
- Se implementa ingesta asincrónica de votos/reseñas vía **RabbitMQ** (publica el backend, persiste un `ingest-worker` desacoplado) con idempotencia, deduplicación y cola de mensajes muertos.
- Se implementa un **agente de saneamiento** con reglas determinísticas, **imputación de ratings nulos mediante LLM** y registro de auditoría (métricas macro + detalle antes/después con justificación).
- Se implementa un **motor de recomendaciones híbrido precomputado** (SVD colaborativo + TF-IDF de contenido) con endpoints en memoria de latencia `< 100 ms` y carga instantánea en arranque tibio.
- Se implementa el **frontend React con Next.js** (sin Vite): catálogo, detalle, selector de usuario, envío de interacciones, banner/gating de estado transitorio, ruta oculta `/audit` y capacidades LLM opcionales (traducción multilingüe y chat cinéfilo).
- Se expone una **API de auditoría read-only** (`audit-service`) proxyada por el backend para la vista `/audit`.
- No hay código previo que romper: todo es capacidad nueva.

## Capabilities

### New Capabilities

- `infrastructure/orchestration`: compose único, subredes, volúmenes, healthchecks, orden de arranque y aislamiento de red del frontend.
- `data/seeding`: carga idempotente del dataset de la cátedra en MongoDB vía `/docker-entrypoint-initdb.d/` e índices.
- `services/event-contracts`: envelope de eventos, exchange/colas, routing keys, DLX/DLQ y versionado de contratos.
- `services/backend-api`: API pública (catálogo, detalle, reviews, usuarios, status, proxy de recomendaciones) y publicación de interacciones.
- `services/interaction-ingest`: consumo asincrónico y persistencia segura de votos/reseñas, idempotencia y deduplicación.
- `services/cleaning-agent`: reglas de saneamiento, imputación LLM, auditoría, evento `data.clean.ready` y salto en arranque tibio.
- `services/audit-service`: API read-only de auditoría (métricas macro y detalle) para la ruta `/audit`.
- `services/recommender`: entrenamiento/precómputo, persistencia de artefactos, endpoints de baja latencia y manejo de cold/warm start.
- `services/llm-integration`: contrato con el LLM (sentimiento para imputación, traducción y chat cinéfilo) y modo fallback.
- `frontend/catalog-experience`: exploración de catálogo, filtros/búsqueda, ficha de detalle, reseñas y selector de usuario.
- `frontend/interactions`: voto + comentario unificados con envío asincrónico y feedback de estado.
- `frontend/system-status`: banner de estado transitorio y habilitación/restricción de funciones según `READY`.
- `frontend/audit-view`: ruta oculta `/audit` con tablero macro e inspección de detalles de saneamiento.
- `frontend/llm-features`: traducción multilingüe de contenidos y asistente cinéfilo conversacional.

### Modified Capabilities

- _Ninguna_: no existen specs previas en `openspec/specs/`.

## Impact

- **Repositorio**: se crean carpetas por servicio, `docker-compose.yml`, `dataset/` (scripts de init) y `README.md`.
- **Infraestructura**: imágenes oficiales `mongo` y `rabbitmq`; Ollama para LLM; volúmenes persistentes para datos, colas, modelos y artefactos.
- **Datos**: colecciones `movies`, `reviews`, `audit_runs`, `audit_details`, `system_status`, `cleaning_runs` e índices asociados.
- **APIs**: contrato REST del backend, endpoints de recomendación, endpoints de auditoría y contrato de eventos RabbitMQ.
- **Riesgos**: tiempo de cold start (dataset ~20k + 61k), disponibilidad del modelo LLM y latencia del recomendador; todos mitigados por diseño (fallback determinístico, artefactos persistidos, precompute).
