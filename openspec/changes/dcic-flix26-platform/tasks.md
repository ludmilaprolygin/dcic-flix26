# Tasks

## 1. Fundaciones e infraestructura

- [X] 1.1 Crear la estructura de carpetas por servicio (`frontend/`, `backend/`, `ingest-worker/`, `cleaning-agent/`, `audit-service/`, `recommender/`, `dataset/`) y verificar que cada una tenga su manifiesto de dependencias.
- [X] 1.2 Escribir `docker-compose.yml` con los 9 servicios, las 5 subredes (`fe_net`, `svc_net`, `data_net`, `mq_net`, `llm_net`), volúmenes (`mongo_data`, `rabbitmq_data`, `rec_artifacts`, `ollama_models`) y healthchecks; verificar con `docker compose config` sin errores.
- [X] 1.3 Conectar sólo `frontend` a `fe_net` y `mongodb` sólo a `data_net`; verificar con `docker compose exec frontend sh -c 'getent hosts mongodb'` que la resolución falla.
- [X] 1.4 Configurar imágenes oficiales `mongo` y `rabbitmq`, variables de entorno y credenciales por entorno; verificar que `docker compose up` levanta ambos y pasan sus healthchecks.
- [X] 1.5 Incorporar el servicio `llm` (Ollama) en `llm_net` con volumen de modelos; verificar que el contenedor arranca y expone su API interna.
- [ ] 1.6 Agregar healthchecks a los servicios de aplicación con reintentos/backoff; verificar que un servicio no listo no provoca la caída de los demás.
- [X] 1.7 Crear Dockerfiles para los seis servicios de aplicación con Node.js 24 y Python 3.12.
- [ ] 1.8 Verificar los builds de los seis servicios cuando estén disponibles sus fuentes y configuraciones de build.

## 2. Datos y catálogo

- [X] 2.1 Agregar los scripts de inicialización en `dataset/` para `/docker-entrypoint-initdb.d/`; verificar que un volumen vacío carga `movies` y `reviews` sin pasos manuales.
- [X] 2.2 Crear índices (título, género, año, `reviews(userId,movieId)` único); verificar con `mongosh` que los índices existen y las consultas los usan.
- [ ] 2.3 Implementar en `backend` los endpoints de listado, filtro por género y búsqueda por título; verificar con `curl` que devuelven páginas correctas.
- [ ] 2.4 Implementar el endpoint de detalle de película con reseñas históricas; verificar que un id válido devuelve ficha+reseñas y un id inválido devuelve 404.
- [ ] 2.5 Implementar el endpoint de usuarios `usr_0001`..`usr_2000` con búsqueda/paginación; verificar con `curl` que responde la lista esperada.
- [ ] 2.6 Construir en `frontend` (Next.js) la grilla de catálogo, filtros, búsqueda, ficha de detalle, listado de reseñas y selector de usuario; verificar navegación manual sin errores de consola.

## 3. Estado del sistema y gating

- [ ] 3.1 Crear la colección `system_status` y las transiciones `BOOTSTRAPPING → CLEANING → INDEXING → READY`; verificar que el documento refleja la fase con `mongosh`.
- [ ] 3.2 Implementar `GET /api/status` en `backend`; verificar que devuelve la fase actual y el progreso.
- [X] 3.3 Implementar en `frontend` el banner de estado transitorio y el polling a `/api/status`; verificar que se muestra durante fases no listas.
- [X] 3.4 Aplicar gating: recomendaciones en espera y formulario de voto deshabilitado cuando no está `READY`; verificar manualmente en cold start que el catálogo y reseñas siguen navegables.
- [X] 3.5 Verificar el desbloqueo automático al pasar a `READY` sin recargar la página.

## 4. Ingesta asincrónica

- [X] 4.1 Definir el envelope de eventos y la topología de RabbitMQ (exchange topic, colas durables, DLX/DLQ) en código versionado; verificar que las colas se crean solas al levantar.
- [ ] 4.2 Implementar la publicación de `interaction.created` desde `backend` con validación y clave de idempotencia; verificar con la consola de RabbitMQ que el mensaje se publica.
- [ ] 4.3 Implementar `ingest-worker` con manual ack, persistencia en `reviews` e idempotencia por `eventId`; verificar que un envío del frontend termina persistido.
- [ ] 4.4 Implementar la deduplicación de votos por `(userId,movieId)` y la derivación de huérfanos/veneno a la DLQ; verificar con casos de voto repetido y `movieId` inexistente.
- [ ] 4.5 Conectar el formulario de voto+comentario del frontend al flujo asincrónico con feedback de aceptación/error; verificar que la UI no se bloquea y que el `POST` responde aceptado.
- [ ] 4.6 Verificar durabilidad: reiniciar broker/worker con mensajes pendientes y comprobar que no se pierden.

## 5. Agente de saneamiento (reglas)

