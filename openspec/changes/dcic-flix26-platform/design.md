# Design

## Context

Ver `proposal.md - Why`. El repositorio está vacío (solo `LICENSE` y `openspec/`; falta `dataset/`), así que este diseño define la arquitectura completa antes de implementar. Los requisitos de comportamiento están en las delta specs de `specs/`; este documento explica las decisiones técnicas para cumplirlos.

Restricciones que moldean el diseño:

- Un único `docker compose up --build`, sin pasos manuales.
- MongoDB y RabbitMQ con imágenes oficiales, dentro del compose.
- El frontend no puede resolver ni alcanzar MongoDB a nivel de red.
- Ingesta de votos/reseñas obligatoriamente asincrónica por RabbitMQ.
- Recomendaciones `< 100 ms` sin recómputo por petición.
- Ciclo cold/warm start explícito y observable.
- Integración de LLM obligatoria (al menos imputación semántica de ratings).

## Goals / Non-Goals

**Goals:**

- Topología de 9 contenedores con responsabilidades cohesivas y subredes de mínimo privilegio.
- Un único dueño del estado del ciclo de vida, observable por el frontend.
- Ingesta asincrónica sin pérdida de mensajes, idempotente y con deduplicación de votos.
- Saneamiento auditable con reglas determinísticas + LLM y fallback resiliente.
- Recomendador híbrido precomputado, persistido, con carga tibia instantánea.
- Frontend React (Next.js) completo, con gating de estado y `/audit` oculta.
- Reproducibilidad: el stack debe completar cold start aunque el LLM no esté disponible.

**Non-Goals:**

- Autenticación real / gestión de cuentas: la identidad es un selector de usuario sintético.
- Escalado horizontal o alta disponibilidad multi-réplica.
- Fine-tuning de modelos o despliegue en Kubernetes/cloud.
- Edición de catálogo por usuarios; la escritura de usuario se limita a votos/reseñas.
- Traducción/chat obligatorios: son valor agregado, con degradación controlada.

## Decisions

### D1. Servicios y topología de red

Nueve contenedores: `frontend`, `backend`, `ingest-worker`, `cleaning-agent`, `audit-service`, `recommender`, `llm`, `mongodb`, `rabbitmq`. Merge del modelo pedido (`frontend/backend/DB/saneamiento/RabbitMQ/recomendador/LLM/auditoría`) con separación de la ingesta en un worker.

```
                         [ Browser ]
                              |  HTTP
  ========================== fe_net ==========================
     [ frontend: Next.js ]  --->  [ backend: API/BFF ]
  ========================= svc_net ==========================
          backend ---> audit-service
          backend ---> recommender
  ======================== data_net ==========================
     backend            ---> mongodb
     ingest-worker      ---> mongodb
     cleaning-agent     ---> mongodb
     audit-service      ---> mongodb
     recommender        ---> mongodb
  ========================== mq_net ==========================
     backend (publish)        ---> rabbitmq
     ingest-worker            <---  rabbitmq
     cleaning-agent (publish) --->  rabbitmq
     recommender              <---  rabbitmq
  ========================= llm_net ==========================
     cleaning-agent ---> llm (Ollama)
     recommender/chat ---> llm (Ollama)
```

`mongodb` sólo vive en `data_net`; `frontend` sólo en `fe_net`. Por eso el frontend no comparte red con `mongodb` y no puede resolver su host: cumple el requisito mandatorio. `backend` es el único punto de entrada del frontend y media todo acceso.

Alternativas: (a) un único backend monolítico que también consuma la cola — descartado porque la rúbrica premia desacoplar la ingesta; (b) `catalog-api` separado — descartado para no multiplicar servicios sin beneficio evaluable; el backend asume lectura de catálogo.

### D2. Cada servicio es independiente: se comparten contratos, no código

Cada servicio de aplicación tiene su propio código base, manifiesto de dependencias e imagen. En particular, `ingest-worker` es un servicio independiente de `backend` y no reutiliza su imagen ni su código.

Stack por servicio:

| Servicio | Lenguaje | Manifiesto |
|---|---|---|
| `frontend` | TypeScript (Next.js) | `package.json` |
| `backend` | TypeScript (Node, Fastify) | `package.json` |
| `ingest-worker` | TypeScript (Node) | `package.json` |
| `audit-service` | TypeScript (Node, Fastify) | `package.json` |
| `cleaning-agent` | Python 3.12 | `pyproject.toml` |
| `recommender` | Python 3.12 (FastAPI) | `pyproject.toml` |

Lo que se comparte entre servicios son **contratos versionados**, no implementaciones:

- Envelope y payloads de eventos (D4), con el campo `version` para evolucionarlos sin romper consumidores.
- Esquema de las colecciones (D5).
- La regla de deduplicación de votos `(userId, movieId)`, que aplican `cleaning-agent` (Python) e `ingest-worker` (TypeScript), cada uno con su propio código.

