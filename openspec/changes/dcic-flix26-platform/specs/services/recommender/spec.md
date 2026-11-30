# Spec Delta

## Purpose

Genera recomendaciones personalizadas y de películas similares con latencia mínima mediante modelos precomputados e índices en memoria, gestionando su propia indexación en arranque en frío y su carga instantánea en arranque tibio.

## ADDED Requirements

### Requirement: Construcción de índices tras datos listos

El recomendador SHALL construir su modelo e índices al recibir la señal de datos saneados.

#### Scenario: Indexación en arranque en frío
- **WHEN** el recomendador recibe el evento `data.clean.ready` y no existen artefactos utilizables
- **THEN** construye sus índices de recomendación a partir de los datos saneados
- **AND** no atiende consultas de recomendación hasta terminar la indexación

### Requirement: Recomendaciones personalizadas precomputadas

El recomendador SHALL servir recomendaciones por usuario a partir de resultados precomputados, sin calcular similitudes completas durante la petición.

#### Scenario: Consulta personalizada de baja latencia
- **WHEN** el backend solicita recomendaciones para un usuario
- **THEN** el recomendador responde desde estructuras en memoria en menos de 100 milisegundos
- **AND** no reentrena ni recalcula el modelo durante la petición

#### Scenario: Usuario sin historial suficiente
- **WHEN** un usuario no tiene historial o éste es insuficiente
- **THEN** el recomendador devuelve una lista de respaldo coherente y no falla

### Requirement: Películas similares precomputadas

El recomendador SHALL servir películas similares a partir de vecindades precomputadas por película.

#### Scenario: Consulta de similares
- **WHEN** el backend solicita películas similares a una película
- **THEN** el recomendador responde desde estructuras en memoria en menos de 100 milisegundos

#### Scenario: Película sin vecinos
- **WHEN** no existen vecinos computados para una película
- **THEN** el recomendador devuelve una lista vacía o de respaldo sin error

### Requirement: Persistencia de artefactos

El recomendador SHALL persistir sus artefactos en un volumen para reutilizarlos en arranques posteriores.

#### Scenario: Guardar artefactos tras indexar
- **WHEN** el recomendador termina de construir sus índices
- **THEN** persiste los artefactos necesarios en un volumen persistente

#### Scenario: Carga en arranque tibio
- **WHEN** el recomendador arranca y existen artefactos válidos en el volumen
- **THEN** los carga en lugar de reentrenar
- **AND** queda operativo en pocos segundos

### Requirement: Confirmación de operatividad

El recomendador SHALL publicar `recommender.ready` cuando esté en condiciones de atender consultas.

#### Scenario: Aviso de disponibilidad
- **WHEN** el recomendador termina de indexar o de cargar artefactos válidos
- **THEN** publica `recommender.ready`

### Requirement: Prohibición de recómputo por petición

El recomendador MUST NOT reentrenar modelos ni calcular similitudes contra todo el catálogo durante una petición HTTP.

#### Scenario: Petición bajo carga
- **WHEN** llegan muchas consultas concurrentes de recomendación
- **THEN** todas se resuelven desde índices precomputados y conservan la latencia objetivo
