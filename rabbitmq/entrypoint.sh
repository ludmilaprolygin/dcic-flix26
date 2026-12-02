#!/bin/sh
# Genera las definiciones efectivas y arranca RabbitMQ.
#
# Si RabbitMQ importa definiciones al arrancar, NO crea el vhost ni el usuario
# por defecto (RABBITMQ_DEFAULT_USER/PASS). Por eso armamos el archivo final
# acá: usuario y permisos (desde el entorno, con hash de contraseña) + la
# topología versionada de definitions.json. Así no hay credenciales en el repo.
set -eu

: "${RABBITMQ_DEFAULT_USER:?RABBITMQ_DEFAULT_USER no definido}"
: "${RABBITMQ_DEFAULT_PASS:?RABBITMQ_DEFAULT_PASS no definido}"

src=/etc/rabbitmq/definitions.json
out=/tmp/rabbitmq-definitions.json

# hash_password funciona sin nodo corriendo; la última línea es el hash.
hash=$(rabbitmqctl hash_password "$RABBITMQ_DEFAULT_PASS" | tail -n 1)

# definitions.json empieza con "{" en la primera línea: la reemplazamos por
# "{" + users + permissions y concatenamos el resto sin tocarlo.
{
  printf '{\n'
  printf '  "users": [{"name": "%s", "password_hash": "%s", "hashing_algorithm": "rabbit_password_hashing_sha256", "tags": ["administrator"]}],\n' \
    "$RABBITMQ_DEFAULT_USER" "$hash"
  printf '  "permissions": [{"user": "%s", "vhost": "/", "configure": ".*", "write": ".*", "read": ".*"}],\n' \
    "$RABBITMQ_DEFAULT_USER"
  sed '1d' "$src"
} > "$out"
chmod 644 "$out"

exec docker-entrypoint.sh "$@"
