# Spec Delta

## Purpose

Define la orquestación completa de DCIC-Flix26 bajo un único `docker compose up --build`, incluyendo topología de subredes, volúmenes persistentes, healthchecks y el comportamiento de arranque en frío y tibio, sin pasos manuales.

## ADDED Requirements

### Requirement: Arranque con un único comando

El sistema SHALL iniciarse por completo con `docker compose up --build`, sin migraciones manuales, configuración manual de colas ni invocación manual de endpoints de inicialización.

#### Scenario: Levantar todo desde cero
- **WHEN** un evaluador ejecuta `docker compose up --build` en un clon limpio del repositorio
- **THEN** todos los contenedores (`frontend`, `backend`, `ingest-worker`, `cleaning-agent`, `audit-service`, `recommender`, `llm`, `mongodb`, `rabbitmq`) quedan en ejecución
- **AND** el frontend responde por HTTP sin intervención manual

#### Scenario: Sin configuración manual de RabbitMQ
- **WHEN** se inicia el stack
- **THEN** el exchange, las colas, los bindings y la cola de mensajes muertos se crean automáticamente por el código de los servicios o por definiciones versionadas
- **AND** el usuario no ejecuta ningún comando sobre la consola de RabbitMQ

### Requirement: Infraestructura base con imágenes oficiales

MongoDB y RabbitMQ SHALL ejecutarse como contenedores del compose usando sus imágenes oficiales de Docker Hub, sin instancias externas.

#### Scenario: Imágenes oficiales
- **WHEN** se inspecciona el `docker-compose.yml`
- **THEN** el servicio de base de datos usa una imagen oficial de `mongo`
- **AND** el servicio de broker usa una imagen oficial de `rabbitmq`
- **AND** no existen dependencias de servicios de datos fuera del compose

### Requirement: Aislamiento de red del frontend

El contenedor del frontend SHALL estar conectado únicamente a la subred de borde y MUST NOT compartir red con MongoDB ni poder resolver su nombre de host.

#### Scenario: El frontend no resuelve MongoDB
- **WHEN** desde el contenedor del frontend se intenta resolver o conectar al host `mongodb`
- **THEN** la resolución de nombre falla y la conexión es rechazada a nivel de red
- **AND** el frontend sigue funcionando porque todas sus consultas pasan por el backend

#### Scenario: Backend como único mediador
- **WHEN** el frontend necesita datos de catálogo, recomendaciones o auditoría
- **THEN** los obtiene exclusivamente a través del backend por HTTP

### Requirement: Persistencia mediante volúmenes

El sistema SHALL persistir datos, colas, artefactos de recomendación y modelos LLM en volúmenes de Docker, de modo que sobrevivan a reinicios.

#### Scenario: Datos persistentes entre reinicios
- **WHEN** se detiene el stack y se vuelve a levantar sin borrar volúmenes
- **THEN** los datos de MongoDB, las colas de RabbitMQ, los artefactos del recomendador y los modelos del LLM se conservan

### Requirement: Healthchecks y orden de arranque

Cada servicio SHALL exponer un healthcheck y el compose SHALL ordenar la dependencia de arranque de forma que ningún servicio consuma una dependencia aún no disponible.

#### Scenario: Espera de dependencias
- **WHEN** arranca el stack
- **THEN** los servicios que dependen de MongoDB o RabbitMQ esperan a que estén sanos antes de procesar trabajo
- **AND** un servicio que aún no está listo no provoca la caída de otro servicio

### Requirement: Arranque en frío y tibio a nivel de sistema

El sistema SHALL distinguir el primer arranque (datos crudos) de los reinicios posteriores (datos ya saneados) y ajustar el trabajo pesado en consecuencia.

#### Scenario: Primer arranque ejecuta saneamiento
- **WHEN** el sistema arranca sobre un volumen de MongoDB vacío
- **THEN** se cargan los datos semilla y el agente de saneamiento ejecuta el proceso completo

#### Scenario: Reinicio posterior evita saneamiento
- **WHEN** el sistema arranca con un volumen previamente saneado
- **THEN** el agente de saneamiento detecta el estado previo y no repite la limpieza pesada
- **AND** los servicios quedan operativos en pocos segundos
