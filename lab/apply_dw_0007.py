#!/usr/bin/env python3
"""Apply warehouse migration 0007 and verify via PostgREST."""

from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import psycopg2

PROJECT_REF = "xankcilgsjtkupamjjzs"
DEFAULT_ADMIN_SUPABASE_URL = f"https://{PROJECT_REF}.supabase.co"
EXPECTED_DIM_DATE_ROWS = 730

REPO_ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = REPO_ROOT / ".env.local"
MIGRATION_PATH = (
    REPO_ROOT
    / "supabase"
    / "warehouse"
    / "supabase"
    / "migrations"
    / "0007_research_bi_views_and_dim_date.sql"
)

DB_CANDIDATES = [
    ("db.xankcilgsjtkupamjjzs.supabase.co", 5432, "postgres"),
    ("aws-0-ap-southeast-1.pooler.supabase.com", 5432, f"postgres.{PROJECT_REF}"),
    ("aws-0-ap-southeast-1.pooler.supabase.com", 6543, f"postgres.{PROJECT_REF}"),
    ("aws-1-ap-southeast-1.pooler.supabase.com", 5432, f"postgres.{PROJECT_REF}"),
    ("aws-0-us-east-1.pooler.supabase.com", 5432, f"postgres.{PROJECT_REF}"),
]


def load_env(path: Path) -> dict[str, str]:
    """Parse key=value pairs from a .env file without printing values."""
    if not path.is_file():
        raise FileNotFoundError(f"Missing env file: {path}")

    env: dict[str, str] = {}
    for raw_line in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
            val = val[1:-1]
        env[key] = val
    return env


def connect_warehouse(password: str):
    """Try direct and pooler Postgres hosts until one connects."""
    errors: list[str] = []
    for host, port, user in DB_CANDIDATES:
        print(f"Trying {host}:{port} (user={user})...")
        try:
            conn = psycopg2.connect(
                host=host,
                port=port,
                dbname="postgres",
                user=user,
                password=password,
                sslmode="require",
                connect_timeout=10,
            )
            print(f"Connected to {host}:{port} (user={user}).")
            return conn
        except Exception as exc:
            msg = str(exc).replace(password, "[REDACTED]") if password else str(exc)
            first_line = msg.strip().splitlines()[0] if msg.strip() else type(exc).__name__
            print(f"  Failed {host}:{port}: {first_line}")
            errors.append(f"{host}:{port} -> {first_line}")

    raise RuntimeError("All database connection attempts failed:\n  " + "\n  ".join(errors))


def apply_migration(conn, sql_text: str) -> int:
    """Execute migration SQL and NOTIFY pgrst in one transaction."""
    conn.autocommit = False
    try:
        with conn.cursor() as cur:
            cur.execute(sql_text)
            cur.execute("NOTIFY pgrst, 'reload schema';")
            cur.execute("SELECT count(*) FROM dw.dim_date;")
            row_count = cur.fetchone()[0]
        conn.commit()
        return int(row_count)
    except Exception:
        conn.rollback()
        raise


def rest_get(base_url: str, service_key: str, path: str) -> tuple[int, object, dict[str, str]]:
    """Perform a PostgREST GET request against the dw schema."""
    url = f"{base_url.rstrip('/')}/rest/v1/{path.lstrip('/')}"
    req = urllib.request.Request(
        url,
        method="GET",
        headers={
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Accept-Profile": "dw",
            "Prefer": "count=exact",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = resp.read().decode("utf-8")
            headers = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, json.loads(body) if body else None, headers
    except urllib.error.HTTPError as err:
        err_body = err.read().decode("utf-8", errors="replace")
        return err.code, err_body, {}


def verify_postgrest(base_url: str, service_key: str) -> None:
    """Verify dw.dim_date row count and BI views via PostgREST."""
    last_error = ""
    for attempt in range(1, 6):
        status, data, headers = rest_get(
            base_url, service_key, "dim_date?select=date_key&limit=1000"
        )
        if status == 200 and isinstance(data, list):
            row_count = len(data)
            content_range = headers.get("content-range", "")
            print(
                f"GET /rest/v1/dim_date -> HTTP {status}, rows={row_count}"
                + (f", content-range={content_range}" if content_range else "")
            )
            if row_count != EXPECTED_DIM_DATE_ROWS:
                raise AssertionError(
                    f"Expected {EXPECTED_DIM_DATE_ROWS} rows in dw.dim_date, got {row_count}"
                )
            break
        last_error = f"dim_date HTTP {status}: {data}"
        if attempt < 5:
            time.sleep(1.5)
    else:
        raise RuntimeError(f"PostgREST verification failed for dim_date: {last_error}")

    for view_name in ("v_subject_mastery", "v_tier_difficulty"):
        status, data, _ = rest_get(base_url, service_key, f"{view_name}?select=*&limit=5")
        if status != 200:
            raise RuntimeError(f"GET /rest/v1/{view_name} failed: HTTP {status} -> {data}")
        sample_len = len(data) if isinstance(data, list) else 0
        print(f"GET /rest/v1/{view_name} -> HTTP {status} (sample rows={sample_len})")


def main() -> int:
    env = load_env(ENV_PATH)
    dw_password = env.get("DW_DB_PASSWORD", "")
    service_key = env.get("ADMIN_SUPABASE_SERVICE_ROLE_KEY", "")
    admin_url = env.get("NEXT_PUBLIC_ADMIN_SUPABASE_URL") or DEFAULT_ADMIN_SUPABASE_URL

    if not dw_password:
        print("ERROR: DW_DB_PASSWORD is missing in .env.local", file=sys.stderr)
        return 1
    if not service_key:
        print("ERROR: ADMIN_SUPABASE_SERVICE_ROLE_KEY is missing in .env.local", file=sys.stderr)
        return 1
    if not MIGRATION_PATH.is_file():
        print(f"ERROR: Migration file not found: {MIGRATION_PATH}", file=sys.stderr)
        return 1

    sql_text = MIGRATION_PATH.read_text(encoding="utf-8")
    conn = connect_warehouse(dw_password)
    try:
        db_count = apply_migration(conn, sql_text)
        print(
            f"Applied {MIGRATION_PATH.name} + NOTIFY pgrst, 'reload schema'; "
            f"(dw.dim_date DB count={db_count})"
        )
    finally:
        conn.close()

    verify_postgrest(admin_url, service_key)
    print("Verification complete: all checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
