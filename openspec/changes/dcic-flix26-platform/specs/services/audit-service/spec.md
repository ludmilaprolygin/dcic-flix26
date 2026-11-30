# Spec Delta

## Purpose

Expone de forma de sólo lectura los resultados de auditoría del agente de saneamiento, para que la ruta oculta `/audit` muestre métricas macro e inspeccione registros individuales corregidos o inferidos.

## ADDED Requirements

### Requirement: Métricas macro de auditoría

El servicio de auditoría SHALL exponer un resumen consolidado de anomalías detectadas y saneadas por corrida.

#### Scenario: Consulta de métricas
- **WHEN** el frontend solicita el resumen de auditoría
- **THEN** el servicio devuelve totales por tipo, incluyendo películas deduplicadas, años normalizados, géneros corregidos, ratings de IMDb ajustados, comentarios basura descartados, reseñas huérfanas eliminadas, votos duplicados resueltos y notas imputadas por el LLM

#### Scenario: Sin corrida disponible
- **WHEN** el frontend solicita el resumen y aún no existe una corrida de saneamiento
- **THEN** el servicio responde con un resumen vacío o un estado explícito de no disponible

### Requirement: Inspección de detalles

El servicio de auditoría SHALL exponer los registros individuales modificados o depurados con comparación antes/después.

#### Scenario: Detalle de correcciones
- **WHEN** el frontend solicita detalles de auditoría
- **THEN** el servicio devuelve registros con entidad afectada, campo, valor anterior, valor nuevo y motivo
- **AND** el resultado es paginable y filtrable por tipo de regla

#### Scenario: Justificación del LLM
- **WHEN** el frontend inspecciona una nota imputada por el LLM
- **THEN** el servicio incluye la justificación de inferencia emitida por el modelo

### Requirement: Sólo lectura

El servicio de auditoría SHALL ser de sólo lectura y MUST NOT modificar los datos de catálogo, reseñas o auditoría.

#### Scenario: Intento de escritura
- **WHEN** un cliente intenta una operación de escritura contra el servicio de auditoría
- **THEN** la operación no está soportada y no altera ningún dato
