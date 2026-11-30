# Spec Delta

## Purpose

Ofrece la experiencia principal de exploración del catálogo cinematográfico: grilla con posters, filtros, búsqueda, ficha de detalle con reseñas históricas y selección de la identidad de usuario activo.

## ADDED Requirements

### Requirement: Exploración visual del catálogo

El frontend SHALL mostrar el catálogo como una grilla de películas con posters, navegable y responsiva.

#### Scenario: Grilla de catálogo
- **WHEN** el usuario abre la página principal
- **THEN** ve una grilla de películas con poster, título y datos básicos
- **AND** la grilla se adapta a distintos tamaños de pantalla

#### Scenario: Navegación paginada o infinita
- **WHEN** el usuario avanza en la grilla
- **THEN** se cargan más películas sin errores de navegación

### Requirement: Filtros y búsqueda

El frontend SHALL permitir filtrar por género y buscar por título.

#### Scenario: Filtrar por género
- **WHEN** el usuario selecciona un género
- **THEN** la grilla se actualiza mostrando sólo películas de ese género

#### Scenario: Buscar por título
- **WHEN** el usuario escribe un término de búsqueda
- **THEN** la grilla se actualiza con las coincidencias de título

### Requirement: Ficha de detalle

El frontend SHALL mostrar la ficha completa de una película con sinopsis, reparto, director y metadatos técnicos.

#### Scenario: Abrir detalle
- **WHEN** el usuario selecciona una película
- **THEN** ve su información técnica, sinopsis (`plot`/`fullplot`), reparto y director

#### Scenario: Lectura de reseñas previas
- **WHEN** el usuario consulta la ficha de una película
- **THEN** puede leer de forma navegable las reseñas y calificaciones históricas de la comunidad

### Requirement: Selector de identidad de usuario

El frontend SHALL permitir elegir el usuario activo entre `usr_0001` y `usr_2000`.

#### Scenario: Cambiar de usuario
- **WHEN** el usuario elige otro identificador en el selector
- **THEN** la interfaz pasa a operar en nombre de ese usuario
- **AND** las recomendaciones personalizadas y el envío de votos usan ese usuario

### Requirement: Catálogo visible durante el saneamiento

El frontend SHALL permitir explorar catálogo, posters, descripciones y reseñas previas incluso cuando el sistema no está plenamente habilitado.

#### Scenario: Exploración en estado transitorio
- **WHEN** el sistema está en fase de saneamiento o indexación
- **THEN** el usuario puede navegar el catálogo y leer descripciones y reseñas existentes