- [ ] 5.1 Implementar la detección de estado crudo/saneado con `cleaning_runs` y fingerprint; verificar que un segundo arranque omite la limpieza.
- [ ] 5.2 Implementar deduplicación de películas con registro de auditoría; verificar que no quedan duplicados y que se contabilizan.
- [ ] 5.3 Implementar normalización de year, runtime, genres, imdb.rating y título; verificar contra muestras corruptas conocidas (`"1994"`, `"2015è"`, `"120 min"`, negativas, `"Action, Drama"`).
- [ ] 5.4 Implementar purga/clasificación de comentarios basura y normalización de fechas a ISO; verificar con muestras (`"..."`, `""`, `"none"`, `"test"`).
- [ ] 5.5 Implementar eliminación de reseñas huérfanas y resolución de votos duplicados con regla determinística; verificar que la integridad referencial se mantiene.
- [ ] 5.6 Publicar `data.clean.ready` al finalizar y marcar la corrida como completada; verificar el evento en RabbitMQ y el estado en `cleaning_runs`.

## 6. Auditoría y `/audit`

- [ ] 6.1 Persistir `audit_runs` (métricas macro) y `audit_details` (antes/después, motivo, origen) desde el agente; verificar con `mongosh` que ambas colecciones se pueblan.
- [ ] 6.2 Implementar `audit-service` read-only con resumen y detalle paginado/filtrable; verificar con `curl` que responde métricas y detalles.
- [ ] 6.3 Exponer el proxy de auditoría en `backend`; verificar que el frontend obtiene datos a través del backend.
- [X] 6.4 Construir la ruta oculta `/audit` (sin enlace en nav) con tablero macro e inspección de detalles; verificar acceso directo, ausencia de enlace público y visualización de antes/después.

## 7. LLM: sentimiento y fallback

- [ ] 7.1 Implementar la integración con Ollama para inferencia de sentimiento (entero 1..5 + justificación) con validación estricta de rango; verificar con reseñas de prueba.
- [ ] 7.2 Integrar la imputación de `rating: null` en el agente, persistiendo la justificación en `audit_details`; verificar que las notas imputadas aparecen en `/audit`.
- [ ] 7.3 Implementar el fallback determinístico para LLM no disponible o salida inválida, registrado como `source=fallback`; verificar que el cold start completa sin LLM y nunca asigna nota fuera de 1..5.

## 8. Recomendador

- [ ] 8.1 Implementar la construcción de índices al recibir `data.clean.ready` (SVD colaborativo + top-K TF-IDF por película); verificar que el proceso termina y publica `recommender.ready`.
- [ ] 8.2 Implementar los endpoints de recomendaciones personalizadas y películas similares sobre dicts en memoria; verificar respuestas correctas para usuario y película de prueba.
- [ ] 8.3 Persistir artefactos en `rec_artifacts` y cargarlos en arranque tibio; verificar que un reinicio queda operativo en pocos segundos sin reentrenar.
- [ ] 8.4 Agregar benchmark de latencia y verificar `< 100 ms` para ambos endpoints con carga concurrente.
- [ ] 8.5 Implementar respaldo para usuarios sin historial y películas sin vecinos; verificar que no devuelven error.
- [ ] 8.6 Conectar las secciones "Recomendadas para vos" y "Películas similares" del frontend al backend; verificar que se habilitan sólo en `READY`.

## 9. LLM en la UX (valor agregado)

- [X] 9.1 Implementar traducción multilingüe de sinopsis/tramas/reseñas preservando nombres propios y títulos; verificar al menos español y un segundo idioma.
- [X] 9.2 Integrar el selector de idioma y mostrar textos traducidos con fallback al original si falla; verificar que la interfaz no se rompe sin LLM.
- [X] 9.3 Implementar el asistente cinéfilo conversacional con respuestas basadas en el catálogo; verificar consultas de recomendación y de relación entre películas.
- [X] 9.4 Manejar timeouts/no disponibilidad del LLM en la UX; verificar mensajes controlados y que el resto de la interfaz sigue operativa.

## 10. Hardening y entrega

- [ ] 10.1 Verificar cold start completo: `docker compose down -v && docker compose up --build` llega a `READY` sin pasos manuales.
- [ ] 10.2 Verificar warm start: reinicio sin borrar volúmenes queda `READY` en pocos segundos y sin recomputar.
- [ ] 10.3 Revisar consistencia de estilo y dependencias entre servicios (sin código muerto ni artefactos de IA sin adaptar); verificar builds limpios.
- [ ] 10.4 Escribir `README.md` con ejecución, diagrama de redes y justificación, estrategia de limpieza/LLM, `/audit`, estrategia del recomendador e integraciones LLM de la UI.
- [ ] 10.5 Ejecutar `openspec validate dcic-flix26-platform --strict` y confirmar que el cambio sigue siendo válido tras las decisiones de implementación.
