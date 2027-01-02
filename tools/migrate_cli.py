#!/usr/bin/env python3
"""
Two-Phase Commit (2PC) DDL/DML migration CLI for 16 PostgreSQL shards.

Usage:
    python tools/migrate_cli.py db/migrations/tests/add_rating_test.sql
    python tools/migrate_cli.py db/migrations/tests/broken_test.sql
    python tools/migrate_cli.py db/migrations/tests/drop_rating_test.sql
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import psycopg
from psycopg.pq import TransactionStatus

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

# Локальне мапування Docker-сервісів на прокинуті порти хоста (з docker compose ps)
DEFAULT_HOST_MAP: dict[str, tuple[str, int]] = {
    "postgres_00": ("127.0.0.1", 5433),
    "postgres_01": ("127.0.0.1", 5434),
    "postgres_02": ("127.0.0.1", 5435),
    "postgres_03": ("127.0.0.1", 5436),
}


@dataclass(frozen=True)
class ShardTarget:
    shard_id: str
    service_host: str
    host: str
    port: int
    dbname: str
    user: str
    password: str


def load_env_file(env_path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not env_path.is_file():
        return values

    for raw_line in env_path.read_text(encoding="utf-8-sig").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        values[key] = value
    return values


def parse_host_map(items: list[str] | None) -> dict[str, tuple[str, int]]:
    host_map = dict(DEFAULT_HOST_MAP)
    if not items:
        return host_map

    for item in items:
        if "=" not in item or ":" not in item.split("=", 1)[1]:
            raise ValueError(
                f"Invalid --host-map entry '{item}'. Expected format: service=host:port"
            )
        service, target = item.split("=", 1)
        target_host, target_port_str = target.rsplit(":", 1)
        host_map[service.strip()] = (target_host.strip(), int(target_port_str.strip()))
    return host_map


def parse_pg_url(raw_url: str) -> tuple[str | None, int | None, str | None]:
    cleaned = raw_url.strip()
    if cleaned.startswith("jdbc:"):
        cleaned = cleaned[5:]
    parsed = urlparse(cleaned)
    dbname = parsed.path.lstrip("/") if parsed.path else None
    return parsed.hostname, parsed.port, dbname


def normalize_shard_entries(raw: Any) -> list[tuple[str, dict[str, Any]]]:
    container: Any = raw
    if isinstance(raw, dict):
        for wrapper_key in ("shards", "mapping", "databases"):
            if wrapper_key in raw and isinstance(raw[wrapper_key], (dict, list)):
                container = raw[wrapper_key]
                break

    entries: list[tuple[str, dict[str, Any]]] = []
    if isinstance(container, dict):
        for key, value in container.items():
            if isinstance(value, str):
                entries.append((str(key), {"url": value}))
            elif isinstance(value, dict):
                entries.append((str(key), value))
    elif isinstance(container, list):
        for idx, item in enumerate(container):
            if not isinstance(item, dict):
                continue
            shard_id = str(
                item.get("shard_id")
                or item.get("shard")
                or item.get("id")
                or item.get("database")
                or item.get("database_name")
                or item.get("db")
                or f"db_{idx:x}"
            )
            entries.append((shard_id, item))
    else:
        raise ValueError("Unsupported mapping.json structure")

    entries.sort(key=lambda pair: pair[0])
    return entries


def load_shards(
    mapping_path: Path,
    env_vars: dict[str, str],
    host_map: dict[str, tuple[str, int]],
    use_internal_hosts: bool,
    cli_user: str | None,
    cli_password: str | None,
) -> list[ShardTarget]:
    if not mapping_path.is_file():
        raise FileNotFoundError(f"Mapping file not found: {mapping_path}")

    raw = json.loads(mapping_path.read_text(encoding="utf-8-sig"))
    entries = normalize_shard_entries(raw)
    if not entries:
        raise ValueError(f"No shard entries found in {mapping_path}")

    default_user = (
        cli_user
        or os.environ.get("DB_USERNAME")
        or os.environ.get("DB_USER")
        or os.environ.get("POSTGRES_USER")
        or env_vars.get("DB_USERNAME")
        or env_vars.get("DB_USER")
        or env_vars.get("POSTGRES_USER")
        or "postgres"
    )
    default_password = (
        cli_password
        if cli_password is not None
        else (
            os.environ.get("DB_PASSWORD")
            or os.environ.get("POSTGRES_PASSWORD")
            or env_vars.get("DB_PASSWORD")
            or env_vars.get("POSTGRES_PASSWORD")
            or "postgres"
        )
    )

    targets: list[ShardTarget] = []
    for shard_id, cfg in entries:
        url_host: str | None = None
        url_port: int | None = None
        url_db: str | None = None
        for url_key in ("url", "jdbcUrl", "jdbc_url", "dsn"):
            if cfg.get(url_key):
                url_host, url_port, url_db = parse_pg_url(str(cfg[url_key]))
                break

        service_host = str(cfg.get("host") or cfg.get("hostname") or url_host or "127.0.0.1")
        internal_port = int(cfg.get("port") or url_port or 5432)
        dbname = str(
            cfg.get("database_name")
            or cfg.get("database")
            or cfg.get("db_name")
            or cfg.get("dbname")
            or cfg.get("db")
            or url_db
            or shard_id
        )

        if use_internal_hosts:
            host, port = service_host, internal_port
        elif cfg.get("external_port") is not None:
            host = str(cfg.get("external_host") or "127.0.0.1")
            port = int(cfg["external_port"])
        elif service_host in host_map:
            host, port = host_map[service_host]
        else:
            host, port = service_host, internal_port

        user = str(cli_user or cfg.get("username") or cfg.get("user") or default_user)
        password = (
            cli_password
            if cli_password is not None
            else str(cfg.get("password") or default_password)
        )

        targets.append(
            ShardTarget(
                shard_id=shard_id,
                service_host=service_host,
                host=host,
                port=port,
                dbname=dbname,
                user=user,
                password=password,
            )
        )

    return targets


def connect_shard(target: ShardTarget, timeout: int) -> psycopg.Connection[Any]:
    return psycopg.connect(
        host=target.host,
        port=target.port,
        dbname=target.dbname,
        user=target.user,
        password=target.password,
        connect_timeout=timeout,
        autocommit=True,
    )


def make_gid(prefix: str, run_id: str, shard_id: str) -> str:
    safe_prefix = re.sub(r"[^a-zA-Z0-9_]", "_", prefix).strip("_")[:40] or "mig"
    safe_shard = re.sub(r"[^a-zA-Z0-9_]", "_", shard_id).strip("_")[:40] or "shard"
    # PostgreSQL обмежує довжину GID у PREPARE TRANSACTION до 200 байт
    return f"{safe_prefix}_{run_id}_{safe_shard}"[:180]


def finalize_prepared(
    target: ShardTarget,
    conn: psycopg.Connection[Any] | None,
    gid: str,
    action: str,
    timeout: int,
) -> tuple[bool, str | None]:
    sql = f"{action} PREPARED '{gid}'"
    active_conn = conn
    for attempt in range(2):
        try:
            if active_conn is None or active_conn.closed:
                active_conn = connect_shard(target, timeout)
            active_conn.execute(sql)
            return True, None
        except Exception as exc:
            if attempt == 0:
                if active_conn is not None and not active_conn.closed:
                    try:
                        active_conn.close()
                    except Exception:
                        pass
                active_conn = None
                continue
            return False, str(exc)
    return False, "Unknown error"


def run_migration(args: argparse.Namespace) -> int:
    sql_path = Path(args.sql_file)
    if not sql_path.is_file():
        print(f"[ERROR] SQL file not found: {sql_path}", file=sys.stderr)
        return 2

    sql_content = sql_path.read_text(encoding="utf-8-sig").strip()
    if not sql_content:
        print(f"[ERROR] SQL file is empty: {sql_path}", file=sys.stderr)
        return 2

    env_vars = load_env_file(Path(args.env_file))
    host_map = parse_host_map(args.host_map)
    shards = load_shards(
        mapping_path=Path(args.mapping),
        env_vars=env_vars,
        host_map=host_map,
        use_internal_hosts=args.use_internal_hosts,
        cli_user=args.user,
        cli_password=args.password,
    )

    run_id = f"{int(time.time())}_{os.getpid()}"
    tx_prefix = args.tx_prefix or sql_path.stem

    print("=" * 72)
    print(f"2PC Migration CLI | file: {sql_path} | shards: {len(shards)}")
    print(f"Mapping: {args.mapping} | run_id: {run_id}")
    print("=" * 72)

    connections: dict[str, psycopg.Connection[Any]] = {}
    prepared: list[tuple[ShardTarget, str]] = []
    failed_shard: tuple[ShardTarget, str] | None = None

    try:
        # Pre-flight: відкриваємо з'єднання та перевіряємо max_prepared_transactions
        print("\n[PRECHECK] Connecting to shards and verifying 2PC support...")
        for target in shards:
            conn = connect_shard(target, args.timeout)
            connections[target.shard_id] = conn
            row = conn.execute("SHOW max_prepared_transactions;").fetchone()
            max_ptx = int(row[0]) if row else 0
            if max_ptx <= 0:
                raise RuntimeError(
                    f"Shard {target.shard_id} ({target.service_host}) has max_prepared_transactions={max_ptx}"
                )
        print(f"[OK] Connected to {len(shards)}/{len(shards)} shards (2PC enabled).")

        # Phase 1: BEGIN -> SQL -> PREPARE TRANSACTION
        print(f"\n[PHASE 1] Executing SQL and preparing transactions ({len(shards)} shards)...")
        for target in shards:
            conn = connections[target.shard_id]
            gid = make_gid(tx_prefix, run_id, target.shard_id)
            try:
                conn.execute("BEGIN;")
                conn.execute(sql_content)
                conn.execute(f"PREPARE TRANSACTION '{gid}';")
                prepared.append((target, gid))
                print(
                    f"  [PREPARE OK]   {target.shard_id:<4} "
                    f"({target.service_host} -> {target.host}:{target.port}/{target.dbname}) gid={gid}"
                )
            except Exception as exc:
                msg = str(exc).strip().splitlines()[0] if str(exc).strip() else repr(exc)
                print(
                    f"  [PREPARE FAIL] {target.shard_id:<4} "
                    f"({target.service_host} -> {target.host}:{target.port}/{target.dbname}): {msg}"
                )
                try:
                    if not conn.closed and conn.info.transaction_status != TransactionStatus.IDLE:
                        conn.execute("ROLLBACK;")
                        print(f"  [LOCAL ROLLBACK] {target.shard_id:<4} open transaction rolled back.")
                except Exception as rb_exc:
                    print(f"  [WARN] Failed local ROLLBACK on {target.shard_id}: {rb_exc}")
                failed_shard = (target, msg)
                break

        # Phase 2: COMMIT PREPARED (all ok) or global ROLLBACK PREPARED (any failed)
        if failed_shard is None and len(prepared) == len(shards):
            print(f"\n[PHASE 2] All {len(shards)}/{len(shards)} prepared. Issuing COMMIT PREPARED...")
            commit_errors: list[tuple[str, str]] = []
            for target, gid in prepared:
                ok, err = finalize_prepared(
                    target, connections.get(target.shard_id), gid, "COMMIT", args.timeout
                )
                if ok:
                    print(f"  [COMMIT OK]    {target.shard_id:<4} gid={gid}")
                else:
                    print(f"  [COMMIT FAIL]  {target.shard_id:<4} gid={gid}: {err}")
                    commit_errors.append((target.shard_id, err or "unknown"))

            if commit_errors:
                print(
                    f"\n[ERROR] COMMIT PREPARED failed on {len(commit_errors)} shard(s). "
                    "Inspect pg_prepared_xacts!",
                    file=sys.stderr,
                )
                return 3

            print(f"\n[SUCCESS] Migration committed across all {len(shards)}/{len(shards)} shards.")
            return 0

        print(
            f"\n[PHASE 2] Failure detected on {failed_shard[0].shard_id if failed_shard else 'unknown'}. "
            f"Issuing global ROLLBACK PREPARED on {len(prepared)} prepared shard(s)..."
        )
        rb_errors: list[tuple[str, str]] = []
        for target, gid in prepared:
            ok, err = finalize_prepared(
                target, connections.get(target.shard_id), gid, "ROLLBACK", args.timeout
            )
            if ok:
                print(f"  [ROLLBACK OK]  {target.shard_id:<4} gid={gid}")
            else:
                print(f"  [ROLLBACK FAIL] {target.shard_id:<4} gid={gid}: {err}")
                rb_errors.append((target.shard_id, err or "unknown"))

        if rb_errors:
            print(
                f"\n[CRITICAL] ROLLBACK PREPARED failed on {len(rb_errors)} shard(s). "
                "Check pg_prepared_xacts manually!",
                file=sys.stderr,
            )
            return 4

        print(
            f"\n[ABORTED CLEANLY] Global rollback finished ({len(prepared)}/{len(prepared)} prepared "
            f"transactions rolled back). No shard was modified."
        )
        return 1

    except Exception as exc:
        print(f"\n[ERROR] {exc}", file=sys.stderr)
        if prepared:
            print(f"[RECOVERY] Rolling back {len(prepared)} prepared shard(s)...", file=sys.stderr)
            for target, gid in prepared:
                ok, err = finalize_prepared(
                    target, connections.get(target.shard_id), gid, "ROLLBACK", args.timeout
                )
                status = "OK" if ok else f"FAIL ({err})"
                print(f"  [ROLLBACK {status}] {target.shard_id} gid={gid}", file=sys.stderr)
        return 1
    finally:
        for conn in connections.values():
            try:
                if not conn.closed:
                    conn.close()
            except Exception:
                pass


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Apply a DDL/DML SQL script atomically across 16 PostgreSQL shards using 2PC."
    )
    parser.add_argument("sql_file", help="Path to the .sql migration script")
    parser.add_argument(
        "--mapping",
        default="config/mapping.json",
        help="Path to shard mapping JSON (default: config/mapping.json)",
    )
    parser.add_argument(
        "--env-file",
        default=".env",
        help="Path to .env file with DB_USERNAME / DB_PASSWORD (default: .env)",
    )
    parser.add_argument(
        "--use-internal-hosts",
        action="store_true",
        help="Connect directly to Docker service hostnames from mapping.json (for running inside Docker network)",
    )
    parser.add_argument(
        "--host-map",
        action="append",
        help="Override host mapping, e.g. --host-map postgres_00=127.0.0.1:5433 (repeatable)",
    )
    parser.add_argument("--user", help="Override database username")
    parser.add_argument("--password", help="Override database password")
    parser.add_argument("--timeout", type=int, default=10, help="Connection timeout in seconds (default: 10)")
    parser.add_argument("--tx-prefix", help="Custom prefix for prepared transaction GID")
    return parser


if __name__ == "__main__":
    sys.exit(run_migration(build_parser().parse_args()))