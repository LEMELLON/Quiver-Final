"""
Quiver IM Lab Runner (Portable PostgreSQL 17)
Subcommands: setup | security | bench | etl | backup | emerging | export-bi | all
Writes reproducible evidence into Updates-From-Final/it-el5/evidence/
"""

from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import statistics
import subprocess
import sys
import time
from pathlib import Path
import psycopg2

ROOT = Path(__file__).resolve().parent.parent
LAB_DIR = Path(__file__).resolve().parent
TOOLS_DIR = ROOT.parent / "im-lab-tools"
PG_BIN = Path(os.environ.get("IM_PGBIN", str(TOOLS_DIR / "pgsql" / "bin")))
PG_DATA = TOOLS_DIR / "pgdata_primary"
EVIDENCE_DIR = ROOT.parent / "Updates-From-Final" / "it-el5" / "evidence"

PG_HOST = "127.0.0.1"
PG_PORT = int(os.environ.get("IM_PGPORT", "55432"))
PG_USER = "postgres"
DB_NAME = "quiver_lab"
RESTORE_DB = "quiver_restore"


def ensure_dirs():
    for sub in ["data", "security", "performance", "etl", "recovery", "nosql", "emerging"]:
        (EVIDENCE_DIR / sub).mkdir(parents=True, exist_ok=True)


def run_cmd(cmd, check=True, env=None):
    res = subprocess.run(cmd, capture_output=True, text=True, env=env)
    if check and res.returncode != 0:
        raise RuntimeError(f"Command failed ({res.returncode}): {' '.join(map(str, cmd))}\n{res.stderr}\n{res.stdout}")
    return res


