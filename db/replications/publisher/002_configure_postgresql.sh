#!/bin/sh
set -eu

cat >> "$PGDATA/postgresql.conf" <<'EOF'

# Security hardening (Stage 5)
password_encryption = scram-sha-256
log_connections = on
log_disconnections = on
log_checkpoints = on
log_hostname = off
idle_in_transaction_session_timeout = '60s'
statement_timeout = '30s'
lock_timeout = '10s'
EOF