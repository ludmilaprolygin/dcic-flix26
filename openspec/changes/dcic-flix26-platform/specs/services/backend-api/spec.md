# Spec Delta

## Purpose

Expone la API pública de DCIC-Flix26 que consume el frontend: catálogo, ficha de detalle, reseñas, selector de usuarios, estado del sistema, proxy de recomendaciones, publicación de interacciones y proxy de auditoría.

## ADDED Requirements

### Requirement: Exploración del catálogo

El backend SHALL permitir listar y filtrar películas por género y buscar por título, devolviendo datos suficientes para renderizar posters y fichas.

#### Scenario: Listado paginado
- **WHEN** el frontend solicita el catálogo
- **THEN** el backend devuelve una página de películas con identificador, título, poster, géneros y sinopsis corta
- **AND** incluye metadatos de paginación

#### Scenario: Filtro por género
- **WHEN** el frontend solicita películas de un género específico
- **THEN** el backend devuelve sólo películas que incluyen ese género

#### Scenario: Búsqueda por título
- **WHEN** el frontend envía un término de búsqueda
- **THEN** el backend devuelve las películas cuyo título coincide con el término

### Requirement: Ficha de detalle con reseñas

El backend SHALL devolver la información completa de una película y sus reseñas históricas asociadas.

#### Scenario: Detalle de película
- **WHEN** el frontend solicita una película por su identificador
- **THEN** el backend devuelve título, sinopsis (`plot`/`fullplot`), reparto, director, géneros, año, duración y rating
- **AND** devuelve la lista navegable de reseñas y calificaciones históricas de la comunidad

#### Scenario: Película inexistente
- **WHEN** el frontend solicita un identificador que no existe
- **THEN** el backend responde con un error de recurso no encontrado

### Requirement: Selector de usuarios

El backend SHALL permitir listar y buscar los usuarios sintéticos `usr_0001` a `usr_2000`.

#### Scenario: Listado de usuarios
- **WHEN** el frontend solicita usuarios para el selector
- **THEN** el backend devuelve una lista paginada y buscable de identificadores de usuario

### Requirement: Publicación asincrónica de interacciones

El backend SHALL aceptar votos y reseñas del frontend y publicarlos en el broker, sin persistirlos de forma síncrona.

#### Scenario: Interacción aceptada
- **WHEN** el frontend envía un voto con rating y comentario para el usuario activo y una película
- **THEN** el backend valida los datos y publica `interaction.created` en RabbitMQ
- **AND** responde al frontend que la interacción fue aceptada para procesamiento asincrónico

#### Scenario: Interacción rechazada por estado no listo
- **WHEN** el sistema no está plenamente habilitado y llega una nueva interacción
- **THEN** el backend la rechaza con un error explicando que el catálogo aún se está saneando

### Requirement: Estado del sistema

El backend SHALL exponer el estado operativo consolidado del sistema para que el frontend controle el gating de funciones.

#### Scenario: Consulta de estado
- **WHEN** el frontend consulta el estado del sistema
- **THEN** el backend devuelve la fase actual (`BOOTSTRAPPING`, `CLEANING`, `INDEXING` o `READY`) y datos de progreso relevantes

### Requirement: Proxy de recomendaciones

El backend SHALL exponer las recomendaciones personalizadas por usuario y las películas similares por película, delegando en el recomendador.

#### Scenario: Recomendaciones personalizadas
- **WHEN** el frontend solicita recomendaciones para un usuario
- **THEN** el backend devuelve películas recomendadas para ese usuario
- **AND** si el recomendador no está listo, responde con un estado explícito de no disponibilidad

#### Scenario: Películas similares
- **WHEN** el frontend solicita películas similares a una película dada
- **THEN** el backend devuelve una lista de películas afines

### Requirement: Proxy de auditoría

El backend SHALL exponer las métricas y detalles de auditoría delegando en el servicio de auditoría.

#### Scenario: Consulta de auditoría
- **WHEN** el frontend de la ruta `/audit` solicita métricas o detalles
- **THEN** el backend devuelve la información provista por el servicio de auditoría
