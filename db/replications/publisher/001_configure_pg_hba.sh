#!/bin/sh
set -eu

REP_USER="${REP_USER:?REP_USER is required}"
DB_NAME="${POSTGRES_DB:-traveler_db}"
DB_USER="${POSTGRES_USER:-postgres}"
DOCKER_SUBNET="${DOCKER_SUBNET:-172.28.0.0/16}"

cat > "$PGDATA/pg_hba.conf" <<EOF
# Local Unix socket (OS peer authentication inside container)
local   all             all                                     peer

# Localhost loopback (scram-sha-256)
host    all             all             127.0.0.1/32            scram-sha-256
host    all             all             ::1/128                 scram-sha-256

# Application DB access strictly from Docker bridge subnet
host    ${DB_NAME}      ${DB_USER}      ${DOCKER_SUBNET}        scram-sha-256

# Replication user: readiness check on DB + WAL streaming strictly from Docker subnet
host    ${DB_NAME}      ${REP_USER}     ${DOCKER_SUBNET}        scram-sha-256
host    replication     ${REP_USER}     ${DOCKER_SUBNET}        scram-sha-256

# Explicitly reject all other remote connections
host    all             all             0.0.0.0/0               reject
host    all             all             ::/0                    reject
EOF

chmod 600 "$PGDATA/pg_hba.conf"
pg_ctl -D "$PGDATA" reload