def ensure_pg_running():
    pg_ctl = PG_BIN / "pg_ctl.exe"
    initdb = PG_BIN / "initdb.exe"
    if not pg_ctl.exists():
        raise FileNotFoundError(f"Portable PostgreSQL not found at {PG_BIN}")
    if not (PG_DATA / "PG_VERSION").exists():
        PG_DATA.mkdir(parents=True, exist_ok=True)
        run_cmd([str(initdb), "-D", str(PG_DATA), "-U", PG_USER, "--encoding=UTF8", "--no-locale"])
        conf = PG_DATA / "postgresql.conf"
        with conf.open("a", encoding="utf-8") as f:
            f.write("\nwal_level = replica\nmax_wal_senders = 4\nmax_replication_slots = 4\nlisten_addresses = '127.0.0.1'\n")
    status = run_cmd([str(pg_ctl), "-D", str(PG_DATA), "status"], check=False)
    if status.returncode != 0:
        log_file = TOOLS_DIR / "pg_primary.log"
        subprocess.run(
            [str(pg_ctl), "-D", str(PG_DATA), "-l", str(log_file), "-o", f"-p {PG_PORT}", "start"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
            check=True,
        )


def stop_pg():
    pg_ctl = PG_BIN / "pg_ctl.exe"
    if (PG_DATA / "PG_VERSION").exists():
        run_cmd([str(pg_ctl), "-D", str(PG_DATA), "stop", "-m", "fast"], check=False)


def connect(dbname="postgres"):
    return psycopg2.connect(host=PG_HOST, port=PG_PORT, user=PG_USER, dbname=dbname)


def psql_file(dbname, path: Path):
    psql = PG_BIN / "psql.exe"
    return run_cmd([str(psql), "-h", PG_HOST, "-p", str(PG_PORT), "-U", PG_USER, "-d", dbname, "-v", "ON_ERROR_STOP=1", "-f", str(path)])


def sanitize_migration_sql(sql_text: str) -> str:
    # Remove extensions/operators not installed in portable plain PG (pgvector) while keeping pgcrypto & pg_trgm
    text = re.sub(r"CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+vector\s*;", "-- [local-pg compat] skipped vector extension;", sql_text, flags=re.IGNORECASE)
    text = re.sub(r"CREATE\s+INDEX\s+[^;]*?USING\s+hnsw[^;]*?;", "-- [local-pg compat] skipped hnsw index;", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"ALTER\s+PUBLICATION\s+supabase_realtime[^;]*?;", "-- [local-pg compat] skipped supabase_realtime;", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"\bvector\(\d+\)", "double precision[]", text, flags=re.IGNORECASE)
    text = re.sub(r"\bvector\b", "double precision[]", text, flags=re.IGNORECASE)
    # Replace pgvector <=> cosine distance operator in hybrid search RPCs with a neutral double precision expression
    text = re.sub(r"[a-zA-Z0-9_\.]+\s*<=>\s*[a-zA-Z0-9_\.]+", "0.0::double precision", text)
    return text


def cmd_setup():
    ensure_dirs()
    ensure_pg_running()
    conn = connect("postgres")
    conn.autocommit = True
    with conn.cursor() as cur:
        cur.execute(f"DROP DATABASE IF EXISTS {DB_NAME}")
        cur.execute(f"CREATE DATABASE {DB_NAME}")
    conn.close()

    psql_file(DB_NAME, LAB_DIR / "00-compat-plain-postgres.sql")

    mig_dir = ROOT / "supabase" / "operational" / "supabase" / "migrations"
    mig_files = sorted(mig_dir.glob("*.sql"))
    tmp_dir = TOOLS_DIR / "sanitized_migrations"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    for mf in mig_files:
        san = sanitize_migration_sql(mf.read_text(encoding="utf-8"))
        out_f = tmp_dir / mf.name
        out_f.write_text(san, encoding="utf-8")
        psql_file(DB_NAME, out_f)

    t0 = time.perf_counter()
    psql_file(DB_NAME, LAB_DIR / "10-generate-dataset.sql")
    gen_s = time.perf_counter() - t0

    chk = psql_file(DB_NAME, LAB_DIR / "20-check-dataset.sql")
    report = f"Dataset load duration: {gen_s:.2f} s\nMigrations applied: {len(mig_files)}\n\n{chk.stdout}"
    (EVIDENCE_DIR / "data" / "E-DATA-01-dataset-check.txt").write_text(report, encoding="utf-8")
    print(f"Setup complete in {gen_s:.2f}s. Saved E-DATA-01-dataset-check.txt")


def cmd_security():
    ensure_dirs()
    ensure_pg_running()
    res = psql_file(DB_NAME, LAB_DIR / "30-security-tests.sql")
    out = res.stdout + "\n" + res.stderr
    (EVIDENCE_DIR / "security" / "E-SEC-01-security-tests.txt").write_text(out, encoding="utf-8")
    print("Security tests complete. Saved E-SEC-01-security-tests.txt")


def explain_json(cur, sql: str):
    cur.execute(f"EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {sql}")
    plan = cur.fetchone()[0][0]
    exec_ms = float(plan["Execution Time"])
    pnode = plan["Plan"]
    shared_hit = int(pnode.get("Shared Hit Blocks", 0))
    shared_read = int(pnode.get("Shared Read Blocks", 0))
    return exec_ms, shared_hit + shared_read, plan


def explain_text(cur, sql: str) -> str:
    cur.execute(f"EXPLAIN (ANALYZE, BUFFERS) {sql}")
    return "\n".join(r[0] for r in cur.fetchall())


def measure_query(conn, sql: str, warmups=3, runs=20):
    with conn.cursor() as cur:
        for _ in range(warmups):
            cur.execute(f"EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {sql}")
            cur.fetchall()
        timings = []
        buffers = []
        for _ in range(runs):
            ms, buf, _ = explain_json(cur, sql)
            timings.append(ms)
            buffers.append(buf)
        plan_txt = explain_text(cur, sql)
    return timings, buffers, plan_txt


def cmd_bench():
    ensure_dirs()
    ensure_pg_running()
    conn = connect(DB_NAME)
    conn.autocommit = True

    queries = {
        "Q-01": {
            "desc": "Subject mastery & learner accuracy rollup across all attempts (40 subjects)",
            "sql": """
                SELECT qz.subject_id, qa.user_id,
                       count(*) AS total_attempts,
                       count(*) FILTER (WHERE qa.is_correct) AS correct_attempts,
                       round(avg(qa.time_ms)::numeric, 1) AS avg_ms
                FROM public.question_attempts qa
                JOIN public.questions qu ON qu.id = qa.question_id
                JOIN public.quizzes qz ON qz.id = qu.quiz_id
                GROUP BY qz.subject_id, qa.user_id
            """,
            "try1_ddl": "CREATE INDEX IF NOT EXISTS idx_qa_q_user_corr_time ON public.question_attempts (question_id, user_id, is_correct, time_ms);",
            "try1_drop": "DROP INDEX IF EXISTS public.idx_qa_q_user_corr_time;",
            "final_ddl": """
                DROP MATERIALIZED VIEW IF EXISTS public.mv_subject_mastery_summary;
                CREATE MATERIALIZED VIEW public.mv_subject_mastery_summary AS
                SELECT qz.subject_id, qa.user_id,
                       count(*) AS total_attempts,
                       count(*) FILTER (WHERE qa.is_correct) AS correct_attempts,
                       round(avg(qa.time_ms)::numeric, 1) AS avg_ms
                FROM public.question_attempts qa
                JOIN public.questions qu ON qu.id = qa.question_id
                JOIN public.quizzes qz ON qz.id = qu.quiz_id
                GROUP BY qz.subject_id, qa.user_id;
                CREATE UNIQUE INDEX idx_mv_subj_mastery ON public.mv_subject_mastery_summary (subject_id, user_id);
            """,
            "after_sql": "SELECT subject_id, user_id, total_attempts, correct_attempts, avg_ms FROM public.mv_subject_mastery_summary;",
        },
        "Q-02": {
            "desc": "Audit log filter by actor_id, entity, and date range, newest first, limit 50",
            "sql": """
                SELECT id, action, entity, entity_id, created_at
                FROM public.audit_logs
                WHERE actor_id = (SELECT id FROM public.profiles ORDER BY created_at LIMIT 1)
                  AND entity = 'questions'
                  AND created_at >= timestamptz '2026-07-01 00:00+08'
                  AND created_at < timestamptz '2026-11-01 00:00+08'
                ORDER BY created_at DESC
                LIMIT 50
            """,
            "drop_existing": "DROP INDEX IF EXISTS public.idx_audit_logs_actor_entity_time;",
            "final_ddl": "CREATE INDEX idx_audit_logs_actor_entity_time ON public.audit_logs (actor_id, entity, created_at DESC);",
            "after_sql": None,
        },
        "Q-03": {
            "desc": "Daily learner attempts count & accuracy for 1 day",
            "sql": """
                SELECT user_id, count(*) AS attempts, count(*) FILTER (WHERE is_correct) AS correct
                FROM public.question_attempts
                WHERE attempted_at >= timestamptz '2026-09-15 00:00+08'
                  AND attempted_at < timestamptz '2026-09-16 00:00+08'
                GROUP BY user_id
            """,
            "drop_existing": "DROP INDEX IF EXISTS public.idx_attempts_attempted_at;",
            "final_ddl": "CREATE INDEX idx_attempts_attempted_at ON public.question_attempts (attempted_at);",
            "after_sql": None,
        },
    }

    raw_rows = []
    summary_lines = ["Query Performance Tuning Summary (20 runs after 3 warm-ups; local PostgreSQL 17)\n"]

    with conn.cursor() as cur:
        # Clean baseline
        cur.execute("DROP MATERIALIZED VIEW IF EXISTS public.mv_subject_mastery_summary;")
        cur.execute("DROP INDEX IF EXISTS public.idx_audit_logs_actor_entity_time;")
        cur.execute("DROP INDEX IF EXISTS public.idx_attempts_attempted_at;")
        cur.execute("VACUUM ANALYZE;")

    for qid, spec in queries.items():
        with conn.cursor() as cur:
            cur.execute("VACUUM ANALYZE;")
        before_t, before_buf, before_plan = measure_query(conn, spec["sql"])

        try1_note = ""
        if qid == "Q-01":
            with conn.cursor() as cur:
                cur.execute(spec["try1_ddl"])
                cur.execute("VACUUM ANALYZE public.question_attempts;")
            t1, _, _ = measure_query(conn, spec["sql"], warmups=2, runs=10)
            pct1 = ((statistics.median(before_t) - statistics.median(t1)) / statistics.median(before_t)) * 100.0
            try1_note = f"First try (covering index on question_attempts): median {statistics.median(t1):.3f} ms ({pct1:+.1f}% gain) -> dropped.\n"
            with conn.cursor() as cur:
                cur.execute(spec["try1_drop"])

        with conn.cursor() as cur:
            cur.execute(spec["final_ddl"])
            cur.execute("VACUUM ANALYZE;")

        after_q = spec["after_sql"] or spec["sql"]
        after_t, after_buf, after_plan = measure_query(conn, after_q)

        refresh_note = ""
        if qid == "Q-01":
            ref_times = []
            with conn.cursor() as cur:
                for _ in range(5):
                    t0 = time.perf_counter()
                    cur.execute("REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_subject_mastery_summary;")
                    ref_times.append((time.perf_counter() - t0) * 1000.0)
            refresh_note = f"Refresh MV concurrently median (5 runs): {statistics.median(ref_times):.3f} ms\n"

        b_med, a_med = statistics.median(before_t), statistics.median(after_t)
        imp = ((b_med - a_med) / b_med) * 100.0
        b_buf_med = int(statistics.median(before_buf))
        a_buf_med = int(statistics.median(after_buf))

        summary_lines.append(
            f"{qid}: {spec['desc']}\n"
            f"  Before: median {b_med:.3f} ms (min {min(before_t):.3f}, max {max(before_t):.3f}), buffers {b_buf_med}\n"
            f"  After:  median {a_med:.3f} ms (min {min(after_t):.3f}, max {max(after_t):.3f}), buffers {a_buf_med}\n"
            f"  Change: -{imp:.1f}% faster\n"
            f"  {try1_note}{refresh_note}"
        )

        for i, val in enumerate(before_t, 1):
            raw_rows.append([qid, "before", i, f"{val:.4f}", before_buf[i - 1]])
        for i, val in enumerate(after_t, 1):
            raw_rows.append([qid, "after", i, f"{val:.4f}", after_buf[i - 1]])

        plan_doc = f"=== {qid} BEFORE ===\n{before_plan}\n\n=== {qid} AFTER ===\n{after_plan}\n"
        (EVIDENCE_DIR / "performance" / f"E-PERF-0{qid[-1]}-plans.txt").write_text(plan_doc, encoding="utf-8")

    (EVIDENCE_DIR / "performance" / "E-PERF-00-summary.txt").write_text("\n".join(summary_lines), encoding="utf-8")
    with (EVIDENCE_DIR / "performance" / "E-PERF-04-raw-timings.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["query_id", "state", "run_no", "exec_ms", "shared_buffers"])
        w.writerows(raw_rows)

    conn.close()
    print("Benchmark complete. Saved E-PERF-00..04")


def cmd_etl():
    ensure_dirs()
    ensure_pg_running()
    psql_file(DB_NAME, LAB_DIR / "40-warehouse-etl.sql")
    conn = connect(DB_NAME)
    conn.autocommit = True

    runs_out = ["Quiver Data Warehouse ETL Runs\n"]
    with conn.cursor() as cur:
        # Run 1: Full load
        t0 = time.perf_counter()
        cur.execute("SELECT * FROM dw.run_etl();")
        r1 = cur.fetchone()
        ms1 = (time.perf_counter() - t0) * 1000.0
        runs_out.append(f"Run 1 (Full Load): run_id={r1[0]}, attempts={r1[3]}, events={r1[4]}, aqg={r1[5]}, rejects={r1[6]}, time={ms1:.1f} ms")

        # Run 2: No source change (idempotence)
        t0 = time.perf_counter()
        cur.execute("SELECT * FROM dw.run_etl();")
        r2 = cur.fetchone()
        ms2 = (time.perf_counter() - t0) * 1000.0
        runs_out.append(f"Run 2 (No Change): run_id={r2[0]}, attempts={r2[3]}, events={r2[4]}, aqg={r2[5]}, rejects={r2[6]}, time={ms2:.1f} ms")

        # Insert 1 new quiz_session + 10 new attempts + 1 new aqg_run for incremental run 3
        cur.execute("""
            WITH new_sess AS (
              INSERT INTO public.quiz_sessions (id, user_id, quiz_id, mode, exam_level, score, accuracy, elapsed_seconds, completed_at, created_at)
              SELECT gen_random_uuid(), owner_id, id, 'normal', 2, 10, 1.0, 120, clock_timestamp(), clock_timestamp()
              FROM public.quizzes LIMIT 1
              RETURNING id, user_id, quiz_id
            ),
            q AS (
              SELECT qu.id AS qid, qv.id AS vid, qu.tier
              FROM public.questions qu
              JOIN public.question_variants qv ON qv.question_id = qu.id AND qv.is_default = true
              JOIN new_sess ns ON ns.quiz_id = qu.quiz_id
              LIMIT 10
            )
            INSERT INTO public.question_attempts (id, session_id, user_id, question_id, variant_id, mode, exam_level, tier, is_correct, time_ms, attempted_at)
            SELECT gen_random_uuid(), ns.id, ns.user_id, q.qid, q.vid, 'normal', 2, q.tier, true, 1500, clock_timestamp()
            FROM new_sess ns CROSS JOIN q;
        """)
        cur.execute("""
            INSERT INTO public.aqg_runs (id, quiz_id, user_id, generation_version, provider, model_id, prompt_template_version, generated_count, verified_count, latency_ms, status, created_at)
            SELECT gen_random_uuid(), id, owner_id, 'v17', 'ollama', 'qwen3:4b', 'tpl-4', 12, 11, 780, 'ok', clock_timestamp()
            FROM public.quizzes LIMIT 1;
        """)

        t0 = time.perf_counter()
        cur.execute("SELECT * FROM dw.run_etl();")
        r3 = cur.fetchone()
        ms3 = (time.perf_counter() - t0) * 1000.0
        runs_out.append(f"Run 3 (Incremental +10 attempts, +1 aqg): run_id={r3[0]}, attempts={r3[3]}, events={r3[4]}, aqg={r3[5]}, rejects={r3[6]}, time={ms3:.1f} ms")

        # Warehouse table counts
        cur.execute("""
            SELECT 'dim_date', count(*) FROM dw.dim_date
            UNION ALL SELECT 'dim_users', count(*) FROM dw.dim_users
            UNION ALL SELECT 'dim_subjects', count(*) FROM dw.dim_subjects
            UNION ALL SELECT 'dim_aqg_versions', count(*) FROM dw.dim_aqg_versions
            UNION ALL SELECT 'fact_question_attempts', count(*) FROM dw.fact_question_attempts
            UNION ALL SELECT 'fact_feature_events', count(*) FROM dw.fact_feature_events
            UNION ALL SELECT 'fact_learning_velocity', count(*) FROM dw.fact_learning_velocity
            UNION ALL SELECT 'fact_aqg_generations', count(*) FROM dw.fact_aqg_generations
        """)
        runs_out.append("\nWarehouse Row Counts after Run 3:")
        for tbl, cnt in cur.fetchall():
            runs_out.append(f"  {tbl}: {cnt}")

    conn.close()
    (EVIDENCE_DIR / "etl" / "E-ETL-01-runs.txt").write_text("\n".join(runs_out), encoding="utf-8")

    rec = psql_file(DB_NAME, LAB_DIR / "41-reconcile.sql")
    (EVIDENCE_DIR / "etl" / "E-ETL-02-reconciliation.txt").write_text(rec.stdout, encoding="utf-8")
    print("ETL & reconciliation complete. Saved E-ETL-01 & E-ETL-02")


def cmd_backup():
    ensure_dirs()
    ensure_pg_running()
    pg_dump = PG_BIN / "pg_dump.exe"
    pg_restore = PG_BIN / "pg_restore.exe"
    dump_path = EVIDENCE_DIR / "recovery" / "quiver_lab.dump"

    t0 = time.perf_counter()
    run_cmd([str(pg_dump), "-h", PG_HOST, "-p", str(PG_PORT), "-U", PG_USER, "-Fc", "-f", str(dump_path), DB_NAME])
    dump_s = time.perf_counter() - t0
    size_bytes = dump_path.stat().st_size
    sha256 = hashlib.sha256(dump_path.read_bytes()).hexdigest()

    conn = connect("postgres")
    conn.autocommit = True
    with conn.cursor() as cur:
        cur.execute(f"DROP DATABASE IF EXISTS {RESTORE_DB};")
        cur.execute(f"CREATE DATABASE {RESTORE_DB};")
    conn.close()

    t1 = time.perf_counter()
    run_cmd([str(pg_restore), "-h", PG_HOST, "-p", str(PG_PORT), "-U", PG_USER, "-d", RESTORE_DB, "--exit-on-error", str(dump_path)])
    restore_s = time.perf_counter() - t1

    tables = ["profiles", "subjects", "questions", "question_attempts", "audit_logs", "aqg_runs"]
    c1, c2 = connect(DB_NAME), connect(RESTORE_DB)
    lines = [
        "Backup & Restore Test Record (TC-DR-01)",
        f"Dump file: {dump_path.name} ({size_bytes:,} bytes)",
        f"SHA-256:   {sha256}",
        f"pg_dump -Fc duration:    {dump_s:.3f} s",
        f"pg_restore duration:     {restore_s:.3f} s",
        "\nTable Row Count Verification:",
    ]
    all_eq = True
    with c1.cursor() as cur1, c2.cursor() as cur2:
        for t in tables:
            cur1.execute(f"SELECT count(*) FROM public.{t}")
            cur2.execute(f"SELECT count(*) FROM public.{t}")
            n1, n2 = cur1.fetchone()[0], cur2.fetchone()[0]
            if n1 != n2:
                all_eq = False
            lines.append(f"  {t}: source={n1} restored={n2} match={n1 == n2}")
    c1.close()
    c2.close()
    lines.append(f"\nResult: {'PASS (0 count differences)' if all_eq else 'FAIL'}")
    (EVIDENCE_DIR / "recovery" / "E-DR-01-restore-test.txt").write_text("\n".join(lines), encoding="utf-8")
    print("Backup/restore test complete. Saved E-DR-01-restore-test.txt")


def cmd_emerging():
    ensure_dirs()
    ensure_pg_running()
    conn = connect(DB_NAME)
    conn.autocommit = True

    out = ["Emerging Database Technology Prototypes (Quiver IM Lab)\n"]

    # Prototype 1: RAG Hybrid Text Search Indexing on source_chunks (12,000 rows)
    q_ilike = "SELECT id, page_no FROM public.source_chunks WHERE content ILIKE '%Write-Ahead Logging%' LIMIT 50;"
    q_fts = "SELECT id, page_no FROM public.source_chunks WHERE fts @@ plainto_tsquery('english', 'Write-Ahead Logging') LIMIT 50;"
    q_trgm = "SELECT id, page_no FROM public.source_chunks WHERE content ILIKE '%Write-Ahead Logging%' LIMIT 50;"

    with conn.cursor() as cur:
        cur.execute("DROP INDEX IF EXISTS public.idx_source_chunks_trgm;")
        cur.execute("VACUUM ANALYZE public.source_chunks;")

    t_ilike, buf_ilike, _ = measure_query(conn, q_ilike, warmups=2, runs=15)
    t_fts, buf_fts, _ = measure_query(conn, q_fts, warmups=2, runs=15)

    with conn.cursor() as cur:
        t0 = time.perf_counter()
        cur.execute("CREATE INDEX idx_source_chunks_trgm ON public.source_chunks USING gin (content gin_trgm_ops);")
        trgm_build_ms = (time.perf_counter() - t0) * 1000.0
        cur.execute("VACUUM ANALYZE public.source_chunks;")
        cur.execute("SELECT pg_relation_size('public.idx_source_chunks_fts'), pg_relation_size('public.idx_source_chunks_trgm');")
        fts_bytes, trgm_bytes = cur.fetchone()

    t_trgm, buf_trgm, _ = measure_query(conn, q_trgm, warmups=2, runs=15)

    out.append("=== Prototype 1: RAG Source Chunk Search Indexing (12,000 rows) ===")
    out.append(f"Seq Scan (ILIKE unindexed): median {statistics.median(t_ilike):.3f} ms, buffers {int(statistics.median(buf_ilike))}")
    out.append(f"tsvector GIN Index:         median {statistics.median(t_fts):.3f} ms, buffers {int(statistics.median(buf_fts))}, index size {fts_bytes:,} bytes")
    out.append(f"pg_trgm GIN Trigram Index:  median {statistics.median(t_trgm):.3f} ms, buffers {int(statistics.median(buf_trgm))}, index size {trgm_bytes:,} bytes, build {trgm_build_ms:.1f} ms\n")

    # Prototype 2: BRIN vs B-tree on append-only question_attempts(attempted_at)
    q_day = """
        SELECT user_id, count(*) AS attempts
        FROM public.question_attempts
        WHERE attempted_at >= timestamptz '2026-09-15 00:00+08'
          AND attempted_at < timestamptz '2026-09-16 00:00+08'
        GROUP BY user_id
    """
    with conn.cursor() as cur:
        cur.execute("SELECT corr(extract(epoch FROM attempted_at)::double precision, ((ctid::text::point)[0])::double precision) FROM public.question_attempts;")
        corr_val = cur.fetchone()[0]
        cur.execute("DROP INDEX IF EXISTS public.idx_attempts_attempted_at;")
        cur.execute("DROP INDEX IF EXISTS public.idx_attempts_attempted_at_brin;")
        t0 = time.perf_counter()
        cur.execute("CREATE INDEX idx_attempts_attempted_at ON public.question_attempts (attempted_at);")
        bt_build_ms = (time.perf_counter() - t0) * 1000.0
        cur.execute("SELECT pg_relation_size('public.idx_attempts_attempted_at');")
        bt_bytes = cur.fetchone()[0]
        cur.execute("VACUUM ANALYZE public.question_attempts;")

    t_bt, buf_bt, _ = measure_query(conn, q_day, warmups=3, runs=20)

    with conn.cursor() as cur:
        cur.execute("DROP INDEX IF EXISTS public.idx_attempts_attempted_at;")
        t0 = time.perf_counter()
        cur.execute("CREATE INDEX idx_attempts_attempted_at_brin ON public.question_attempts USING brin (attempted_at);")
        brin_build_ms = (time.perf_counter() - t0) * 1000.0
        cur.execute("SELECT pg_relation_size('public.idx_attempts_attempted_at_brin');")
        brin_bytes = cur.fetchone()[0]
        cur.execute("VACUUM ANALYZE public.question_attempts;")

    t_brin, buf_brin, _ = measure_query(conn, q_day, warmups=3, runs=20)
    ratio = bt_bytes / brin_bytes if brin_bytes else 0

    out.append("=== Prototype 2: BRIN vs B-tree on append-only question_attempts(attempted_at) (48,010 rows) ===")
    out.append(f"Physical-to-time correlation: {corr_val:.4f}")
    out.append(f"B-tree: size {bt_bytes:,} bytes, build {bt_build_ms:.1f} ms, median read {statistics.median(t_bt):.3f} ms, buffers {int(statistics.median(buf_bt))}")
    out.append(f"BRIN:   size {brin_bytes:,} bytes, build {brin_build_ms:.1f} ms, median read {statistics.median(t_brin):.3f} ms, buffers {int(statistics.median(buf_brin))}")
    out.append(f"Size ratio (B-tree / BRIN): {ratio:.1f}x smaller")

    conn.close()
    (EVIDENCE_DIR / "emerging" / "E-TECH-01-emerging-tech.txt").write_text("\n".join(out), encoding="utf-8")
    print("Emerging tech prototypes complete. Saved E-TECH-01-emerging-tech.txt")


def cmd_export_bi():
    ensure_pg_running()
    conn = connect(DB_NAME)
    with conn.cursor() as cur:
        cur.execute("""
            SELECT event_name, count(*)::int AS total_events, count(DISTINCT user_hash)::int AS unique_learners
            FROM dw.fact_feature_events
            GROUP BY event_name
            ORDER BY total_events DESC
        """)
        top_features = [{"event_name": r[0], "total_events": r[1], "unique_learners": r[2]} for r in cur.fetchall()]

        cur.execute("""
            SELECT to_char(week_start, 'YYYY-MM-DD') AS week_start,
                   count(DISTINCT user_hash)::int AS active_learners,
                   sum(attempts_count)::int AS total_attempts,
                   round(avg(accuracy_rate)::numeric, 4)::float AS avg_accuracy,
                   round(avg(avg_time_ms)::numeric, 1)::float AS avg_ms
            FROM dw.fact_learning_velocity
            GROUP BY week_start
            ORDER BY week_start ASC
            LIMIT 12
        """)
        velocity = [{"week_start": r[0], "active_learners": r[1], "total_attempts": r[2], "avg_accuracy": r[3], "avg_response_ms": r[4]} for r in cur.fetchall()]

        cur.execute("""
            SELECT generation_version, provider, model_id,
                   count(*)::int AS total_runs,
                   sum(generated_count)::int AS total_generated,
                   sum(verified_count)::int AS total_verified,
                   round((sum(verified_count)::numeric / NULLIF(sum(generated_count),0))::numeric, 4)::float AS verification_rate,
                   round(avg(latency_ms)::numeric, 1)::float AS avg_latency_ms
            FROM dw.fact_aqg_generations
            GROUP BY generation_version, provider, model_id
            ORDER BY generation_version
        """)
        aqg = [{"generation_version": r[0], "provider": r[1], "model_id": r[2], "total_runs": r[3], "total_generated": r[4], "total_verified": r[5], "verification_rate": r[6], "avg_latency_ms": r[7]} for r in cur.fetchall()]

        cur.execute("""
            SELECT s.title, count(*)::int AS attempts,
                   round(avg(CASE WHEN f.is_correct THEN 1.0 ELSE 0.0 END)::numeric, 4)::float AS accuracy
            FROM dw.fact_question_attempts f
            JOIN dw.dim_subjects s ON s.subject_id = f.subject_id
            GROUP BY s.title
            ORDER BY attempts DESC
            LIMIT 8
        """)
        subjects = [{"title": r[0], "attempts": r[1], "accuracy": r[2]} for r in cur.fetchall()]

    conn.close()
    bi_path = EVIDENCE_DIR / "etl" / "bi_dashboard_data.json"
    bi_path.write_text(json.dumps({
        "top_features": top_features,
        "velocity": velocity,
        "aqg_versions": aqg,
        "subjects": subjects,
    }, indent=2), encoding="utf-8")
    print(f"Exported BI JSON to {bi_path}")


if __name__ == "__main__":
    action = sys.argv[1] if len(sys.argv) > 1 else "all"
    try:
        if action == "setup":
            cmd_setup()
        elif action == "security":
            cmd_security()
        elif action == "bench":
            cmd_bench()
        elif action == "etl":
            cmd_etl()
        elif action == "backup":
            cmd_backup()
        elif action == "emerging":
            cmd_emerging()
        elif action == "export-bi":
            cmd_export_bi()
        elif action == "stop":
            stop_pg()
        elif action == "all":
            cmd_setup()
            cmd_security()
            cmd_bench()
            cmd_etl()
            cmd_backup()
            cmd_emerging()
            cmd_export_bi()
        else:
            raise ValueError(f"Unknown action: {action}")
    finally:
        if action in ("all", "stop"):
            stop_pg()