Cada servicio valida los contratos con sus propias herramientas (zod en TypeScript, pydantic en Python). Las utilidades comunes, como la conexión a Mongo, el logger o los esquemas, se duplican a propósito. Son pocas líneas y repetirlas evita acoplar los ciclos de build y deploy.

Alternativas: (a) que `ingest-worker` comparta imagen con `backend`, con otro entrypoint — descartada porque cualquier cambio en uno obliga a reconstruir y desplegar el otro, porque el worker cargaría dependencias que no usa (Fastify, código HTTP) y porque desdibuja el desacople de la ingesta asincrónica; (b) una librería interna compartida — descartada porque los servicios están en dos lenguajes y porque introduce acoplamiento de versiones entre servicios.

### D3. Estado del ciclo de vida: un dueño, una colección

`system_status` (documento único en MongoDB) es la fuente de verdad. `cleaning-agent` y `recommender` escriben transiciones; `backend` la lee y la expone en `/api/status`. El frontend la consulta por polling (~2 s) para banner y gating.

```
BOOTSTRAPPING --> CLEANING --> INDEXING --> READY
      \______________ warm (marcador + artefactos) ______________/
```

Detección warm:
- `cleaning-agent` busca `cleaning_runs` con `status=completed` y fingerprint del dataset. Si existe → no limpia y publica `data.clean.ready`.
- `recommender` detecta artefactos válidos en el volumen `rec_artifacts` → los carga y publica `recommender.ready`.

Alternativas: (a) salud por contenedor — descartada porque el healthcheck no expresa readiness de negocio; (b) estado efímero en memoria de cada servicio — descartado porque se pierde entre reinicios y obliga a agregación frágil.

### D4. Contratos de eventos

Exchange `dcicflix.events` tipo topic; colas durables; `eventId` para dedupe; DLX → `q.interactions.dlq`. Consumidor con `manual ack` tras persistir.

| Evento | routing key | Productor → Consumidor |
|---|---|---|
| `interaction.created` | `interaction.created` | backend → ingest-worker |
| `data.clean.ready` | `data.clean.ready` | cleaning-agent → recommender (+backend) |
| `recommender.ready` | `recommender.ready` | recommender → backend |

Envelope: `{ eventId, type, version, occurredAt, payload }`.

### D5. Modelo de datos

- `movies`: documento canónico saneado (`title`, `year:int`, `runtime:int`, `genres:[str]`, `imdb.rating:float`, `plot`, `fullplot`, `cast`, `directors`, `poster`).
- `reviews`: `{ userId, movieId, rating:int, comment, createdAt:Date, eventId }`, índice único `(userId, movieId)`.
- `audit_runs`: `{ runId, startedAt, finishedAt, datasetVersion, status, metrics{rule→count} }`.
- `audit_details`: `{ runId, ruleId, entity, entityId, field, before, after, reason, source: rule|llm, llmModel, confidence }`.
- `cleaning_runs`: marcador de finalización + fingerprint para warm start.
- `system_status`: `{ phase, datasetVersion, updatedAt, progress }`.

Propiedad de escritura: MongoDB es compartido, pero cada colección tiene un dueño explícito. Sólo el dueño escribe y el resto de los servicios sólo lee. Este es el único acoplamiento por datos que se acepta en el sistema.

| Colección | Escribe | Lee |
|---|---|---|
| `movies` | `cleaning-agent` (saneamiento) | `backend`, `recommender` |
| `reviews` | `ingest-worker` (en `READY`); `cleaning-agent` (sólo durante `CLEANING`) | `backend`, `recommender` |
| `audit_runs`, `audit_details` | `cleaning-agent` | `audit-service` |
| `cleaning_runs` | `cleaning-agent` | `cleaning-agent` |
| `system_status` | `cleaning-agent` (`BOOTSTRAPPING → CLEANING → INDEXING`); `recommender` (`INDEXING → READY`) | `backend` |

En `reviews` los dos escritores no se superponen: el gating (D9) y el rechazo del backend impiden publicar interacciones mientras la fase no es `READY`, así que `ingest-worker` no escribe mientras `cleaning-agent` sanea. En `system_status` cada servicio sólo hace las transiciones de su etapa.

### D6. Estrategia de saneamiento y LLM

Pipeline por etapas, cada regla escribe `audit_details` y acumula en `audit_runs.metrics`:

1. Estructura/tipos: dedupe de películas, year/runtime/genres/imdb/title.
2. Semántica/ruido: spam, fechas, huérfanas, votos duplicados.
3. Imputación con LLM de `rating: null` con texto: prompt de sentimiento → entero 1..5 + justificación; validación estricta de rango; persistencia de `before=null`, `after=n`, `reason`.

