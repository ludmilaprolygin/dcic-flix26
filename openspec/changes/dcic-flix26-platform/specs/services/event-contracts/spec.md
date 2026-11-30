# Spec Delta

## Purpose

Define los contratos de eventos y la topología de mensajería sobre RabbitMQ que coordinan interacciones de usuarios y la transición de estado entre el agente de saneamiento, el recomendador y el backend.

## ADDED Requirements

### Requirement: Envelope común de eventos

Todo evento publicado en el broker SHALL usar un envelope con identificador, tipo, versión, marca temporal y payload.

#### Scenario: Estructura del mensaje
- **WHEN** cualquier servicio publica un evento
- **THEN** el mensaje contiene `eventId`, `type`, `version`, `occurredAt` y `payload`
- **AND** `eventId` permite deduplicar el procesamiento

### Requirement: Evento de interacción creada

El backend SHALL publicar un evento `interaction.created` por cada voto/reseña enviado por el usuario, con los datos necesarios para persistirlo.

#### Scenario: Publicación de interacción
- **WHEN** el backend recibe una interacción válida del frontend
- **THEN** publica un evento `interaction.created` con usuario, película, rating, comentario, marca temporal y clave de idempotencia
- **AND** no escribe directamente en la colección de reseñas

### Requirement: Evento de datos saneados

El agente de saneamiento SHALL publicar un evento `data.clean.ready` al finalizar la limpieza de forma exitosa.

#### Scenario: Señal de datos listos
- **WHEN** el agente termina de sanear y registrar la auditoría
- **THEN** publica `data.clean.ready` incluyendo la versión del dataset o identificador de corrida
- **AND** el recomendador y el backend pueden reaccionar a ese evento

### Requirement: Evento de recomendador listo

El recomendador SHALL publicar un evento `recommender.ready` cuando su índice esté construido o cargado y pueda atender consultas.

#### Scenario: Confirmación de operatividad
- **WHEN** el recomendador termina de indexar o de cargar artefactos persistidos
- **THEN** publica `recommender.ready`
- **AND** el backend puede reflejar el estado plenamente habilitado

### Requirement: Cola de mensajes muertos

El consumo de interacciones SHALL derivar a una cola de mensajes muertos los eventos que no puedan procesarse tras reintentos, sin perderlos silenciosamente.

#### Scenario: Mensaje envenenado
- **WHEN** un evento de interacción falla repetidamente su procesamiento
- **THEN** se publica en la cola de mensajes muertos con la causa del fallo
- **AND** el worker continúa procesando el resto de los mensajes

### Requirement: Durabilidad y confirmación

El exchange y las colas SHALL ser durables y el consumidor SHALL confirmar el mensaje sólo después de persistir correctamente.

#### Scenario: Persistencia antes del ack
- **WHEN** el consumidor procesa una interacción
- **THEN** confirma el mensaje únicamente después de que la escritura en MongoDB tuvo éxito

#### Scenario: Reinicio sin pérdida
- **WHEN** el broker o el consumidor se reinician con mensajes pendientes
- **THEN** los mensajes no confirmados vuelven a entregarse y se procesan sin pérdida
