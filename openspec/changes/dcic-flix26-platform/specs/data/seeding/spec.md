# Spec Delta

## Purpose

Carga el dataset semilla provisto por la cátedra en MongoDB de forma automática e idempotente al crear el volumen por primera vez, dejando colecciones e índices listos para el resto del sistema.

## ADDED Requirements

### Requirement: Carga automática del dataset semilla

MongoDB SHALL cargar los archivos semilla del dataset provisto en `dataset/` al inicializarse un volumen vacío, usando scripts en `/docker-entrypoint-initdb.d/`.

#### Scenario: Poblado inicial
- **WHEN** MongoDB arranca por primera vez con un volumen vacío
- **THEN** se cargan las colecciones `movies` y `reviews` con los documentos del dataset de la cátedra
- **AND** la carga finaliza antes de que los servicios consumidores dependan de los datos

#### Scenario: Sin recarga en volumen existente
- **WHEN** MongoDB arranca con un volumen que ya contiene datos
- **THEN** los scripts de inicialización no vuelven a ejecutarse
- **AND** no se duplican documentos

### Requirement: Colecciones del dominio

La base de datos SHALL exponer las colecciones `movies`, `reviews`, `audit_runs`, `audit_details`, `system_status` y `cleaning_runs` con la estructura que consumen los servicios.

#### Scenario: Colecciones disponibles tras el arranque
- **WHEN** el sistema termina de arrancar
- **THEN** existen las colecciones de catálogo, interacciones, auditoría y estado
- **AND** cada colección contiene datos válidos o queda lista para ser escrita por su servicio dueño

### Requirement: Índices de acceso

MongoDB SHALL definir índices que soporten las consultas de catálogo, la deduplicación de votos y las consultas de auditoría.

#### Scenario: Índice único de voto por usuario y película
- **WHEN** se inspeccionan los índices de la colección de reseñas
- **THEN** existe una restricción única sobre la combinación de usuario y película para evitar votos duplicados

#### Scenario: Índices de catálogo
- **WHEN** se consultan películas por título, género o año
- **THEN** las consultas usan índices definidos y responden sin recorrer toda la colección
