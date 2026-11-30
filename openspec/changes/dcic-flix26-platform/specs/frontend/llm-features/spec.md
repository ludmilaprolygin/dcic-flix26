# Spec Delta

## Purpose

Incorpora capacidades de modelo de lenguaje en la interfaz: traducción dinámica multilingüe de contenidos del catálogo y un asistente cinéfilo conversacional que recomienda y justifica usando el catálogo.

## ADDED Requirements

### Requirement: Traducción dinámica de contenidos

El frontend SHALL permitir seleccionar un idioma y mostrar traducidos los textos recuperados de la base de datos, preservando nombres propios y títulos originales.

#### Scenario: Traducir sinopsis y reseñas
- **WHEN** el usuario elige un idioma distinto del original
- **THEN** las descripciones, tramas y reseñas se muestran traducidas a ese idioma
- **AND** los nombres propios y títulos de películas se preservan

#### Scenario: Cambio de idioma
- **WHEN** el usuario cambia el idioma desde la suite de idiomas
- **THEN** los contenidos visibles se actualizan al idioma seleccionado

#### Scenario: Fallo de traducción
- **WHEN** la traducción no está disponible
- **THEN** el frontend muestra el texto original sin romper la interfaz

### Requirement: Asistente cinéfilo conversacional

El frontend SHALL ofrecer un chat donde el usuario dialogue con una IA cinéfila que conoce el catálogo.

#### Scenario: Preguntar por recomendaciones
- **WHEN** el usuario pide una recomendación con criterios (género, época, estilo)
- **THEN** el asistente responde con películas del catálogo y justifica sus sugerencias

#### Scenario: Preguntar por relación entre películas
- **WHEN** el usuario pregunta qué tienen en común dos películas
- **THEN** el asistente responde usando información del catálogo

#### Scenario: LLM no disponible
- **WHEN** el asistente no puede obtener respuesta del LLM
- **THEN** el frontend informa la no disponibilidad y mantiene el resto de la interfaz operativa