Resiliencia: si el LLM no responde o devuelve salida inválida, se aplica un fallback determinístico (léxico de sentimiento local) **registrado como `source=fallback`**, sin bloquear el arranque ni romper el contrato (nunca fuera de 1..5). La integración LLM es obligatoria y se usa cuando está disponible; el fallback garantiza reproducibilidad del `docker compose up`.

Alternativas: (a) API externa — descartada por dependencia de red/credenciales en la evaluación; (b) modelo grande local — descartado por tamaño/tiempo de cold start; se usa un SLM vía Ollama.

### D7. Motor de recomendaciones híbrido precomputado

```
 ratings limpios --> Surprise SVD --> top-N por usuario (2000) --+
                                                                 +--> dicts en memoria
 metadata soup  --> TF-IDF + coseno --> top-K vecinos por movie --+    endpoints O(1)
```

- Personalizadas: SVD sobre ratings saneados, top-N precomputado por los 2000 usuarios.
- Similares: TF-IDF sobre metadata soup (genres + directors + cast + plot) → top-K por película.
- Re-ranking con baseline IMDb ponderado; respaldo para usuarios/películas frías.
- Artefactos (pickle/JSON) persistidos en `rec_artifacts`; warm load en segundos.
- Endpoints leen dicts en memoria; benchmark de arranque valida `< 100 ms`.

Alternativas: NCF/grafos/embeddings — mayor costo de entrenamiento y riesgo de cold start sin mejora evaluable clara; SVD + TF-IDF cubre bien el catálogo y la rúbrica.

### D8. Frontend React con Next.js (sin Vite)

Next.js (App Router) servido en modo standalone dentro del contenedor. El cliente consume `/api` a través del backend (proxy desde el servidor Next o llamadas del cliente a la ruta del backend). Sin acceso directo a Mongo. Rutas: `/` (catálogo + "Recomendadas para vos"), `/movie/[id]` (detalle + similares + voto), `/audit` (oculta, no enlazada). Estado de sesión de usuario activo en cliente.

### D9. Gating de estado en el frontend

El frontend deriva la habilitación de `/api/status`. En fases no listas: catálogo, posters, descripciones y reseñas habilitados; recomendaciones en espera; formulario de voto deshabilitado con mensaje. Al pasar a `READY` se desbloquea sin recargar (polling + re-render).

### D10. Degradación del LLM en la UX

Traducción y chat consultan al LLM a través del backend; con timeout y mensaje de no disponibilidad si falla. Las traducciones pueden cachearse en Mongo para reducir llamadas y latencia (deferible, ver Open Questions).

## Risks / Trade-offs

- **Cold start largo** (saneamiento + indexación sobre ~20k/61k) → progreso observable vía `system_status`; pipeline por etapas; índice y artefactos persistidos para que el warm start sea rápido.
- **LLM no disponible / lento** → fallback determinístico y timeouts; nunca bloquea `docker compose up`.
- **Latencia del recomendador** → precompute + dicts en memoria; prohibido recómputo por request; benchmark de arranque.
- **Pérdida de mensajes** → colas y exchange durables, manual ack post-persistencia, DLX/DLQ, idempotencia por `eventId`.
- **Votos duplicados** → índice único `(userId,movieId)` + regla determinística de resolución compartida entre agente y worker.
- **Fragilidad de orden de arranque** → healthchecks + reintentos con backoff; el estado de negocio se maneja con eventos, no con `depends_on` rígido.
- **Frontend intentando acceder a Mongo** → aislamiento de red (sólo `fe_net`), verificado con un test de resolución de host fallida.
- **Tamaño de imágenes** (Ollama/modelo, Python ML) → imágenes específicas y volúmenes de modelo; build cacheado; modelo pequeño.

## Migration Plan

Greenfield; no hay migración de datos ni rollback de producción. Orden de construcción (detalle en `tasks.md`):

1. Esqueleto compose + redes + volúmenes + healthchecks; test de aislamiento.
2. Seeding + backend de catálogo + frontend browse/detalle.
3. Máquina de estados + banner/gating (con stubs).
4. Ingesta async end-to-end (publisher + worker + DLQ).
5. Agente con reglas + auditoría + `data.clean.ready` + warm-skip + `/audit`.
6. Imputación LLM + justificaciones.
7. Recomendador + wire ready + benchmark de latencia.
8. Traducción/chat LLM.
9. Hardening cold/warm, consistencia de código y README.

Rollback conceptual: cada fase deja el stack levantable; si una fase falla, se revierte al último commit con `docker compose up` funcional.

## Open Questions

- ¿Se cachean las traducciones en Mongo o se traducen al vuelo? Afecta latencia y costo de LLM, no las specs ni el approach; se decide en implementación.
- ¿El chat usa sólo el catálogo saneado o también reseñas? Ajuste de prompt; no cambia contratos.
- ¿Se expone un `/healthz` de negocio además de `/api/status`? Detalle operativo deferible.
