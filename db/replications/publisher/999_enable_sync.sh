#!/bin/sh
set -eu

cat >> "$PGDATA/postgresql.conf" <<'EOF'

# Synchronous physical replication (active after initdb restarts PostgreSQL)
synchronous_commit = on
synchronous_standby_names = 'ANY 1 (replica_1, replica_2)'
EOF