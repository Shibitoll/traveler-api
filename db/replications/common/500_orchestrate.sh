#!/bin/sh
set -eu

run_dir() {
    dir="$1"
    if [ ! -d "$dir" ]; then
        return 0
    fi
    for f in "$dir"/*; do
        [ -e "$f" ] || continue
        case "$f" in
            *.sql)
                echo "[orchestrate] Executing SQL: $f"
                psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -f "$f"
                ;;
            *.sh)
                echo "[orchestrate] Executing SH: $f"
                sh "$f"
                ;;
            *)
                echo "[orchestrate] Skipping: $f"
                ;;
        esac
    done
}

echo "[orchestrate] Starting initialization for DB=$POSTGRES_DB"
run_dir "/docker-entrypoint-migrations"
run_dir "/docker-entrypoint-replications"
echo "[orchestrate] Completed."