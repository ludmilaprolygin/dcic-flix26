# DCIC-Flix

Plataforma de catálogo y recomendación de películas compuesta por 11 contenedores orquestados con Docker Compose: frontend Next.js, API/BFF, ingesta asincrónica por RabbitMQ, agente de saneamiento con LLM, servicio de auditoría, recomendador híbrido precomputado y asistente LLM (traducción y chat), sobre MongoDB y Ollama.

## Índice

1. [Ejecución](#1-ejecución)
2. [Arquitectura de redes](#2-arquitectura-de-redes)
3. [Estrategia de limpieza y uso del LLM en el agente](#3-estrategia-de-limpieza-y-uso-del-llm-en-el-agente)
4. [Ruta oculta `/audit`](#4-ruta-oculta-audit)
5. [Motor de recomendaciones](#5-motor-de-recomendaciones)
6. [Integraciones con LLM en la interfaz](#6-integraciones-con-llm-en-la-interfaz)

---

## 1. Ejecución

### Requisitos

- Docker Engine 25+ (los healthchecks usan `start_interval`).
- Docker Compose v2.20+ (usa `depends_on.required: false`).
- ~6 GB libres para imágenes, el volumen de MongoDB y el modelo de Ollama.
- Internet en el **primer** arranque, para descargar el modelo del LLM. Sin internet el stack igual llega a `READY` (ver [§3.3](#33-resiliencia-fallback-sin-llm)).

### Levantar

```sh
docker compose up --build
```

Abrir <http://localhost:3000>. Es el único puerto publicado en el host.

No hace falta ningún paso manual. El `.env` es opcional: sin él, Compose usa credenciales locales por defecto. Para cambiarlas, copiar `.env.example` a `.env`.

| Variable | Default | Uso |
|---|---|---|
| `MONGO_ROOT_USERNAME` / `MONGO_ROOT_PASSWORD` | `dcicflix` / `local-dev-mongo` | Usuario root de MongoDB |
| `RABBITMQ_DEFAULT_USER` / `RABBITMQ_DEFAULT_PASS` | `dcicflix` / `local-dev-rabbitmq` | Usuario de RabbitMQ |
| `OLLAMA_MODEL` | `qwen2.5:1.5b` | Modelo que usan el agente y el asistente |

### Ciclo de vida: cold start y warm start

El estado de negocio vive en el documento `system_status` de MongoDB y el frontend lo consulta por polling a `GET /api/status`:

```
BOOTSTRAPPING ──► CLEANING ──► INDEXING ──► READY
```

| Arranque | Qué pasa |
|---|---|
| **Cold** (`docker compose down -v && docker compose up --build`) | MongoDB carga `dataset/*.json.gz` desde `/docker-entrypoint-initdb.d`, el agente sanea, el recomendador entrena y `llm-init` descarga el modelo. Tarda varios minutos. |
| **Warm** (`docker compose up`, sin borrar volúmenes) | El agente detecta en `cleaning_runs` una corrida completa con el mismo fingerprint del dataset y omite la limpieza. El recomendador carga sus artefactos desde `rec_artifacts`. Queda `READY` en segundos. |

Mientras la fase no es `READY` se puede navegar el catálogo, las fichas y las reseñas. Las recomendaciones quedan en espera y el formulario de voto queda deshabilitado. Al llegar a `READY` se habilitan sin recargar la página.

### Comandos útiles

```sh
docker compose ps                                  # estado y healthchecks
docker compose logs -f cleaning-agent recommender  # progreso del cold start
docker compose exec llm ollama list                # ¿el modelo ya se descargó?
docker compose exec rabbitmq rabbitmqctl list_queues name messages
docker compose down -v                             # reset completo (fuerza cold start)
```

---

## 2. Arquitectura de redes

### Diagrama

```mermaid
flowchart LR
    browser([Navegador]) -- ":3000" --> frontend

    subgraph fe_net["fe_net · único puerto publicado"]
        frontend[frontend<br/>Next.js]
        backend[backend<br/>Fastify API/BFF]
    end

    subgraph svc_net["svc_net · internal"]
        audit[audit-service]
        rec[recommender]
        asst[assistant]
    end

    subgraph data_net["data_net · internal"]
        mongo[(mongodb)]
    end

    subgraph mq_net["mq_net · internal"]
        rabbit[[rabbitmq]]
        ingest[ingest-worker]
    end

    subgraph llm_net["llm_net · con salida a internet"]
        llm[llm<br/>Ollama]
        llminit[llm-init]
        agent[cleaning-agent]
    end

    frontend --> backend
    backend --> audit & rec & asst
    backend --> mongo
    backend -- publish --> rabbit
    rabbit --> ingest --> mongo
    agent --> mongo
    agent -- publish --> rabbit
    rabbit --> rec
    audit & rec & asst --> mongo
    agent & rec & asst --> llm
    llminit --> llm
```

Membresía real de cada servicio (`docker-compose.yml`):

| Servicio | `fe_net` | `svc_net` | `data_net` | `mq_net` | `llm_net` |
|---|:-:|:-:|:-:|:-:|:-:|
| `frontend` | ● | | | | |
| `backend` | ● | ● | ● | ● | |
| `audit-service` | | ● | ● | | |
| `recommender` | | ● | ● | ● | ● |
| `assistant` | | ● | ● | | ● |
| `ingest-worker` | | | ● | ● | |
| `cleaning-agent` | | | ● | ● | ● |
| `mongodb` | | | ● | | |
| `rabbitmq` | | | | ● | |
| `llm`, `llm-init` | | | | | ● |

### Justificación

- **Mínimo privilegio por segmento.** Cada red agrupa un tipo de tráfico: presentación (`fe_net`), servicio a servicio (`svc_net`), datos (`data_net`), mensajería (`mq_net`) e inferencia (`llm_net`). Un contenedor sólo se une a las redes de las dependencias que usa. Así, un servicio comprometido no alcanza nada que no necesite.
- **El frontend no puede llegar a MongoDB.** `frontend` sólo está en `fe_net` y `mongodb` sólo en `data_net`, así que el nombre `mongodb` ni siquiera resuelve desde el frontend:

  ```sh
  docker compose exec frontend getent hosts mongodb   # sin salida, exit code 2
  ```

  El navegador sólo conoce `/api/*` del propio Next.js. Un route handler (`frontend/app/api/[...path]/route.ts`) reenvía esas llamadas al `backend`, que es el único punto de entrada a los datos.
- **Redes `internal: true`.** `svc_net`, `data_net` y `mq_net` no tienen salida a internet ni puertos publicados. Por eso la consola web de RabbitMQ no es accesible desde el host y se usa `rabbitmqctl` desde el contenedor.
- **`llm_net` no es interna.** Ollama necesita internet para que `llm-init` descargue el modelo. Esa salida queda aislada en un segmento al que sólo se unen el LLM y sus tres consumidores, ninguno de los cuales expone puertos.
- **Dependencias blandas.** Sólo MongoDB y RabbitMQ son dependencias rígidas (`condition: service_healthy`). Las demás son `required: false`: el backend llama a los servicios internos con timeout corto y reintentos y responde `503` en la ruta afectada. Una dependencia caída degrada una función, no tumba el stack. `/healthz` es de liveness y nunca falla por una dependencia externa; la readiness de negocio se informa por `/api/status`.

---

## 3. Estrategia de limpieza y uso del LLM en el agente

`cleaning-agent` (Python 3.12) es el dueño de `movies`, de `reviews` mientras dura `CLEANING`, y de `audit_runs`, `audit_details` y `cleaning_runs`.

### 3.1 Idempotencia: ¿hay que limpiar?

Al arrancar, el agente calcula un fingerprint SHA-256 de los archivos semilla (montados en `/dataset` como sólo lectura). Si `cleaning_runs` tiene una corrida `completed` con ese fingerprint y la misma versión de pipeline, omite las reglas y republica `data.clean.ready` con `skipped: true`. La versión de pipeline permite volver a correr una sola vez cuando se agregan o corrigen reglas.

### 3.2 Pipeline por etapas

Cada corrección registra un documento en `audit_details` (`before`, `after`, `reason`, `source`) y suma en `audit_runs.metrics[ruleId]`.

**Etapa 1. Estructura y tipos (`movies`)**

| `ruleId` | Regla | Ejemplos |
|---|---|---|
| `movies.dedupe` | Deduplica por título normalizado y año. Conserva el registro más completo y, ante empate, el `_id` menor. | 2 copias de *Titanic (1997)* → 1 |
| `movies.year` | Extrae un año de 4 dígitos y lo valida contra el rango 1888..año actual+1. | `"1994"` → `1994`, `"2015è"` → `2015` |
| `movies.runtime` | Pasa a entero positivo. | `"120 min"` → `120`, `-90` → `null` |
| `movies.genres` | Convierte a lista, recorta espacios y deduplica sin distinguir mayúsculas. | `"Action, Drama"` → `["Action","Drama"]` |
| `movies.imdb` | Convierte a float en el rango 0..10. | `"7.8"` → `7.8`, `42` → `null` |
| `movies.title` | Colapsa espacios. | `"  The   Matrix "` → `"The Matrix"` |

**Etapa 2. Semántica y ruido (`reviews`)**

| `ruleId` | Regla |
|---|---|
| `reviews.spam` | Purga comentarios vacíos, sólo puntuación (`"..."`) o placeholders (`none`, `test`, `n/a`, `lorem ipsum`…). |
| `reviews.date` | Normaliza a `Date` UTC desde ISO, varios formatos de texto, epoch en segundos o milisegundos y `{"$date": …}`. |
| `reviews.orphan` | Elimina reseñas de películas inexistentes, para mantener la integridad referencial. |
| `reviews.duplicate_vote` | Deja un único voto por `(userId, movieId)`: el de fecha más reciente y, ante empate, el `_id` menor. Es la misma regla determinística que aplica `ingest-worker` en caliente. |
| `reviews.rating` | Convierte el rating de la reseña a entero 1..5. Las cadenas numéricas (`"4"`) se parsean; los valores no numéricos, fraccionarios o fuera de rango pasan a `null` y quedan disponibles para la imputación con LLM. |

Después de resolver duplicados, se migran los nombres de campo de la semilla al esquema canónico (`userId`, `movieId`, `createdAt`). Así el índice único `(userId, movieId)` vale sobre el dataset limpio.

**Etapa 3. Imputación semántica con LLM (`reviews.rating_imputed`)**

Las reseñas con `rating: null` y comentario útil se envían al LLM local (Ollama, `qwen2.5:1.5b`) en lotes de hasta 2, con un prompt de análisis de sentimiento. Cada resultado conserva el id de su reseña para asociar nota y justificación correctamente. El modelo debe devolver JSON con un entero 1..5 y una justificación breve, y la salida se valida estrictamente:

- `rating` entero en el rango 1..5; cualquier otra cosa se considera inválida.
- Se persiste `before: null`, `after: n`, `reason: <justificación del modelo>`, `source: "llm"` y `llmModel`.

Se usa un SLM local y no una API externa para que la evaluación no dependa de credenciales ni de la red. También se descartó un modelo grande, que alarga demasiado el cold start.

### 3.3 Resiliencia: fallback sin LLM

El LLM es opcional para que el sistema arranque:

- El agente espera hasta `LLM_WAIT_TIMEOUT` (60 s por defecto) a que el modelo aparezca en `GET /api/tags`, con backoff.
- Cada lote tiene un timeout de 15 s. Si el modelo no aparece, el lote falla o la respuesta no es válida, aplica un **fallback léxico determinístico** y registra el resultado como `source: "fallback"`. Un fallo aislado sólo afecta a ese lote; después de dos fallos consecutivos, desactiva Ollama para el resto de la corrida.
- Ninguna nota queda fuera de 1..5, y el cold start termina con o sin LLM.

Al finalizar, el agente marca la corrida como `completed` en `cleaning_runs`, pasa `system_status` a `INDEXING` y publica `data.clean.ready` (persistente) en RabbitMQ. La transición a `READY` le corresponde al recomendador.

---

## 4. Ruta oculta `/audit`

**URL:** <http://localhost:3000/audit>

La ruta existe y funciona, pero no aparece en la navegación pública: no hay ningún enlace a `/audit` en el frontend y la página declara `robots: noindex, nofollow`. Se accede escribiendo la URL. No pide seleccionar usuario, no muestra el chat ni el selector de idioma y está sólo en español, porque es una vista interna.

### Qué muestra

| Sección | Contenido | Fuente |
|---|---|---|
| **Cabecera de la corrida** | `runId`, estado, `datasetVersion` (fingerprint), inicio y fin | `GET /api/audit/summary` |
| **Resumen macro** | Una tarjeta por regla con la cantidad de registros saneados y el total general. Se muestran en el orden del pipeline e incluyen reglas desconocidas con su id crudo. | `audit_runs.metrics` |
| **Distribución por origen** | Cantidad de correcciones por `rule`, `llm` y `fallback` | `audit_runs` |
| **Detalle** | Tabla paginada (25 por página) con entidad, id, campo, valor **antes → después**, motivo y origen. Las imputaciones del LLM muestran su justificación. | `GET /api/audit/details` |

Los filtros por regla y por origen viven en la URL (`/audit?rule=movies.year&source=llm&page=2`). Cada vista se puede compartir o recargar. Hacer clic en una tarjeta del resumen filtra el detalle por esa regla.

### Flujo de datos

```
navegador ─► frontend (SSR) ─► backend /api/audit/* ─► audit-service ─► mongodb (audit_runs, audit_details)
```

`audit-service` (Fastify) es de sólo lectura y valida los parámetros con zod: `page`, `limit` ≤ 100, `runId`, `rule`, `source`, `entity`.

Si todavía no terminó ninguna corrida, la página dice que no hay datos y ofrece reintentar. Si el backend o el `audit-service` no responden, muestra el estado de servicio no disponible en lugar de romperse.

### Verificación

```sh
# 1. No hay enlaces públicos a la ruta
grep -rn '"/audit' frontend/components frontend/app --include=*.tsx | grep -v app/audit

# 2. La API devuelve métricas y detalle
docker compose exec backend node -e "fetch('http://127.0.0.1:3001/api/audit/summary').then(r=>r.json()).then(console.log)"

# 3. Visual: abrir http://localhost:3000/audit con el stack en INDEXING o READY
```

---

## 5. Motor de recomendaciones

### 5.1 Requisitos

- Latencia **< 100 ms** por request bajo carga concurrente y **cero recómputo por petición** (sin consultas a MongoDB ni inferencia en runtime).
- Dos superficies en la UI: **"Recomendadas para vos"** (por usuario, en `/`) y **"Películas similares"** (por película, en `/movie/[id]`).
- Datos disponibles: unas 20k películas con metadata rica (título, géneros, dirección, reparto, sinopsis), unas 61k reseñas explícitas `1..5` y 2000 usuarios sintéticos (`usr_0001`..`usr_2000`).
- **Warm start** en pocos segundos desde volumen persistente (`rec_artifacts`) y respaldo garantizado ante *cold start* de usuarios o películas sin vecinos.

### 5.2 Modelo adoptado: híbrido precomputado

```mermaid
flowchart LR
    reviews[(reviews saneadas)] --> svd[Funk-SVD<br/>50 factores · 20 épocas] --> topn[top-N por usuario<br/>excluye vistas]
    soup[(metadata soup<br/>géneros ×2 + reparto + trama)] --> tfidf[TF-IDF 1-2 gramas +<br/>similitud coseno] --> topk[top-K vecinos<br/>por película]
    movies[(catálogo + IMDb)] --> wr[Baseline IMDb WR<br/>global + por género]
    topn & topk & wr --> art[(rec_artifacts/<br/>pkl + metadata.json)] --> mem[dicts en memoria<br/>lookup O&#40;1&#41; ASGI]
```

**Componente colaborativo: "Recomendadas para vos".** Usa **Funk-SVD** (`scikit-surprise`, `n_factors=50`, `n_epochs=20`, `random_state=42`) entrenado sobre las reseñas **ya saneadas** (`rating` en `1..5`, sin huérfanas ni duplicadas). Aprende sesgos y vectores latentes de usuario y película y predice `r̂(u,i) = clip(μ + b_u + b_i + p_u · q_i, 1, 5)`. Para acelerar la indexación offline sin invocar predicciones individuales en Python, el puntaje se calcula matricialmente por batches de 256 usuarios (`pu @ qi.T`), se enmascaran con `-∞` las películas ya calificadas por cada usuario y se extrae el Top-N (`50`) con `np.argpartition`. Si un usuario tiene menos de `top_n` candidatas, se completa con el baseline global evitando duplicados o películas ya vistas.

**Componente de contenido: "Películas similares".** Para cada película se arma una *metadata soup* con título, **géneros repetidos ×2** (para dar mayor peso a la afinidad temática), dirección, hasta 8 integrantes del reparto y sinopsis (`fullplot` o `plot`). Se vectoriza con `TfidfVectorizer(stop_words="english", max_features=20_000, ngram_range=(1, 2), min_df=2, dtype=float32)` y se obtiene la similitud coseno por batches de 512 filas (`matrix @ matrix.T`, aprovechando la normalización L2 nativa de TF-IDF), guardando los Top-K (`50`) vecinos con similitud positiva por `movie_id`.

**Baseline global y respaldo (*cold start*).** Sobre el catálogo completo se precomputa el *weighted rating* bayesiano de IMDb:

$$WR = \frac{v}{v + m} R + \frac{m}{v + m} C$$

donde $C$ es la media global de ratings y $m$ el percentil 75 de votos (`P75`). Esto evita que películas con 1 o 2 votos altos desplacen títulos con respaldo estadístico sólido:
- **Usuario sin historial o desconocido** (ej. `usr_9999`): devuelve directamente el Top-N de `fallback_popular` (`is_fallback: true`), nunca 404/500 ni lista vacía.
- **Película sin vecinos TF-IDF o inexistente**: busca las mejores películas de su género principal en `genre_index[primary_genre]` y, si no hay coincidencia, cae a `fallback_popular` (`is_fallback: true`).

**Servicio y ciclo de vida.** Al recibir `data.clean.ready` desde RabbitMQ, el recomendador construye todos los índices y los persiste de forma atómica (`flush` + `os.fsync` + `os.replace`) en `rec_artifacts/recommender_artifacts.pkl` y `metadata.json`. En un **warm start**, si los artefactos existen y coinciden con el esquema esperado, los carga en memoria en < 5 s sin reentrenar. Los endpoints HTTP (`/recommendations/{user_id}` y `/similar/{movie_id}`) pasan por una ruta rápida ASGI (`FastRecommenderASGI`) que resuelve en $O(1)$ contra los `dict` en RAM. Al quedar operativo, marca `system_status` como `READY` y publica `recommender.ready` (`source: "trained" | "artifacts"`).

### 5.3 Justificación

| Criterio | Por qué Funk-SVD + TF-IDF + Baseline WR |
|---|---|
| **Latencia < 100 ms** | Todo se precomputa offline; cada request es un lookup `O(1)` en un `dict` en RAM a través de `FastRecommenderASGI`. La latencia no escala con el tamaño del catálogo. |
| **Régimen de datos** | Con ~61k reseñas sobre ~20k películas la matriz supera el 99.8% de dispersión. Funk-SVD regularizado captura gustos latentes mejor que k-NN por co-ocurrencias y entrena en segundos en CPU. |
| **Dos preguntas distintas** | "Qué le gusta a este usuario" depende de patrones colaborativos (SVD); "qué se parece a esta película" depende de atributos intrínsecos (TF-IDF). Así las películas con 0 reseñas igual tienen vecinos de contenido. |
| **Cold start sin errores** | El baseline `WR` (global y por género principal) garantiza respuestas válidas y de calidad consistente tanto para usuarios nuevos como para ítems pobres en metadata. |
| **Explicabilidad** | Los vecinos TF-IDF se justifican por género, dirección, reparto y trama compartidos; la popularidad de respaldo usa la fórmula pública de IMDb. |
| **Reproducibilidad y operación** | Sin GPU ni descarga de pesos externos: semilla fija (`42`), entrenamiento determinístico en CPU y persistencia atómica en `rec_artifacts` para reinicios instantáneos. |

**Alternativas descartadas:**
- **Filtrado colaborativo neuronal (NCF), GNNs o embeddings de LLM:** mayor costo de entrenamiento y dependencia de hardware/modelos externos sin una mejora comprobable para ~61k interacciones explícitas.
- **k-NN / similitud vectorial calculada por request:** viola el requisito de cero recómputo online y acopla la latencia HTTP al tamaño del catálogo.

### 5.4 Uso en la interfaz

Las filas "Recomendadas para vos" y "Películas similares" consultan al backend (`/api/users/:id/recommendations` y `/api/movies/:id/similar`), que hace de proxy al `recommender`. Esas filas quedan **ocultas hasta que la fase es `READY`** y aparecen sin recargar la página. Si el recomendador no responde, la fila se omite y el resto de la página sigue funcionando.

---

## 6. Integraciones con LLM en la interfaz

Las dos integraciones viven en el servicio **`assistant`** (FastAPI, Python 3.12). El backend le hace de proxy en `/api/translate` y `/api/chat` y él consulta a Ollama. Para estas dos rutas el proxy del frontend amplía su timeout a 120 s, porque la inferencia en CPU tarda decenas de segundos. Las demás rutas usan 10 s. `GET /api/chat/status` informa si el modelo está listo, y la UI deshabilita las funciones LLM con un mensaje cuando no lo está.

### 6.1 Traducción multilingüe

**Qué se traduce:** sinopsis del hero, trama completa en la ficha y comentarios de las reseñas. Los textos del catálogo están en inglés.

**Idiomas:** español (por defecto), inglés, portugués, francés, italiano y alemán, además de la opción "original". El selector de idioma del header cambia también la interfaz (i18n estático), no sólo el contenido.

**Cómo funciona:**

1. **Primero la caché.** El frontend pide `cachedOnly` para mostrar al instante lo que ya está traducido y encola el resto. La caché está en la colección `translations` de Mongo, con clave `sha256(idioma + texto)`, así que cada texto se traduce una sola vez por idioma.
2. **Prompt de traductor profesional.** Devuelve sólo la traducción, sin preámbulos; conserva tono y párrafos; no resume ni censura.
3. **Preservación de nombres propios.** El título de la película, el reparto y la dirección se pasan como lista de nombres que no se tocan. Si el modelo igual traduce un título (por ejemplo *The Godfather* → *El Padrino*), se reintenta reemplazando esos nombres por marcadores `[T1]`, `[T2]`… y se restauran después. Un modelo chico respeta los marcadores mejor que una instrucción en prosa.
4. **Limpieza de la salida.** Se descartan prefijos como "Here is the translation:" o comillas envolventes, y se rechaza la salida vacía.
5. **Degradación.** Si hay timeout (85 s), el LLM no está o la salida es inválida, se devuelve `null` y la UI muestra el **texto original** con la nota "traducción no disponible". Cada texto traducido lleva la marca "Traducido con IA" y un botón para ver el original.

### 6.2 Asistente cinéfilo conversacional

Es un botón flotante que abre un panel de chat. El historial vive en el cliente y se envían hasta 10 turnos.

El asistente sigue un esquema de RAG sobre el catálogo: el modelo sólo puede recomendar películas que el sistema le pasa como contexto.

```mermaid
flowchart LR
    msg[mensaje] --> crit[criterios] --> cand[(candidatas<br/>del catálogo)] --> prompt[prompt con<br/>contexto] --> llm[LLM<br/>streaming] --> val[validación<br/>de títulos] --> ui[UI]
```

1. **Películas mencionadas.** Un índice de títulos en memoria detecta las películas nombradas en el mensaje o en el anterior. Por ejemplo, "algo parecido a *Inception*" toma *Inception* como punto de partida.
2. **Nombres.** Personajes, actores o lugares ("Yoda", "Tom Hanks") se buscan en la sinopsis y el reparto.
3. **Criterios.** Primero se extraen en forma determinística (géneros con sinónimos en español e inglés, décadas o años, "parecida a…"). Si no alcanza, el LLM hace una extracción estructurada con JSON schema, `temperature: 0` y 10 s de tope, que devuelve géneros y palabras clave en inglés. Con eso se buscan hasta 6 candidatas en un índice de texto de Mongo.
4. **Prompt con reglas.** Sólo puede nombrar películas del contexto, escribe los títulos exactos en negrita, justifica cada sugerencia con datos del catálogo, sugiere como máximo 3, admite cuando nada encaja, rechaza temas que no son de cine y responde en el idioma del usuario.
5. **Streaming.** La respuesta llega por NDJSON (`delta` por fragmento, luego `done`), así el usuario ve el texto mientras se genera. Tiene un tope de 100 s: si se alcanza, se entrega lo generado con la aclaración de que se cortó.
6. **Validación anti-alucinación.** Los títulos en negrita se cruzan con el catálogo. Los que existen se convierten en **links a su ficha** (con póster). Los que no existen pierden la negrita y se aclaran al final como no disponibles en el catálogo.

**Degradación:** si el modelo no está listo, el asistente lo informa de inmediato sin esperar el timeout ("El asistente no está disponible en este momento"). Si tarda demasiado, muestra un mensaje de timeout. El resto de la interfaz no se ve afectado.

---

## Estructura del repositorio

| Carpeta | Servicio | Stack |
|---|---|---|
| `frontend/` | UI | Next.js (App Router, standalone), TypeScript |
| `backend/` | API/BFF, publica `interaction.created` | Fastify, TypeScript |
| `ingest-worker/` | Consume interacciones y persiste en `reviews` | Node, TypeScript |
| `cleaning-agent/` | Saneamiento + auditoría + imputación LLM | Python 3.12 |
| `audit-service/` | API de auditoría de sólo lectura | Fastify, TypeScript |
| `recommender/` | SVD + TF-IDF precomputado | Python 3.12, FastAPI |
| `assistant/` | Traducción y chat con LLM | Python 3.12, FastAPI |
| `rabbitmq/` | Topología versionada (exchanges, colas, DLX/DLQ) y contratos de eventos | — |
| `dataset/` | Semilla y scripts de init de MongoDB | — |
| `openspec/` | Propuesta, diseño, specs y tareas | — |

Los servicios comparten **contratos** (envelope de eventos, esquema de colecciones, regla de dedupe de votos), no código: cada uno tiene su propio manifiesto e imagen. Ver `rabbitmq/README.md` y `openspec/changes/dcic-flix26-platform/design.md`.
