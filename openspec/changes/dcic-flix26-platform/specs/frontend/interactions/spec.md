# Spec Delta

## Purpose

Permite al usuario calificar y reseñar una película en una única acción, enviando la interacción de forma asincrónica al backend y dando feedback claro sin bloquear la interfaz.

## ADDED Requirements

### Requirement: Interacción unificada de voto y comentario

El frontend SHALL permitir calificar con 1 a 5 estrellas y escribir una reseña en una misma acción.

#### Scenario: Enviar voto y comentario
- **WHEN** el usuario elige una calificación y escribe un comentario
- **THEN** el frontend envía ambos datos juntos en una sola interacción asociada al usuario activo y la película

#### Scenario: Validación de la calificación
- **WHEN** el usuario intenta enviar sin una calificación válida entre 1 y 5
- **THEN** el frontend impide el envío y muestra la validación correspondiente

### Requirement: Envío asincrónico y no bloqueante

El frontend SHALL enviar la interacción al backend y continuar operable mientras se procesa en segundo plano.

#### Scenario: Envío exitoso
- **WHEN** el usuario envía una interacción válida
- **THEN** el frontend la envía al backend y muestra confirmación de aceptación para procesamiento
- **AND** no espera a que la escritura en la base se complete

#### Scenario: Error de envío
- **WHEN** el backend no acepta la interacción o hay un error de red
- **THEN** el frontend informa el problema y permite reintentar

### Requirement: Restricción durante el estado transitorio

El frontend SHALL impedir el envío de nuevas interacciones mientras el catálogo no esté saneado.

#### Scenario: Formulario deshabilitado en arranque en frío
- **WHEN** el sistema no está plenamente habilitado
- **THEN** el formulario de voto/reseña está deshabilitado o condicionado con un mensaje explicativo

#### Scenario: Habilitación al estar listo
- **WHEN** el sistema alcanza el estado plenamente habilitado
- **THEN** el formulario se habilita automáticamente sin recargar la página
