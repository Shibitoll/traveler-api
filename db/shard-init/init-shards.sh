#!/bin/sh
(
  set -eu

  for db in $SHARD_DBS; do
    exists=$(psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "postgres" \
      -tAc "SELECT 1 FROM pg_database WHERE datname='${db}'")

    if [ "$exists" != "1" ]; then
      echo "[init-shards] Creating database: $db"
      psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "postgres" \
        -c "CREATE DATABASE \"${db}\";"
    fi

    echo "[init-shards] Applying schema to: $db"
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" \
      -f /docker-entrypoint-migrations/001_init_schema.sql
  done

  echo "[init-shards] Done for: $SHARD_DBS"
)