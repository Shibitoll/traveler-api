#!/bin/sh
set -eu

echo "Waiting for publisher (postgres:5432) and publication tp_pub..."
attempts=0
max_attempts=60

until PGPASSWORD=reppass psql -h postgres -p 5432 -U repuser -d "$POSTGRES_DB" -tAc "SELECT 1 FROM pg_publication WHERE pubname='tp_pub'" | grep -q 1; do
    attempts=$((attempts + 1))
    if [ "$attempts" -ge "$max_attempts" ]; then
        echo "ERROR: Publisher did not become ready in time."
        exit 1
    fi
    echo "Publisher not ready yet ($attempts/$max_attempts), sleeping 2s..."
    sleep 2
done

echo "Publisher is ready!"