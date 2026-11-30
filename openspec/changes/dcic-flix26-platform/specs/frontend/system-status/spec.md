# Spec Delta

## Purpose

Comunica visualmente el estado transitorio del ciclo de vida del sistema y habilita o restringe automáticamente las funciones que dependen del saneamiento y de la indexación, sin recargar la página.

## ADDED Requirements

### Requirement: Indicador de estado transitorio

El frontend SHALL mostrar un indicador claro cuando el sistema está en saneamiento o indexación.

#### Scenario: Aviso en arranque en frío
- **WHEN** el sistema está en fase `BOOTSTRAPPING`, `CLEANING` o `INDEXING`
- **THEN** el frontend muestra un banner o indicador de que la curación/indexación está en curso

#### Scenario: Aviso de estado listo
- **WHEN** el sistema alcanza la fase `READY`
- **THEN** el frontend retira el aviso transitorio e indica operatividad plena

### Requirement: Restricción temporal de funcionalidades

El frontend SHALL mantener deshabilitadas las recomendaciones y el envío de nuevas valoraciones mientras el sistema no esté listo.

#### Scenario: Recomendaciones deshabilitadas
- **WHEN** el sistema no está plenamente habilitado
- **THEN** las secciones de recomendaciones muestran un estado de espera en lugar de resultados

#### Scenario: Votación deshabilitada
- **WHEN** el sistema no está plenamente habilitado
- **THEN** el envío de nuevas valoraciones está pausado o condicionado

### Requirement: Habilitación automática

El frontend SHALL habilitar todas las capacidades automáticamente al detectar la confirmación de datos listos y recomendador operativo.

#### Scenario: Desbloqueo en caliente
- **WHEN** el frontend detecta que el sistema pasó a `READY`
- **THEN** habilita recomendaciones personalizadas, películas similares y envío de votos
- **AND** lo hace sin requerir recarga manual de la página

### Requirement: Arranque tibio inmediato

El frontend SHALL reflejar el estado plenamente habilitado desde el inicio cuando el sistema arranca sobre datos ya saneados.

#### Scenario: Reinicio con datos persistidos
- **WHEN** el sistema arranca en modo tibio y reporta `READY` casi de inmediato
- **THEN** el frontend muestra las capacidades habilitadas desde el primer render útil
