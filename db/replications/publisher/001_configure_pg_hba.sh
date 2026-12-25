#!/bin/sh
set -eu

echo "host replication repuser all scram-sha-256" >> "$PGDATA/pg_hba.conf"
pg_ctl -D "$PGDATA" reload