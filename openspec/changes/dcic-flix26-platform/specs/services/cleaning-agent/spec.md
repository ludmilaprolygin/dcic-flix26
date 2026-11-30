# Spec Delta

## Purpose

Diagnostica y sanea las anomalías de calidad del dataset cinematográfico mediante reglas determinísticas e imputación semántica con LLM, registrando auditoría completa y notificando que los datos están listos.

## ADDED Requirements

### Requirement: Detección de estado crudo o saneado

El agente SHALL detectar si la base contiene datos crudos o ya saneados para decidir si ejecuta la limpieza.

#### Scenario: Base cruda
- **WHEN** el agente arranca y no existe un registro de limpieza completada
- **THEN** inicia el proceso completo de saneamiento

#### Scenario: Base ya saneada
- **WHEN** el agente arranca y existe un registro de limpieza completada para el dataset
- **THEN** omite la limpieza pesada y notifica de inmediato que los datos están listos

### Requirement: Deduplicación de películas

El agente SHALL detectar y eliminar películas redundantes conservando un registro canónico.

#### Scenario: Películas duplicadas
- **WHEN** existen dos o más películas equivalentes
- **THEN** el agente conserva un registro canónico, elimina los redundantes y registra la decisión en auditoría

### Requirement: Normalización de tipos

El agente SHALL normalizar años, duraciones, géneros, ratings de IMDb y títulos a sus tipos y formatos correctos.

#### Scenario: Año corrupto
- **WHEN** un año está representado como texto válido o con caracteres espurios
- **THEN** el agente lo convierte a un entero válido o lo marca como no recuperable, registrando el cambio

#### Scenario: Duración corrupta
- **WHEN** una duración está expresada como texto o es negativa
- **THEN** el agente la normaliza a un valor entero válido o la marca como no recuperable

#### Scenario: Géneros delimitados por texto
- **WHEN** los géneros están expresados como una cadena delimitada
- **THEN** el agente los convierte en una lista de géneros homogénea

#### Scenario: Rating de IMDb y títulos
- **WHEN** un rating de IMDb tiene formato inconsistente o un título tiene espacios espurios
- **THEN** el agente normaliza el valor y limpia el título

### Requirement: Limpieza de reseñas basura

El agente SHALL identificar y purgar o clasificar comentarios spam o sin contenido útil.

#### Scenario: Comentarios vacíos o de prueba
- **WHEN** una reseña contiene sólo texto vacío, puntos suspensivos, `none`, `test` u otro patrón basura
- **THEN** el agente la purga o la clasifica como descartada y lo registra en auditoría

### Requirement: Normalización de fechas

El agente SHALL convertir fechas almacenadas como texto dispar a un tipo fecha ISO consistente.

#### Scenario: Fechas como texto
- **WHEN** una fecha está guardada como cadena en formatos dispares
- **THEN** el agente la convierte a fecha ISO o la marca como inválida, registrando el resultado

### Requirement: Eliminación de reseñas huérfanas

El agente SHALL eliminar las reseñas cuyo `movie_id` no exista en la colección de películas.

#### Scenario: Reseña sin película
- **WHEN** una reseña referencia una película inexistente
- **THEN** el agente la elimina y contabiliza la eliminación en auditoría

### Requirement: Resolución de votos duplicados

El agente SHALL resolver las colisiones de votos de un mismo usuario sobre una misma película durante el saneamiento.

#### Scenario: Votos colisionados en el dataset
- **WHEN** el dataset contiene más de un voto del mismo usuario para la misma película
- **THEN** el agente conserva un único voto según una regla determinística y registra los descartados

### Requirement: Imputación de ratings nulos con LLM

El agente SHALL usar un modelo de lenguaje para inferir una calificación entera de 1 a 5 en reseñas con rating nulo pero con comentario textual, registrando la justificación.

#### Scenario: Reseña con rating nulo y texto
- **WHEN** una reseña tiene rating nulo y contiene un comentario evaluable
- **THEN** el agente consulta al LLM para inferir una nota entera entre 1 y 5
- **AND** persiste la nota imputada junto con la justificación de la inferencia en la auditoría

#### Scenario: Respuesta inválida del LLM
- **WHEN** el LLM devuelve una salida que no es una nota entera válida entre 1 y 5
- **THEN** el agente descarta esa inferencia y aplica un fallback determinístico registrado
- **AND** nunca asigna una nota fuera de rango

### Requirement: Registro de auditoría

El agente SHALL registrar cada anomalía diagnosticada y cada corrección aplicada, con métricas macro y detalle antes/después.

#### Scenario: Auditoría de una corrección
- **WHEN** el agente corrige un campo
- **THEN** registra tipo de regla, entidad afectada, valor anterior, valor nuevo, motivo y origen (`rule` o `llm`)

#### Scenario: Resumen consolidado
- **WHEN** finaliza el saneamiento
- **THEN** existe un registro de corrida con los totales por tipo de anomalía detectada y saneada

### Requirement: Notificación de datos listos

El agente SHALL publicar el evento `data.clean.ready` al completar exitosamente el saneamiento.

#### Scenario: Fin de limpieza exitosa
- **WHEN** el agente termina sin errores fatales
- **THEN** marca la corrida como completada y publica `data.clean.ready`
