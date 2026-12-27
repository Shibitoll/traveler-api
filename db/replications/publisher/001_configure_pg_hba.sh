#!/bin/sh
set -eu

REP_USER="${REP_USER:?REP_USER is required}"
echo "host replication ${REP_USER} all scram-sha-256" >> "$PGDATA/pg_hba.conf"
pg_ctl -D "$PGDATA" reload