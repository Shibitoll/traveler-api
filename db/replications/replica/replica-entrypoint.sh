#!/bin/sh
set -eu

PGDATA="${PGDATA:-/var/lib/postgresql/data}"
PRIMARY_HOST="${PRIMARY_HOST:-postgres}"
PRIMARY_PORT="${PRIMARY_PORT:-5432}"
SLOT_NAME="${REPLICATION_SLOT:-replica_1_slot}"
APP_NAME="${APPLICATION_NAME:-replica_1}"
REP_USER="${REP_USER:?REP_USER is required}"
REP_PASS="${REP_PASSWORD:?REP_PASSWORD is required}"
DB_NAME="${POSTGRES_DB:-traveler_db}"

mkdir -p "$PGDATA" /var/run/postgresql
chown -R postgres:postgres "$PGDATA" /var/run/postgresql
chmod 700 "$PGDATA"

if [ ! -s "$PGDATA/PG_VERSION" ]; then
    echo "[replica] Waiting for primary (${PRIMARY_HOST}:${PRIMARY_PORT})..."
    attempts=0
    max_attempts=60
    until PGPASSWORD="$REP_PASS" psql -h "$PRIMARY_HOST" -p "$PRIMARY_PORT" -U "$REP_USER" -d "$DB_NAME" -tAc "SELECT 1" >/dev/null 2>&1; do
        attempts=$((attempts + 1))
        if [ "$attempts" -ge "$max_attempts" ]; then
            echo "[replica] ERROR: Primary did not become ready in time."
            exit 1
        fi
        echo "[replica] Primary not ready yet ($attempts/$max_attempts), sleeping 2s..."
        sleep 2
    done

    echo "[replica] Running pg_basebackup from ${PRIMARY_HOST}:${PRIMARY_PORT} (slot=${SLOT_NAME})..."
    rm -rf "${PGDATA:?}"/*
    PGPASSWORD="$REP_PASS" su-exec postgres pg_basebackup \
        -h "$PRIMARY_HOST" \
        -p "$PRIMARY_PORT" \
        -U "$REP_USER" \
        -D "$PGDATA" \
        -Fp \
        -Xs \
        -P \
        -C \
        -S "$SLOT_NAME"

    touch "$PGDATA/standby.signal"
    cat >> "$PGDATA/postgresql.auto.conf" <<EOF

primary_conninfo = 'host=${PRIMARY_HOST} port=${PRIMARY_PORT} user=${REP_USER} password=${REP_PASS} application_name=${APP_NAME}'
primary_slot_name = '${SLOT_NAME}'
EOF
    chown postgres:postgres "$PGDATA/standby.signal" "$PGDATA/postgresql.auto.conf"
    chmod 600 "$PGDATA/postgresql.auto.conf"
    echo "[replica] Base backup and standby configuration completed."
else
    echo "[replica] Existing data directory detected, skipping pg_basebackup."
fi

echo "[replica] Starting PostgreSQL standby (application_name=${APP_NAME})..."
exec su-exec postgres postgres "$@"