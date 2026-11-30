# Spec Delta

## Purpose

Expone una ruta oculta de auditoría que permite a los evaluadores inspeccionar visualmente el resumen macro del saneamiento y el detalle de los registros depurados o inferidos por el agente.

## ADDED Requirements

### Requirement: Ruta oculta de auditoría

El frontend SHALL exponer la vista de auditoría en la ruta `/audit`, accesible por URL directa y no enlazada en la navegación pública.

#### Scenario: Acceso directo
- **WHEN** un evaluador navega directamente a `/audit`
- **THEN** se muestra la vista de auditoría

#### Scenario: Sin enlace público
- **WHEN** un usuario navega la interfaz normal
- **THEN** no aparece ningún enlace visible hacia `/audit` en la barra de navegación pública

### Requirement: Tablero de métricas macro

La vista `/audit` SHALL mostrar números consolidados de anomalías detectadas y saneadas.

#### Scenario: Métricas visibles
- **WHEN** se abre `/audit` con una corrida de saneamiento disponible
- **THEN** se muestran totales de películas deduplicadas, años y duraciones normalizados, géneros corregidos, ratings de IMDb ajustados, comentarios basura descartados, reseñas huérfanas eliminadas y notas imputadas por el LLM

### Requirement: Inspección de detalles

La vista `/audit` SHALL permitir explorar registros individuales modificados o depurados.

#### Scenario: Ver antes y después
- **WHEN** el evaluador abre el detalle de un registro corregido
- **THEN** ve el valor anterior, el valor nuevo y el motivo de la corrección

#### Scenario: Ver justificación del LLM
- **WHEN** el evaluador inspecciona una nota imputada por el LLM
- **THEN** ve la justificación de inferencia emitida por el modelo

### Requirement: Navegación y filtrado del detalle

La vista `/audit` SHALL permitir navegar y filtrar los registros de auditoría.

#### Scenario: Filtrar por tipo de anomalía
- **WHEN** el evaluador selecciona un tipo de anomalía
- **THEN** la lista de detalles se filtra por ese tipo y permite paginar los resultados
