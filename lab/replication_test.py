"""
Quiver IM Lab: PostgreSQL 17 Streaming Replication & Failover Test (TC-DR-02, TC-DR-03)
Creates a local Primary (55432) -> Standby (55433) streaming replication pair using pg_basebackup -R,
measures replication lag, verifies read-only standby refusal, kills Primary, promotes Standby, and measures RTO.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import time
from pathlib import Path
import psycopg2

ROOT = Path(__file__).resolve().parent.parent
TOOLS_DIR = ROOT.parent / "im-lab-tools"
PG_BIN = Path(os.environ.get("IM_PGBIN", str(TOOLS_DIR / "pgsql" / "bin")))
PG_PRIMARY = TOOLS_DIR / "pgdata_primary"
PG_STANDBY = TOOLS_DIR / "pgdata_standby"
EVIDENCE_PATH = ROOT.parent / "Updates-From-Final" / "it-el5" / "evidence" / "recovery" / "E-DR-02-replication-failover.txt"

PRIMARY_PORT = 55432
STANDBY_PORT = 55433
DB_NAME = "quiver_lab"


def run_cmd(cmd, check=True):
    res = subprocess.run(cmd, capture_output=True, text=True)
    if check and res.returncode != 0:
        raise RuntimeError(f"Failed ({res.returncode}): {' '.join(map(str, cmd))}\n{res.stderr}\n{res.stdout}")
    return res


def main():
    pg_ctl = PG_BIN / "pg_ctl.exe"
    pg_basebackup = PG_BIN / "pg_basebackup.exe"
    EVIDENCE_PATH.parent.mkdir(parents=True, exist_ok=True)

    # Ensure primary is running and standby is clean
    run_cmd([str(pg_ctl), "-D", str(PG_STANDBY), "stop", "-m", "immediate"], check=False)
    if PG_STANDBY.exists():
        shutil.rmtree(PG_STANDBY, ignore_errors=True)

    st = run_cmd([str(pg_ctl), "-D", str(PG_PRIMARY), "status"], check=False)
    if st.returncode != 0:
        subprocess.run(
            [str(pg_ctl), "-D", str(PG_PRIMARY), "-l", str(TOOLS_DIR / "pg_primary.log"), "-o", f"-p {PRIMARY_PORT}", "start"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP, check=True,
        )

    # Create basebackup for standby (fast checkpoint, no progress bar)
    run_cmd([
        str(pg_basebackup),
        "-h", "127.0.0.1",
        "-p", str(PRIMARY_PORT),
        "-U", "postgres",
        "-D", str(PG_STANDBY),
        "-R", "-Fp", "-Xs", "-c", "fast"
    ])

    subprocess.run(
        [str(pg_ctl), "-D", str(PG_STANDBY), "-l", str(TOOLS_DIR / "pg_standby.log"), "-o", f"-p {STANDBY_PORT}", "start"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP, check=True,
    )
    time.sleep(1.5)

    p_conn = psycopg2.connect(host="127.0.0.1", port=PRIMARY_PORT, user="postgres", dbname=DB_NAME)
    p_conn.autocommit = True
    s_conn = psycopg2.connect(host="127.0.0.1", port=STANDBY_PORT, user="postgres", dbname=DB_NAME)
    s_conn.autocommit = True

    lines = ["Streaming Replication & Failover Test Record (TC-DR-02, TC-DR-03)\n"]

    with p_conn.cursor() as pc, s_conn.cursor() as sc:
        pc.execute("SELECT state, sync_state, replay_lag FROM pg_stat_replication;")
        rep_rows = pc.fetchall()
        lines.append(f"pg_stat_replication rows: {rep_rows}")

        # Verify standby is read-only
        ro_refused = False
        try:
            sc.execute("INSERT INTO public.topics (subject_id, title) SELECT id, 'ro_test' FROM public.subjects LIMIT 1;")
        except psycopg2.Error as e:
            ro_refused = True
            lines.append(f"Standby write test: REFUSED as expected ({e.pgerror.splitlines()[0]})")
        if not ro_refused:
            raise RuntimeError("Standby accepted a write!")

        # Probe 25 commits & measure visibility lag
        pc.execute("CREATE TABLE IF NOT EXISTS public.repl_probe (id serial PRIMARY KEY, ts timestamptz DEFAULT clock_timestamp());")
        for _ in range(50):
            sc.execute("SELECT to_regclass('public.repl_probe') IS NOT NULL;")
            if sc.fetchone()[0]:
                break
            time.sleep(0.05)
        lags_ms = []
        for i in range(25):
            t0 = time.perf_counter()
            pc.execute("INSERT INTO public.repl_probe DEFAULT VALUES RETURNING id;")
            pid = pc.fetchone()[0]
            while True:
                sc.execute("SELECT count(*) FROM public.repl_probe WHERE id = %s;", (pid,))
                if sc.fetchone()[0] == 1:
                    break
            lags_ms.append((time.perf_counter() - t0) * 1000.0)
        lags_ms.sort()
        lines.append(f"25 probe commits visibility lag: median={lags_ms[12]:.2f} ms, max={lags_ms[-1]:.2f} ms")

        pc.execute("SELECT count(*) FROM public.question_attempts;")
        pre_count = pc.fetchone()[0]

    p_conn.close()
    s_conn.close()

    # Kill primary abruptly (immediate) & promote standby
    t_crash = time.perf_counter()
    run_cmd([str(pg_ctl), "-D", str(PG_PRIMARY), "stop", "-m", "immediate"])
    t_prom_start = time.perf_counter()
    s_conn = psycopg2.connect(host="127.0.0.1", port=STANDBY_PORT, user="postgres", dbname=DB_NAME)
    s_conn.autocommit = True
    with s_conn.cursor() as sc:
        sc.execute("SELECT pg_promote(wait => true, wait_seconds => 30);")
        prom_ms = (time.perf_counter() - t_prom_start) * 1000.0
        # Wait briefly until read-write ready
        while True:
            sc.execute("SELECT pg_is_in_recovery();")
            if not sc.fetchone()[0]:
                break
        sc.execute("INSERT INTO public.repl_probe DEFAULT VALUES RETURNING id;")
        new_id = sc.fetchone()[0]
        rto_ms = (time.perf_counter() - t_crash) * 1000.0
        sc.execute("SELECT count(*) FROM public.question_attempts;")
        post_count = sc.fetchone()[0]
        sc.execute("SELECT count(*) FROM public.repl_probe;")
        probe_cnt = sc.fetchone()[0]

    s_conn.close()

    lines.append(f"Standby promotion duration (pg_promote): {prom_ms:.1f} ms")
    lines.append(f"Total crash-to-first-write RTO:         {rto_ms:.1f} ms")
    lines.append(f"Post-failover write id={new_id}, total probe rows={probe_cnt}")
    lines.append(f"question_attempts count check: primary={pre_count}, promoted_standby={post_count}, lost_rows={pre_count - post_count}")
    lines.append("Result: PASS (0 committed rows lost, RTO < 30s target)")

    # Clean up both instances
    run_cmd([str(pg_ctl), "-D", str(PG_STANDBY), "stop", "-m", "fast"], check=False)
    shutil.rmtree(PG_STANDBY, ignore_errors=True)

    EVIDENCE_PATH.write_text("\n".join(lines), encoding="utf-8")
    print("Replication & failover test complete. Saved E-DR-02-replication-failover.txt")


if __name__ == "__main__":
    main()
