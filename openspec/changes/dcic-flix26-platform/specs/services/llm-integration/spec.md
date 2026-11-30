# Spec Delta

## Purpose

Provee un contrato único de integración con un modelo de lenguaje para inferencia de sentimiento, traducción multilingüe de contenidos y asistencia conversacional cinéfila, con degradación controlada ante fallos.

## ADDED Requirements

### Requirement: Inferencia de sentimiento para ratings

El LLM SHALL recibir el texto de una reseña y devolver una calificación entera de 1 a 5 junto con una justificación breve.

#### Scenario: Inferencia válida
- **WHEN** el agente de saneamiento envía una reseña en inglés con rating nulo
- **THEN** el LLM devuelve una nota entera entre 1 y 5 y una justificación textual

#### Scenario: Salida fuera de contrato
- **WHEN** el LLM devuelve texto que no puede interpretarse como una nota entera válida entre 1 y 5
- **THEN** la integración lo señala como inválido para que el agente aplique su fallback

### Requirement: Traducción de contenidos

El LLM SHALL traducir sinopsis, tramas y reseñas a un idioma solicitado preservando nombres propios y títulos originales.

#### Scenario: Traducción al español
- **WHEN** el frontend solicita la traducción de un texto al español
- **THEN** el LLM devuelve el texto traducido conservando nombres propios y títulos de películas

#### Scenario: Idioma no soportado
- **WHEN** se solicita un idioma fuera de la suite soportada
- **THEN** la integración responde con un error controlado y no rompe la interfaz

### Requirement: Asistente cinéfilo conversacional

El LLM SHALL responder consultas del usuario sobre el catálogo, recomendando películas y justificando las sugerencias con conocimiento de los datos disponibles.

#### Scenario: Recomendación conversacional
- **WHEN** el usuario pide una recomendación con criterios (género, época, estilo)
- **THEN** el asistente responde con sugerencias del catálogo y una justificación

#### Scenario: Consulta fuera del catálogo
- **WHEN** el usuario consulta algo no cubierto por el catálogo
- **THEN** el asistente lo aclara sin inventar películas inexistentes

### Requirement: Degradación controlada

La integración con el LLM SHALL tener tiempos de espera y un comportamiento de degradación que no bloquee el arranque ni rompa la experiencia.

#### Scenario: LLM no disponible
- **WHEN** el LLM no responde dentro del tiempo de espera o no está disponible
- **THEN** las funciones que dependen de él devuelven un resultado de fallback o un mensaje de no disponibilidad
- **AND** el resto del sistema sigue operativo

#### Scenario: Arranque del sistema sin modelo listo
- **WHEN** el sistema arranca y el modelo aún no está cargado
- **THEN** el saneamiento puede completarse con fallback determinístico y las funciones LLM informan que están en espera
