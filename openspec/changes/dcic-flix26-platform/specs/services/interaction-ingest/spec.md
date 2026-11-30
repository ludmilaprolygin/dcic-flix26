# Spec Delta

## Purpose

Consume de forma desacoplada los eventos de interacción publicados en RabbitMQ y los persiste con seguridad en MongoDB, garantizando idempotencia, deduplicación de votos y ausencia de pérdida de mensajes.

## ADDED Requirements

### Requirement: Consumo desacoplado de interacciones

El worker de ingesta SHALL consumir eventos `interaction.created` del broker y persistirlos en MongoDB de forma independiente del backend.

#### Scenario: Persistencia de una interacción
- **WHEN** llega un evento `interaction.created` válido
- **THEN** el worker persiste el voto/reseña en la colección de reseñas
- **AND** el backend nunca participa de esa escritura

#### Scenario: Ráfaga de interacciones
- **WHEN** se publican muchas interacciones en poco tiempo
- **THEN** el worker las procesa de forma sostenida desde la cola sin bloquear al frontend

### Requirement: Idempotencia del procesamiento

El worker SHALL evitar efectos duplicados cuando recibe el mismo evento más de una vez.

#### Scenario: Evento repetido
- **WHEN** el worker recibe un evento con un `eventId` ya procesado
- **THEN** no crea un registro duplicado
- **AND** confirma el mensaje sin volver a aplicar el cambio

### Requirement: Resolución de votos duplicados

El worker SHALL garantizar como máximo un voto vigente por usuario y película, resolviendo colisiones de forma determinística.

#### Scenario: Voto duplicado del mismo usuario
- **WHEN** un usuario ya votó una película y llega un nuevo voto para la misma película
- **THEN** el worker actualiza el voto existente o conserva uno según la regla definida
- **AND** no quedan dos votos vigentes para el mismo par usuario-película

### Requirement: Validación de integridad referencial

El worker SHALL rechazar interacciones que referencien películas inexistentes, sin corromper la colección de reseñas.

#### Scenario: Reseña huérfana entrante
- **WHEN** llega una interacción cuyo `movieId` no existe
- **THEN** el worker no la persiste como reseña válida
- **AND** la deriva a la cola de mensajes muertos o la descarta de forma registrada

### Requirement: Confirmación y reintentos

El worker SHALL confirmar mensajes sólo tras una persistencia exitosa y SHALL reintentar ante fallos transitorios.

#### Scenario: Fallo transitorio de MongoDB
- **WHEN** la escritura falla por un problema transitorio
- **THEN** el worker reintenta el procesamiento
- **AND** no confirma el mensaje hasta lograrlo o derivarlo a la cola de mensajes muertos
