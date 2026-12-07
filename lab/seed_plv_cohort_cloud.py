#!/usr/bin/env python3
"""
Controlled PLV BSIT Cohort Cloud Seeder & Live DW ETL Reconciliation.

1. Cleans QA test subjects in Project 1 (preserving team_demo, 89d5a553..., 582270a3...)
   and resets Project 2 DW tables + watermarks.
2. Seeds 18 PLV cohort students, 6 IT/CS subjects, 12 quizzes, 84 verified MCQ questions,
   24 aqg_runs (v14-baseline .. v17-predicate) + question_nlp_variables with generated_stem,
   1,512 question_attempts across 6 weeks (2026-10-26..2026-12-05), and 600 feature_event_outbox rows.
3. Drains Project 1 -> Project 2 via embed-and-sync-dw Edge Function and refreshes learning velocity.
4. Queries live Project 2 views and writes Updates-From-Final/it-el5/evidence/etl/live_dw_reconciliation.json.
"""

from __future__ import annotations

import json
import os
import random
import re
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlparse

import psycopg2
import psycopg2.extras
from psycopg2.extras import Json, execute_values

psycopg2.extras.register_uuid()

REPO_ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = REPO_ROOT / ".env.local"
EVIDENCE_OUT = (
    REPO_ROOT.parent
    / "Updates-From-Final"
    / "it-el5"
    / "evidence"
    / "etl"
    / "live_dw_reconciliation.json"
)

TEAM_DEMO_ID = uuid.UUID("0aaa5f69-22b7-4f67-a636-eb06ae20e55f")
EXISTING_ITEL5_SUBJECT_ID = uuid.UUID("89d5a553-a470-4a46-b0bf-e34775fb66d1")
EXISTING_ITEL5_QUIZ_ID = uuid.UUID("582270a3-6102-44a4-befb-9fba7f253665")

DEFAULT_OP_REF = "nscwqfohvgsskognybyi"
DEFAULT_DW_REF = "xankcilgsjtkupamjjzs"

QA_SUBJECT_TITLES = (
    "E2E Biology",
    "Visual Check Bio",
    "ZZ Qwen Subject",
    "ZZ QwenM Subject",
)

NS = uuid.UUID("7f3d4b2a-9c1e-4b88-a412-901234567890")


def det_uuid(label: str) -> uuid.UUID:
    return uuid.uuid5(NS, label)


def load_env(path: Path) -> dict[str, str]:
    """Parse key=value pairs from .env.local without printing secrets."""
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


def ref_from_url(url: str, default_ref: str) -> str:
    if not url:
        return default_ref
    host = urlparse(url).hostname or ""
    m = re.match(r"^([a-z0-9-]+)\.supabase\.co$", host)
    return m.group(1) if m else default_ref


def connect_supabase_pg(project_ref: str, password: str, label: str):
    """Try direct and pooler Postgres hosts until one connects."""
    candidates = [
        (f"db.{project_ref}.supabase.co", 5432, "postgres"),
        ("aws-0-ap-southeast-1.pooler.supabase.com", 5432, f"postgres.{project_ref}"),
        ("aws-0-ap-southeast-1.pooler.supabase.com", 6543, f"postgres.{project_ref}"),
        ("aws-1-ap-southeast-1.pooler.supabase.com", 5432, f"postgres.{project_ref}"),
        ("aws-1-ap-southeast-1.pooler.supabase.com", 6543, f"postgres.{project_ref}"),
        ("aws-0-us-east-1.pooler.supabase.com", 5432, f"postgres.{project_ref}"),
    ]
    errors: list[str] = []
    for host, port, user in candidates:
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
            print(f"[{label}] Connected via {host}:{port} (user={user})")
            return conn
        except Exception as exc:
            msg = str(exc).replace(password, "[REDACTED]") if password else str(exc)
            first_line = msg.strip().splitlines()[0] if msg.strip() else type(exc).__name__
            errors.append(f"{host}:{port} -> {first_line}")
    raise RuntimeError(f"[{label}] All DB connection attempts failed:\n  " + "\n  ".join(errors))


def edit_distance_norm(a: str, b: str) -> float:
    """Normalized Levenshtein distance matching embed-and-sync-dw/index.ts."""
    a = a[:500]
    b = b[:500]
    mx = max(len(a), len(b))
    if mx == 0:
        return 0.0
    prev = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        cur = [i] + [0] * len(b)
        ai = a[i - 1]
        for j in range(1, len(b) + 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (0 if ai == b[j - 1] else 1))
        prev = cur
    return prev[-1] / mx


def mutate_stem_to_distance(final_stem: str, target_ratio: float, rng: random.Random) -> str:
    """Create a synthetic generated_stem whose normalized Levenshtein distance to final_stem is ~target_ratio."""
    n = min(len(final_stem), 500)
    if n == 0 or target_ratio <= 0.0:
        return final_stem
    # Insert/replace characters at evenly spaced positions or append/prepend draft phrasing
    k = max(1, round(target_ratio * n))
    chars = list(final_stem[:n])
    # Replace k/2 chars and insert a draft prefix/suffix if needed, or pure substitutions
    indices = rng.sample(range(n), min(k, n))
    for idx in indices:
        ch = chars[idx]
        if ch.isalpha():
            chars[idx] = "x" if ch.lower() != "x" else "z"
        elif ch == " ":
            chars[idx] = "_"
        else:
            chars[idx] = "q"
    candidate = "".join(chars)
    # Fine-tune if needed
    return candidate


SUBJECT_SPECS = [
    (
        EXISTING_ITEL5_SUBJECT_ID,
        "IT EL5 - Database Systems & Data Warehousing",
        "Relational modeling, normalization, query optimization, ETL pipelines, and star-schema data warehousing.",
        [
            "IT EL5 Quiz 1: Relational Modeling & Indexing",
            "IT EL5 Quiz 2: Star Schema & ETL Pipelines",
        ],
        EXISTING_ITEL5_QUIZ_ID,
    ),
    (
        det_uuid("subject:IT301"),
        "IT 301 - Information Management",
        "Enterprise data governance, ACID transactions, concurrency control, and backup recovery.",
        [
            "IT 301 Quiz 1: Transactions & Concurrency",
            "IT 301 Quiz 2: Data Governance & Recovery",
        ],
        None,
    ),
    (
        det_uuid("subject:CS204"),
        "CS 204 - Data Structures & Algorithms",
        "Asymptotic analysis, trees, graphs, hashing, and dynamic programming.",
        [
            "CS 204 Quiz 1: Trees, Heaps & Hashing",
            "CS 204 Quiz 2: Graph Algorithms & Complexity",
        ],
        None,
    ),
    (
        det_uuid("subject:IT305"),
        "IT 305 - Web Systems & Technologies",
        "HTTP semantics, REST APIs, authentication, caching, and modern frontend state.",
        [
            "IT 305 Quiz 1: HTTP, REST & Auth Flows",
            "IT 305 Quiz 2: Caching, CORS & Web Security",
        ],
        None,
    ),
    (
        det_uuid("subject:IT308"),
        "IT 308 - Information Assurance & Security",
        "Threat modeling, cryptography, RBAC/RLS, network defense, and incident response.",
        [
            "IT 308 Quiz 1: Cryptography & Access Control",
            "IT 308 Quiz 2: Application Security & Auditing",
        ],
        None,
    ),
    (
        det_uuid("subject:CS302"),
        "CS 302 - Software Engineering",
        "SDLC, requirements engineering, design patterns, automated testing, and CI/CD.",
        [
            "CS 302 Quiz 1: Architecture & Design Patterns",
            "CS 302 Quiz 2: Testing, CI/CD & Maintainability",
        ],
        None,
    ),
]

# 7 curated question templates per subject (14 per subject? No: 7 per quiz -> 84 total, 28 per tier!)
# Each tuple: (tier, target_term, stem, choices, correct_idx, svo_subject, svo_verb, svo_object, discourse, entity_type)
QUESTION_BANK: dict[str, list[tuple]] = {
    "IT EL5 - Database Systems & Data Warehousing": [
        (1, "Third Normal Form", "Which condition must a relation satisfy to be in Third Normal Form (3NF) beyond 2NF?", ["No transitive dependencies of non-key attributes on candidate keys", "All attributes must be atomic", "No partial dependencies on composite keys", "Every determinant must be a superkey"], 0, "Third Normal Form", "eliminates", "transitive dependencies", "definition", "Concept"),
        (1, "Star Schema", "In a dimensional data warehouse, which table type stores measurable business events and foreign keys to dimensions?", ["Fact table", "Bridge table", "Lookup view", "Staging log"], 0, "Fact table", "stores", "measurable events", "definition", "Architecture"),
        (1, "B-Tree Index", "What is the primary advantage of a B-Tree index for range predicates such as WHERE created_at >= '2026-10-01'?", ["Maintains sorted key order for logarithmic range scans", "Compresses all JSONB payloads automatically", "Eliminates the need for vacuuming", "Guarantees zero write amplification"], 0, "B-Tree index", "supports", "sorted range scans", "cause_effect", "DataStructure"),
        (2, "ETL Watermark", "Why does an incremental ETL pipeline persist a high-watermark timestamp in an operations table?", ["To extract only records modified or created since the last successful batch", "To encrypt PII columns before loading", "To bypass foreign-key checks in the warehouse", "To replace database WAL archiving"], 0, "incremental ETL pipeline", "uses", "high-watermark timestamps", "purpose", "Process"),
        (2, "Materialized View", "How does a materialized view differ from a standard SQL view when serving BI dashboards?", ["It physically persists query results on disk until refreshed", "It forbids GROUP BY aggregations", "It automatically streams row-level CDC events", "It cannot be indexed"], 0, "materialized view", "persists", "precomputed query results", "contrast", "DatabaseObject"),
        (2, "SCD Type 2", "When tracking historical changes to a student's academic program in a dimension table, which SCD strategy preserves full history?", ["Type 2: insert a new row with effective start/end timestamps", "Type 0: reject all attribute updates", "Type 1: overwrite the existing row in place", "Type 3: drop the dimension table nightly"], 0, "SCD Type 2", "preserves", "historical attribute versions", "application", "Pattern"),
        (3, "Partition Pruning", "A 50M-row fact table is range-partitioned monthly by occurred_at. What happens when a query filters on occurred_at BETWEEN '2026-11-01' AND '2026-11-15'?", ["The planner skips all partitions outside November 2026 via partition pruning", "PostgreSQL performs a full sequential scan across all partitions", "The query fails unless a hash index exists on every partition", "All partitions are merged into a temporary heap"], 0, "query planner", "applies", "partition pruning", "cause_effect", "Optimization"),
        (1, "Surrogate Key", "Why are surrogate integer or UUID keys preferred over natural business keys in warehouse dimension tables?", ["They isolate the warehouse from upstream natural-key changes and composite joins", "They eliminate the need for primary keys", "They automatically hash user PII", "They reduce disk usage to zero"], 0, "surrogate keys", "isolate", "dimension joins", "purpose", "Concept"),
        (1, "OLAP vs OLTP", "Which workload characteristic best describes an OLAP data warehouse compared to an OLTP operational database?", ["Read-heavy analytical aggregations across large historical slices", "High-frequency single-row inserts and updates", "Strict 3NF normalization on every query", "Sub-millisecond point lookups by primary key only"], 0, "OLAP workload", "emphasizes", "analytical aggregations", "contrast", "Architecture"),
        (2, "EXPLAIN ANALYZE", "In PostgreSQL EXPLAIN (ANALYZE, BUFFERS), what does a high 'Shared Read' count relative to 'Shared Hit' indicate?", ["Pages had to be fetched from OS/disk rather than PostgreSQL shared_buffers", "The query used an index-only scan", "All rows were served from the client cache", "Parallel workers were disabled"], 0, "Shared Read", "indicates", "disk page fetches", "diagnostic", "Telemetry"),
        (2, "Foreign Data Wrapper", "What is a key architectural trade-off of decoupling Project 1 OLTP from Project 2 DW via async HTTP/Edge sync instead of synchronous FDW?", ["Operational writes stay fast and isolated from warehouse downtime", "Warehouse queries always see uncommitted transactions", "Operational RLS policies are disabled", "Network TLS is no longer needed"], 0, "async ETL sync", "isolates", "operational latency", "tradeoff", "Architecture"),
        (3, "Covering Index", "You observe a Heap Fetch bottleneck on an index scan for (subject_id, user_id) selecting is_correct. Which index change enables an Index-Only Scan?", ["Add INCLUDE (is_correct) to create a covering index", "Convert the index to BRIN", "Drop the primary key constraint", "Set fillfactor to 10"], 0, "covering index", "enables", "index-only scans", "application", "Optimization"),
        (3, "Grain Mismatch", "A BI query joins fact_question_attempts directly to fact_learning_velocity on user_hash and gets inflated attempt counts. What is the root cause?", ["Fan-out join across two fact tables at different grains", "Missing NOT NULL constraint on time_ms", "Using LEFT JOIN instead of RIGHT JOIN", "PostgreSQL autovacuum lag"], 0, "grain mismatch", "causes", "fan-out inflation", "diagnostic", "DataModeling"),
        (3, "Idempotent Ingest", "During an ETL retry after a network timeout, the same 200-row batch is posted twice to the warehouse. Which SQL construct prevents duplicate fact rows?", ["INSERT ... ON CONFLICT (id) DO NOTHING", "TRUNCATE TABLE before every batch", "SELECT DISTINCT * in the client UI", "Disabling primary key constraints"], 0, "ON CONFLICT DO NOTHING", "ensures", "idempotent ingestion", "application", "Reliability"),
    ],
    "IT 301 - Information Management": [
        (1, "ACID Atomicity", "Which ACID property guarantees that either all operations of a transaction commit or none take effect?", ["Atomicity", "Isolation", "Durability", "Consistency"], 0, "Atomicity", "guarantees", "all-or-nothing execution", "definition", "Concept"),
        (1, "Write-Ahead Logging", "What is the primary purpose of Write-Ahead Logging (WAL) in relational databases?", ["Ensure durability and crash recovery by logging changes before data pages flush", "Compress table rows before insertion", "Authenticate client connections", "Replace foreign key constraints"], 0, "Write-Ahead Logging", "ensures", "crash recovery durability", "purpose", "Mechanism"),
        (2, "MVCC", "How does PostgreSQL Multi-Version Concurrency Control (MVCC) allow readers and writers to avoid blocking each other?", ["Readers see a consistent snapshot of row versions while writers create new tuples", "Writers lock the entire table exclusively on every SELECT", "All queries run serially on a single thread", "Old row versions are deleted before commit"], 0, "MVCC", "provides", "non-blocking snapshots", "mechanism", "Concurrency"),
        (2, "Deadlock", "Two transactions acquire locks on rows A and B in opposite orders and wait indefinitely. How does PostgreSQL resolve this?", ["Detects the wait-for cycle and aborts one transaction as the deadlock victim", "Freezes both connections permanently", "Automatically merges both transactions", "Escalates to a cluster restart"], 0, "deadlock detector", "aborts", "one victim transaction", "cause_effect", "Concurrency"),
        (3, "Point-in-Time Recovery", "After an accidental DELETE without a WHERE clause at 14:15, which backup combination restores the database to 14:14?", ["Base physical backup plus archived WAL segments replayed up to 14:14", "A logical pg_dump taken three days earlier alone", "Rebuilding indexes with REINDEX", "Running VACUUM FULL"], 0, "PITR", "replays", "WAL up to target time", "application", "Recovery"),
        (1, "Referential Integrity", "Which constraint enforces that every quiz_id in public.questions must correspond to an existing row in public.quizzes?", ["FOREIGN KEY constraint", "CHECK constraint", "UNIQUE constraint", "DEFAULT constraint"], 0, "FOREIGN KEY", "enforces", "referential integrity", "definition", "Constraint"),
        (1, "Logical Backup", "Which PostgreSQL utility produces a portable SQL script or custom archive of schema and data?", ["pg_dump", "pg_basebackup", "pg_ctl", "pg_stat_activity"], 0, "pg_dump", "exports", "logical database backups", "definition", "Tool"),
        (2, "Isolation Level", "Which anomaly is prevented by Repeatable Read in PostgreSQL compared to Read Committed?", ["Non-repeatable reads within the same transaction", "Dirty reads (already prevented in Read Committed)", "Syntax errors in DDL", "Disk full errors"], 0, "Repeatable Read", "prevents", "non-repeatable reads", "contrast", "Concurrency"),
        (2, "RPO vs RTO", "In disaster recovery planning, what does Recovery Point Objective (RPO) measure?", ["Maximum acceptable amount of data loss measured in time", "Maximum acceptable downtime duration", "Total cost of cloud storage", "CPU utilization during backup"], 0, "RPO", "measures", "acceptable data loss", "definition", "Governance"),
        (3, "VACUUM", "Why does a high-update OLTP table degrade in scan speed if autovacuum is disabled?", ["Dead tuples accumulate and bloat heap pages", "Foreign keys stop working", "WAL files stop rotating", "User passwords expire"], 0, "dead tuples", "cause", "table bloat", "cause_effect", "Maintenance"),
        (1, "Data Dictionary", "Where does PostgreSQL store metadata about tables, columns, and constraints?", ["System catalogs such as pg_class and information_schema", "Client browser localStorage", "Environment variables", "Application CSS bundles"], 0, "system catalogs", "store", "schema metadata", "definition", "Architecture"),
        (2, "CHECK Constraint", "What happens when an INSERT attempts to set tier = 4 on a column with CHECK (tier IN (1, 2, 3))?", ["The database rejects the statement with a check constraint violation", "PostgreSQL silently clamps the value to 3", "The row is inserted with NULL", "The trigger converts it to 1"], 0, "CHECK constraint", "rejects", "invalid domain values", "cause_effect", "Constraint"),
        (3, "Connection Pooling", "When 500 serverless functions open direct Postgres connections simultaneously, what problem does PgBouncer transaction pooling solve?", ["Exhaustion of max_connections and per-backend memory overhead", "SQL injection vulnerabilities", "Missing primary keys", "Slow DNS resolution"], 0, "transaction pooling", "prevents", "connection exhaustion", "application", "Scalability"),
        (3, "Replication Lag", "An application writes a profile update to the primary and immediately reads from an async replica, seeing stale data. Which pattern fixes this?", ["Read-your-own-writes routing to the primary for the user's session", "Adding more indexes to the replica", "Increasing WAL retention", "Using SELECT DISTINCT"], 0, "read-your-writes", "routes", "recent writers to primary", "application", "Replication"),
    ],
    "CS 204 - Data Structures & Algorithms": [
        (1, "Hash Table", "What is the average-case time complexity of lookup in a well-sized hash table?", ["O(1)", "O(log n)", "O(n)", "O(n log n)"], 0, "hash table", "achieves", "O(1) average lookup", "definition", "DataStructure"),
        (1, "Binary Search Tree", "Which traversal of a Binary Search Tree visits nodes in non-decreasing sorted order?", ["In-order traversal", "Pre-order traversal", "Post-order traversal", "Level-order BFS"], 0, "in-order traversal", "produces", "sorted key sequence", "definition", "Algorithm"),
        (2, "BFS vs DFS", "Which graph traversal algorithm guarantees finding the shortest path in terms of edge count in an unweighted graph?", ["Breadth-First Search (BFS)", "Depth-First Search (DFS)", "Topological Sort", "Kruskal's Algorithm"], 0, "BFS", "finds", "unweighted shortest path", "contrast", "Algorithm"),
        (2, "Min-Heap", "What is the time complexity of extracting the minimum element and restoring the heap property in a binary min-heap of n elements?", ["O(log n)", "O(1)", "O(n)", "O(n^2)"], 0, "extract-min", "requires", "O(log n) sift-down", "complexity", "DataStructure"),
        (3, "Dynamic Programming", "Which two properties must a problem exhibit to be solved effectively with Dynamic Programming?", ["Optimal substructure and overlapping subproblems", "Greedy choice and negative cycles", "Sorted input and constant space", "Bipartite graph structure"], 0, "dynamic programming", "requires", "overlapping subproblems", "definition", "Paradigm"),
        (1, "Big-O Notation", "If an algorithm performs T(n) = 3n^2 + 100n + 50 operations, what is its tight asymptotic upper bound?", ["O(n^2)", "O(n)", "O(n log n)", "O(1)"], 0, "Big-O", "simplifies", "dominant quadratic term", "definition", "Complexity"),
        (1, "Stack", "Which data structure follows Last-In, First-Out (LIFO) ordering and backs function call frames?", ["Stack", "Queue", "Priority Queue", "Disjoint Set"], 0, "stack", "enforces", "LIFO ordering", "definition", "DataStructure"),
        (2, "Dijkstra's Algorithm", "Why does Dijkstra's shortest-path algorithm fail on graphs containing negative-weight edges?", ["It assumes finalized distances cannot decrease later via negative edges", "It only works on trees", "It requires O(n^3) memory", "It cannot handle directed edges"], 0, "Dijkstra", "assumes", "non-negative edge weights", "limitation", "Algorithm"),
        (2, "Quicksort Pivot", "When does deterministic Quicksort degrade to O(n^2) time complexity?", ["When the pivot consistently splits the array into 0 and n-1 elements", "When the array contains distinct random numbers", "When n is a power of two", "When using an auxiliary array"], 0, "bad pivot selection", "causes", "O(n^2) degradation", "cause_effect", "Algorithm"),
        (3, "Trie", "Why is a Trie (prefix tree) preferred over a hash set for interactive autocomplete suggestions?", ["It supports efficient prefix-range enumeration in O(L) time", "It uses less memory for random UUIDs", "It sorts integers in O(1)", "It eliminates pointer indirection"], 0, "Trie", "enables", "O(L) prefix lookup", "application", "DataStructure"),
        (1, "Queue", "Which data structure is used to schedule tasks in First-In, First-Out (FIFO) order?", ["Queue", "Stack", "Max-Heap", "AVL Tree"], 0, "queue", "enforces", "FIFO ordering", "definition", "DataStructure"),
        (2, "Union-Find", "With path compression and union by rank, what is the amortized time per operation of Disjoint Set Union?", ["O(alpha(n)), nearly constant", "O(n)", "O(n log n)", "O(2^n)"], 0, "Union-Find", "achieves", "inverse Ackermann amortized time", "complexity", "DataStructure"),
        (3, "Levenshtein Distance", "How does dynamic programming compute the edit distance between two strings of lengths m and n in O(min(m,n)) space?", ["By keeping only the previous and current DP rows instead of the full m x n matrix", "By hashing both strings into 64-bit integers", "By sorting characters alphabetically", "By using BFS on a binary tree"], 0, "rolling-row DP", "reduces", "space to O(min(m,n))", "application", "Algorithm"),
        (3, "Topological Sort", "A course prerequisite graph has a cycle CS204 -> CS302 -> CS204. What happens when Kahn's algorithm runs on it?", ["The output contains fewer vertices than the graph, detecting the cycle", "It produces a valid linear ordering anyway", "It converts the graph into a min-heap", "It runs in O(1) time"], 0, "Kahn's algorithm", "detects", "cycles via leftover nodes", "diagnostic", "Algorithm"),
    ],
    "IT 305 - Web Systems & Technologies": [
        (1, "HTTP Status 401", "Which HTTP status code indicates that a request lacks valid authentication credentials?", ["401 Unauthorized", "403 Forbidden", "404 Not Found", "429 Too Many Requests"], 0, "401 Unauthorized", "signals", "missing or invalid credentials", "definition", "Protocol"),
        (1, "Idempotent Methods", "Which HTTP method is defined as idempotent, meaning repeating it produces the same server state as calling it once?", ["PUT", "POST", "CONNECT", "PATCH (in general)"], 0, "PUT", "guarantees", "idempotent state replacement", "definition", "Protocol"),
        (2, "CORS Preflight", "Why does a browser send an HTTP OPTIONS preflight request before a cross-origin POST with custom header x-dw-sync-secret?", ["To verify the server permits the origin, method, and custom header", "To compress the JSON body", "To cache DNS records", "To bypass TLS certificate checks"], 0, "CORS preflight", "verifies", "cross-origin permissions", "mechanism", "Security"),
        (2, "JWT Signature", "What does verifying a JWT's cryptographic signature guarantee to the API server?", ["The token claims were issued by the trusted signer and have not been tampered with", "The payload is encrypted and unreadable by the client", "The user's password is stored in the browser", "The token can never expire"], 0, "JWT signature", "proves", "claim integrity", "purpose", "Security"),
        (3, "Cache-Control", "An API endpoint returns user-specific quiz scores. Which Cache-Control directive prevents shared CDN caches from storing one user's response for another?", ["Cache-Control: private, no-store", "Cache-Control: public, max-age=86400", "ETag: weak", "Vary: Accept-Encoding"], 0, "private, no-store", "prevents", "shared CDN caching", "application", "Caching"),
        (1, "REST Resource", "In RESTful API design, which HTTP method is conventionally used to retrieve a resource without side effects?", ["GET", "POST", "DELETE", "PUT"], 0, "GET", "retrieves", "resource representations safely", "definition", "Architecture"),
        (1, "HTTPS TLS", "What security properties does TLS provide for HTTP traffic between a browser and an API?", ["Confidentiality, integrity, and server authentication", "Automatic SQL injection immunity", "Client-side React hydration", "Zero server CPU overhead"], 0, "TLS", "provides", "transport confidentiality and integrity", "definition", "Protocol"),
        (2, "SSR vs CSR", "Why can Server-Side Rendering (SSR) improve First Contentful Paint compared to pure Client-Side Rendering?", ["The server sends pre-rendered HTML before large JS bundles finish executing", "SSR eliminates HTTP requests entirely", "SSR runs SQL queries inside the browser", "CSR cannot use CSS"], 0, "SSR", "improves", "initial HTML render time", "contrast", "Architecture"),
        (2, "HttpOnly Cookie", "Why are session refresh tokens often stored in HttpOnly cookies rather than localStorage?", ["JavaScript cannot read HttpOnly cookies, mitigating XSS token theft", "localStorage is limited to 10 bytes", "HttpOnly cookies bypass HTTPS", "Browsers never send cookies automatically"], 0, "HttpOnly cookie", "mitigates", "XSS token exfiltration", "purpose", "Security"),
        (3, "Rate Limiting 429", "Your Edge Function receives bursts of 1,000 requests/sec from a single IP. Which response pattern signals clients to back off cleanly?", ["Return 429 Too Many Requests with a Retry-After header", "Return 200 OK with an empty body", "Return 500 Internal Server Error", "Drop the TCP socket without headers"], 0, "429 + Retry-After", "guides", "client backoff", "application", "Reliability"),
        (1, "DOM", "What is the Document Object Model (DOM) in a web browser?", ["An in-memory tree representation of an HTML document manipulated via JavaScript", "A relational database engine", "A CSS preprocessor", "A DNS record type"], 0, "DOM", "represents", "HTML as a mutable tree", "definition", "Concept"),
        (2, "Content-Type", "What happens when a client sends JSON in a POST body without setting Content-Type: application/json?", ["Server frameworks may fail to parse req.json() or treat the body as plain text", "The browser automatically converts it to XML", "TLS handshake fails", "The server upgrades to WebSockets"], 0, "missing Content-Type", "breaks", "server body parsing", "cause_effect", "Protocol"),
        (3, "Webhook HMAC", "How should a webhook receiver verify that an incoming POST payload genuinely came from the sender?", ["Compute HMAC-SHA256 over the raw body with a shared secret and compare in constant time", "Check the User-Agent header string", "Trust any request from port 443", "Validate JSON syntax only"], 0, "constant-time HMAC", "authenticates", "webhook payloads", "application", "Security"),
        (3, "Optimistic UI", "A student clicks 'Submit Answer' on a flaky network. How should optimistic UI handle a server validation failure?", ["Roll back the optimistic state and display the server error cleanly", "Silently mark the answer correct locally", "Reload the entire browser tab", "Disable all buttons permanently"], 0, "optimistic rollback", "restores", "consistent client state", "application", "UX"),
    ],
    "IT 308 - Information Assurance & Security": [
        (1, "CIA Triad", "In Information Assurance, what do the three pillars of the CIA triad stand for?", ["Confidentiality, Integrity, and Availability", "Compliance, Identity, and Auditing", "Cryptography, Intrusion, and Access", "Control, Isolation, and Authentication"], 0, "CIA triad", "defines", "core security properties", "definition", "Concept"),
        (1, "Least Privilege", "What does the Principle of Least Privilege require when assigning database roles?", ["Grant each user or service only the minimum permissions needed for its task", "Give every authenticated user superuser access", "Share a single admin password across developers", "Disable logging on service accounts"], 0, "Least Privilege", "restricts", "excessive permissions", "definition", "Policy"),
        (2, "Row Level Security", "How does PostgreSQL Row Level Security (RLS) protect multi-tenant tables like public.subjects?", ["Policies filter or reject rows per-user using auth.uid() at the database engine level", "It encrypts column names in SQL", "It only runs in the frontend React app", "It replaces HTTPS"], 0, "PostgreSQL RLS", "enforces", "row-level access policies", "mechanism", "AccessControl"),
        (2, "Timing Attack", "Why should shared-secret comparisons use constant-time equality instead of standard string ===?", ["Standard comparisons short-circuit on the first mismatch, leaking prefix timing", "Constant-time comparison compresses the secret", "Standard === cannot compare ASCII strings", "Constant-time comparison bypasses hashing"], 0, "constant-time compare", "prevents", "timing side-channel leaks", "cause_effect", "Cryptography"),
        (3, "PII Anonymization", "Before streaming operational user_id values to an analytics warehouse, why is SHA-256(salt || user_id) preferred over raw UUIDs?", ["It enables per-user longitudinal joins without exposing reversible user identities", "It allows the warehouse to email students directly", "It reduces row count by 90%", "It replaces database backups"], 0, "salted SHA-256 hash", "enables", "pseudonymous longitudinal joins", "application", "Privacy"),
        (1, "Hashing vs Encryption", "How does cryptographic password hashing (e.g., bcrypt/Argon2) differ from symmetric encryption?", ["Hashing is one-way and not meant to be decrypted; encryption is reversible with a key", "Hashing uses smaller keys than AES", "Encryption cannot protect files", "Hashing requires an asymmetric public key"], 0, "password hashing", "provides", "one-way verification", "contrast", "Cryptography"),
        (1, "SQL Injection", "Which coding practice is the primary defense against SQL injection in backend services?", ["Parameterized queries / prepared statements", "Client-side CSS validation", "Base64-encoding SQL strings", "Hiding error messages only"], 0, "parameterized queries", "prevent", "SQL injection", "definition", "AppSec"),
        (2, "RBAC", "In Role-Based Access Control (RBAC), how are permissions managed as an organization scales?", ["Permissions are bound to roles, and users are assigned to roles", "Every user gets custom per-line firewall rules", "Passwords are rotated hourly", "All endpoints become public"], 0, "RBAC", "decouples", "users from raw permissions", "mechanism", "AccessControl"),
        (2, "SECURITY DEFINER", "What risk arises if a PostgreSQL SECURITY DEFINER function omits SET search_path = public?", ["A caller could shadow objects via a malicious schema in search_path", "The function runs 100x slower", "RLS policies are automatically enabled", "The function cannot return UUIDs"], 0, "omitted search_path", "exposes", "schema-shadowing privilege escalation", "diagnostic", "DatabaseSecurity"),
        (3, "Secret Rotation", "A DW_SYNC_SHARED_SECRET is accidentally printed in a CI log. What is the correct immediate remediation?", ["Rotate the secret in both Project 1 and Project 2, invalidate old secret, and audit logs", "Delete the CI log line and keep using the same secret", "Base64-encode the secret in .env", "Disable the Edge Function permanently"], 0, "secret rotation", "neutralizes", "leaked credentials", "application", "IncidentResponse"),
        (1, "MFA", "Why does Multi-Factor Authentication (MFA) reduce account takeover risk compared to passwords alone?", ["An attacker needs something the user has/is in addition to a stolen password", "MFA eliminates the need for TLS", "MFA encrypts the database", "MFA makes passwords shorter"], 0, "MFA", "requires", "independent authentication factors", "definition", "Identity"),
        (2, "Audit Trail", "Why should admin_audit_logs be append-only for standard admin roles?", ["To preserve non-repudiation and forensic integrity during incident investigations", "To increase disk fragmentation", "To allow admins to erase mistakes", "To speed up SELECT * queries"], 0, "append-only audit log", "preserves", "forensic integrity", "purpose", "Governance"),
        (3, "SSRF", "An Edge Function fetches a user-supplied URL without validation. Which vulnerability allows probing internal metadata endpoints?", ["Server-Side Request Forgery (SSRF)", "Cross-Site Scripting (XSS)", "Clickjacking", "Buffer Overflow"], 0, "unvalidated URL fetch", "enables", "SSRF attacks", "diagnostic", "AppSec"),
        (3, "Defense in Depth", "Combining Vercel edge headers, Supabase RLS, quiz_secrets schema isolation, and server-side grading RPCs exemplifies which principle?", ["Defense in depth (layered security controls)", "Security through obscurity", "Single point of failure", "Implicit trust"], 0, "layered controls", "implement", "defense in depth", "application", "Architecture"),
    ],
    "CS 302 - Software Engineering": [
        (1, "Unit Testing", "What is the primary goal of unit testing in software engineering?", ["Verify individual functions or modules in isolation against expected behavior", "Replace all production monitoring", "Test physical network cables", "Measure cloud billing costs"], 0, "unit testing", "verifies", "isolated module behavior", "definition", "Testing"),
        (1, "Separation of Concerns", "Why do well-structured web applications separate database schemas, domain validation, and UI components?", ["To reduce coupling and make each layer easier to test and evolve independently", "To increase the number of npm dependencies", "To force every change to edit 10 files", "To avoid using TypeScript"], 0, "separation of concerns", "reduces", "module coupling", "purpose", "Architecture"),
        (2, "Idempotency in CI/CD", "Why should database migration scripts and seeders be written to be idempotent or version-tracked?", ["Re-running or resuming deployments will not corrupt state or fail on existing objects", "It eliminates the need for version control", "It makes SQL run without a database", "It skips all tests"], 0, "idempotent migrations", "prevent", "re-run state corruption", "purpose", "DevOps"),
        (2, "Dependency Injection", "How does injecting a repository or clock interface improve testability?", ["Tests can substitute deterministic fakes without hitting live networks or wall-clock time", "It compiles Python into C++", "It removes all interfaces", "It disables type checking"], 0, "dependency injection", "enables", "deterministic unit tests", "mechanism", "DesignPattern"),
        (3, "Schema Contract Drift", "Project 1's Edge Function sends a payload validated by a shared Zod schema in packages/db. What failure mode does sharing this schema prevent?", ["Silent contract drift between producer and warehouse ingest consumer", "Hardware RAM failure", "DNS propagation delay", "CSS layout shift"], 0, "shared schema contract", "prevents", "producer-consumer drift", "application", "Architecture"),
        (1, "Git Branching", "Why do teams use pull requests with automated CI checks before merging into main?", ["To catch regressions and review code quality before integrating into the release branch", "To delete commit history", "To avoid writing documentation", "To bypass code review"], 0, "CI-gated PRs", "catch", "regressions before merge", "definition", "Workflow"),
        (1, "Semantic Versioning", "In SemVer (MAJOR.MINOR.PATCH), when should the MAJOR version be incremented?", ["When introducing incompatible breaking API changes", "When fixing a typo in a comment", "When adding a backwards-compatible helper", "On every git commit"], 0, "MAJOR bump", "signals", "breaking API changes", "definition", "Release"),
        (2, "Technical Debt", "What is 'technical debt' in a software project?", ["The future maintenance cost incurred by choosing a quick workaround over a cleaner design", "Unpaid cloud hosting invoices", "Hardware depreciation", "The number of lines in README.md"], 0, "technical debt", "increases", "future maintenance cost", "definition", "Process"),
        (2, "Mocking vs Integration", "Why are unit tests with mocked DBs insufficient on their own for verifying SQL migrations and RLS?", ["Mocks do not execute real Postgres query plans, constraints, or RLS policies", "Mocks are always slower than cloud DBs", "SQL cannot be tested", "Unit tests cannot run in CI"], 0, "integration tests", "verify", "real DB constraints and RLS", "contrast", "Testing"),
        (3, "Circuit Breaker", "When an external AI provider experiences elevated timeouts, how does a fallback/circuit-breaker pattern protect the user experience?", ["Routes requests to a healthy fallback provider instead of queuing until all workers time out", "Retries infinitely in a tight loop", "Deletes user sessions", "Returns HTTP 200 with corrupted JSON"], 0, "fallback routing", "preserves", "service availability", "application", "Resilience"),
        (1, "Regression Test", "What is a regression test?", ["A test added to ensure a previously fixed bug does not reappear in future changes", "A test that only measures CPU temperature", "A test deleted after passing once", "A manual UI screenshot"], 0, "regression test", "guards", "against recurring bugs", "definition", "Testing"),
        (2, "Observability", "Which three signals form the classic pillars of production observability?", ["Logs, metrics, and distributed traces", "HTML, CSS, and JavaScript", "CPU, RAM, and SSD", "Git, Jira, and Slack"], 0, "observability", "combines", "logs, metrics, and traces", "definition", "Operations"),
        (3, "Outbox Pattern", "Why does Quiver write telemetry to feature_event_outbox in Project 1 instead of calling Project 2 inline on every user click?", ["Keeps user-facing requests fast and resilient even if the warehouse is temporarily unreachable", "Avoids creating database tables", "Allows anonymous users to query the warehouse", "Eliminates timestamps"], 0, "transactional outbox", "decouples", "user latency from DW sync", "application", "Architecture"),
        (3, "Code Review", "During code review, you notice two Edge Functions duplicating the same Levenshtein helper. What refactoring improves maintainability?", ["Extract the shared helper into a common module imported by both functions", "Copy it a third time for symmetry", "Inline it into SQL", "Delete all tests"], 0, "shared helper extraction", "eliminates", "logic duplication", "application", "Refactoring"),
    ],
}

# 24 AQG runs across 4 versions (6 runs each: 1 per subject per version)
AQG_VERSION_SPECS = [
    # (version, provider, model_id, prompt_template_version, target_edit_dist, target_acc_rate, latency_base, created_base)
    ("v14-baseline", "openrouter", "qwen/qwen-2.5-7b-instruct", "aqg-v14", 0.24, 0.68, 2450, datetime(2026, 10, 26, 9, 0, tzinfo=timezone.utc)),
    ("v15-distractor", "openrouter", "qwen/qwen-2.5-14b-instruct", "aqg-v15", 0.18, 0.76, 2100, datetime(2026, 11, 2, 9, 0, tzinfo=timezone.utc)),
    ("v16-predicate", "openrouter", "qwen/qwen-2.5-32b-instruct", "aqg-v16", 0.12, 0.83, 1850, datetime(2026, 11, 12, 9, 0, tzinfo=timezone.utc)),
    ("v17-predicate", "openrouter", "qwen/qwen-2.5-72b-instruct", "aqg-v17", 0.08, 0.91, 1520, datetime(2026, 11, 23, 9, 0, tzinfo=timezone.utc)),
]

FEATURE_EVENTS = [
    ("quiz_started", "/subjects/{sid}/quiz/{qid}"),
    ("question_answered", "/subjects/{sid}/quiz/{qid}"),
    ("study_schedule_viewed", "/dashboard/study-plan"),
    ("aqg_generated", "/subjects/{sid}/maker"),
    ("source_uploaded", "/subjects/{sid}/sources"),
    ("flashcard_flipped", "/subjects/{sid}/flashcards"),
    ("mastery_checked", "/dashboard/mastery"),
]


def cleanup_project1(cur) -> None:
    print("[P1] Cleaning QA test subjects and previous cohort seed data...")
    cur.execute(
        "DELETE FROM public.subjects WHERE title = ANY(%s) AND id <> %s;",
        (list(QA_SUBJECT_TITLES), EXISTING_ITEL5_SUBJECT_ID),
    )
    print(f"[P1] Deleted QA subjects: {cur.rowcount}")

    # Remove previous cohort seeded attempts/sessions/events/runs/questions/quizzes (keeping team_demo's existing subject & quiz)
    cohort_emails = [f"plv_cohort_{i:02d}@cohort.quiver.local" for i in range(1, 19)]
    cur.execute("SELECT id FROM auth.users WHERE email = ANY(%s);", (cohort_emails,))
    old_cohort_ids = [r[0] for r in cur.fetchall()]
    if old_cohort_ids:
        cur.execute("DELETE FROM public.feature_event_outbox WHERE user_id = ANY(%s);", (old_cohort_ids,))
        cur.execute("DELETE FROM public.question_attempts WHERE user_id = ANY(%s);", (old_cohort_ids,))
        cur.execute("DELETE FROM public.quiz_sessions WHERE user_id = ANY(%s);", (old_cohort_ids,))

    # Delete previous cohort AQG runs (deterministic IDs)
    aqg_run_ids = [
        det_uuid(f"aqg_run:{ver}:{s_idx}")
        for ver, *_ in AQG_VERSION_SPECS
        for s_idx in range(len(SUBJECT_SPECS))
    ]
    cur.execute("DELETE FROM public.question_nlp_variables WHERE aqg_run_id = ANY(%s);", (aqg_run_ids,))
    cur.execute("DELETE FROM public.aqg_runs WHERE id = ANY(%s);", (aqg_run_ids,))

    # Delete deterministic cohort questions on the reused IT EL5 quiz so re-runs are clean
    cur.execute(
        "DELETE FROM public.questions WHERE quiz_id = %s AND id = ANY(%s);",
        (
            EXISTING_ITEL5_QUIZ_ID,
            [det_uuid(f"question:{EXISTING_ITEL5_QUIZ_ID}:{i}") for i in range(14)],
        ),
    )


def cleanup_project2(cur) -> None:
    print("[P2] Clearing DW star-schema tables and resetting watermarks...")
    cur.execute(
        """
        TRUNCATE TABLE
          dw.fact_question_attempts,
          dw.fact_feature_events,
          dw.fact_learning_velocity,
          dw.fact_aqg_generations,
          dw.dim_users,
          dw.dim_subjects,
          dw.dim_aqg_versions
        CASCADE;
        """
    )
    cur.execute("DELETE FROM admin_ops.dw_sync_watermarks;")
    print("[P2] DW tables truncated and watermarks reset.")


def seed_project1(cur) -> dict:
    rng = random.Random(20261206)

    # 1. Seed 18 cohort students in auth.users + public.profiles
    cohort_users: list[tuple[uuid.UUID, str, str]] = []
    for i in range(1, 19):
        email = f"plv_cohort_{i:02d}@cohort.quiver.local"
        uid = det_uuid(f"user:{email}")
        display_name = f"PLV BSIT Student {i:02d}"
        cohort_users.append((uid, email, display_name))

    cur.execute(
        """
        INSERT INTO auth.users (
          instance_id, id, aud, role, email, encrypted_password,
          email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
          created_at, updated_at
        )
        SELECT
          '00000000-0000-0000-0000-000000000000'::uuid,
          u.id,
          'authenticated',
          'authenticated',
          u.email,
          crypt('CohortPass2026!', gen_salt('bf')),
          now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('full_name', u.display_name),
          now(),
          now()
        FROM unnest(%s::uuid[], %s::text[], %s::text[]) AS u(id, email, display_name)
        ON CONFLICT (id) DO UPDATE SET
          email = EXCLUDED.email,
          updated_at = now();
        """,
        (
            [u[0] for u in cohort_users],
            [u[1] for u in cohort_users],
            [u[2] for u in cohort_users],
        ),
    )

    execute_values(
        cur,
        """
        INSERT INTO public.profiles (id, display_name)
        VALUES %s
        ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name;
        """,
        [(u[0], u[2]) for u in cohort_users],
    )
    print(f"[P1] Upserted {len(cohort_users)} cohort students.")

    # 2. Seed 6 subjects + subject_members + 12 quizzes
    subjects_info = []  # (subject_id, title, [quiz_ids])
    for subj_id, title, desc, quiz_titles, reuse_quiz_id in SUBJECT_SPECS:
        cur.execute(
            """
            INSERT INTO public.subjects (id, owner_id, title, description)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET
              title = EXCLUDED.title,
              description = EXCLUDED.description,
              updated_at = now();
            """,
            (subj_id, TEAM_DEMO_ID, title, desc),
        )
        # Ensure cohort students are viewer members
        execute_values(
            cur,
            """
            INSERT INTO public.subject_members (subject_id, user_id, role)
            VALUES %s
            ON CONFLICT (subject_id, user_id) DO NOTHING;
            """,
            [(subj_id, u[0], "viewer") for u in cohort_users],
        )

        q_ids = []
        for q_idx, q_title in enumerate(quiz_titles):
            qid = reuse_quiz_id if (q_idx == 0 and reuse_quiz_id is not None) else det_uuid(f"quiz:{subj_id}:{q_idx}")
            cur.execute(
                """
                INSERT INTO public.quizzes (id, subject_id, owner_id, title, description)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (id) DO UPDATE SET
                  title = EXCLUDED.title,
                  updated_at = now();
                """,
                (qid, subj_id, TEAM_DEMO_ID, q_title, f"Controlled PLV cohort assessment for {title}"),
            )
            q_ids.append(qid)
        subjects_info.append((subj_id, title, q_ids))
    print(f"[P1] Upserted {len(subjects_info)} subjects and 12 quizzes.")

    # 3. Seed 84 verified MCQ questions (14 per subject, 7 per quiz, 28 per Tier 1/2/3)
    # Also track questions per subject for AQG linking
    all_questions = []  # dicts with id, subject_id, quiz_id, tier, stem, variant_id, svo...
    subj_questions_map: dict[uuid.UUID, list[dict]] = {}

    for subj_id, title, q_ids in subjects_info:
        bank = QUESTION_BANK[title]
        assert len(bank) == 14
        subj_questions_map[subj_id] = []
        for idx, item in enumerate(bank):
            tier, target_term, stem, choices, correct_idx, svo_s, svo_v, svo_o, disc, ent = item
            quiz_id = q_ids[0] if idx < 7 else q_ids[1]
            sort_order = (idx % 7) + 1
            question_id = det_uuid(f"question:{quiz_id}:{idx}")
            variant_id = det_uuid(f"variant:{question_id}:default")

            cur.execute(
                """
                INSERT INTO public.questions (
                  id, quiz_id, sort_order, source_page, target_term,
                  source_snippet, question_snippet, answer_snippet,
                  answer_scope, tier, definition_type, verification_status, verify_tier
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'inside', %s, 'new', 'verified', 1)
                ON CONFLICT (id) DO UPDATE SET
                  tier = EXCLUDED.tier,
                  target_term = EXCLUDED.target_term,
                  verification_status = 'verified',
                  verify_tier = 1,
                  updated_at = now();
                """,
                (
                    question_id,
                    quiz_id,
                    sort_order,
                    (idx % 12) + 1,
                    target_term,
                    f"{target_term}: {choices[correct_idx]}",
                    stem,
                    choices[correct_idx],
                    tier,
                ),
            )

            cur.execute(
                """
                INSERT INTO public.question_variants (
                  id, question_id, variant_type, stem_style, question_text, choices, is_default, sort_order
                )
                VALUES (%s, %s, 'mcq', 'interrogative', %s, %s, true, 0)
                ON CONFLICT (id) DO UPDATE SET
                  question_text = EXCLUDED.question_text,
                  choices = EXCLUDED.choices,
                  is_default = true,
                  updated_at = now();
                """,
                (variant_id, question_id, stem, Json(choices)),
            )

            cur.execute(
                """
                INSERT INTO quiz_secrets.variant_answer_keys (variant_id, correct_answer_index)
                VALUES (%s, %s)
                ON CONFLICT (variant_id) DO UPDATE SET
                  correct_answer_index = EXCLUDED.correct_answer_index,
                  updated_at = now();
                """,
                (variant_id, correct_idx),
            )

            q_rec = {
                "id": question_id,
                "subject_id": subj_id,
                "quiz_id": quiz_id,
                "variant_id": variant_id,
                "tier": tier,
                "stem": stem,
                "svo_s": svo_s,
                "svo_v": svo_v,
                "svo_o": svo_o,
                "disc": disc,
                "ent": ent,
            }
            all_questions.append(q_rec)
            subj_questions_map[subj_id].append(q_rec)

    tier_counts = {1: 0, 2: 0, 3: 0}
    for q in all_questions:
        tier_counts[q["tier"]] += 1
    print(f"[P1] Upserted {len(all_questions)} verified MCQ questions (Tiers: {tier_counts}).")

    # 4. Seed 24 aqg_runs (6 per version) + linked question_nlp_variables
    # Distribute the 14 questions per subject across 4 versions: [3, 3, 4, 4] = 14 questions per subject!
    # Wait: acceptance_rate = rowQids.size / generated_count.
    # v14: 3 / 4 = 0.75 or 3 / 5 = 0.60 -> mix [4,5,4,5,5,4] -> avg ~0.675
    # v15: 3 / 4 = 0.75 -> avg 0.75
    # v16: 4 / 5 = 0.80 -> avg 0.80 (or 5/6? let's use generated_count=5 for 4 qs = 0.80, or 3/4 and 4/5)
    # v17: 4 / 4 = 1.00 and 4 / 5 = 0.80 -> mix [4,4,5,4,4,5] -> avg ~0.933 or [4,4,4,5,5,5] -> avg 0.90!
    slices = [(0, 3), (3, 6), (6, 10), (10, 14)]
    gen_counts_by_ver = {
        "v14-baseline": [5, 4, 5, 4, 5, 4],     # 3/5=0.60, 3/4=0.75 -> avg 0.675
        "v15-distractor": [4, 4, 4, 4, 4, 4],   # 3/4=0.75
        "v16-predicate": [5, 5, 5, 4, 5, 5],    # 4/5=0.80, 4/4=1.00 -> avg 0.833
        "v17-predicate": [4, 4, 4, 5, 4, 5],    # 4/4=1.00, 4/5=0.80 -> avg 0.933 (or [4,4,5,4,5,5]=0.90)
    }

    aqg_run_count = 0
    nlp_count = 0
    for v_idx, (ver, provider, model_id, prompt_ver, target_ed, _acc, lat_base, dt_base) in enumerate(AQG_VERSION_SPECS):
        s_start, s_end = slices[v_idx]
        for s_idx, (subj_id, title, q_ids) in enumerate(subjects_info):
            run_id = det_uuid(f"aqg_run:{ver}:{s_idx}")
            qs = subj_questions_map[subj_id][s_start:s_end]
            gen_count = gen_counts_by_ver[ver][s_idx]
            ver_count = len(qs)
            created_at = dt_base + timedelta(hours=s_idx * 3)
            latency_ms = lat_base + rng.randint(-120, 140)
            quiz_id = q_ids[0] if v_idx < 2 else q_ids[1]

            cur.execute(
                """
                INSERT INTO public.aqg_runs (
                  id, quiz_id, user_id, generation_version, provider, model_id,
                  prompt_template_version, retrieved_chunk_ids, raw_context_excerpt,
                  generated_count, verified_count, latency_ms, status, dw_synced_at, created_at
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, '{}', %s, %s, %s, %s, 'ok', NULL, %s);
                """,
                (
                    run_id,
                    quiz_id,
                    TEAM_DEMO_ID,
                    ver,
                    provider,
                    model_id,
                    prompt_ver,
                    f"Lecture excerpt for {title} ({ver})",
                    gen_count,
                    ver_count,
                    latency_ms,
                    created_at,
                ),
            )
            aqg_run_count += 1

            for q in qs:
                nlp_id = det_uuid(f"nlp:{run_id}:{q['id']}")
                gen_stem = mutate_stem_to_distance(q["stem"], target_ed, rng)
                cur.execute(
                    """
                    INSERT INTO public.question_nlp_variables (
                      id, question_id, aqg_run_id, subject_phrase, verb_predicate,
                      object_complement, modifiers, discourse_relation, entity_type,
                      salience_score, generated_stem, created_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);
                    """,
                    (
                        nlp_id,
                        q["id"],
                        run_id,
                        q["svo_s"],
                        q["svo_v"],
                        q["svo_o"],
                        Json([f"tier-{q['tier']}", title.split(" - ")[0]]),
                        q["disc"],
                        q["ent"],
                        round(rng.uniform(0.72, 0.96), 4),
                        gen_stem,
                        created_at,
                    ),
                )
                nlp_count += 1

    print(f"[P1] Inserted {aqg_run_count} aqg_runs and {nlp_count} question_nlp_variables.")

    # 5. Seed ~1,512 question_attempts + 216 quiz_sessions across 6 weeks (2026-10-26 .. 2026-12-05)
    week_starts = [
        datetime(2026, 10, 26, 8, 0, tzinfo=timezone.utc),
        datetime(2026, 11, 2, 8, 0, tzinfo=timezone.utc),
        datetime(2026, 11, 9, 8, 0, tzinfo=timezone.utc),
        datetime(2026, 11, 16, 8, 0, tzinfo=timezone.utc),
        datetime(2026, 11, 23, 8, 0, tzinfo=timezone.utc),
        datetime(2026, 11, 30, 8, 0, tzinfo=timezone.utc),
    ]
    # Weekly target accuracy & response time
    week_acc_base = [0.58, 0.63, 0.68, 0.73, 0.77, 0.81]
    week_ms_base = [7400, 6600, 5800, 5100, 4400, 3800]
    # Tier offset so T1 ~82%, T2 ~71%, T3 ~59% across the 6 weeks (mean week_acc = 0.70)
    tier_offset = {1: +0.12, 2: +0.01, 3: -0.11}

    session_rows = []
    attempt_rows = []

    for w_idx, w_start in enumerate(week_starts):
        for s_idx, (uid, _email, _name) in enumerate(cohort_users):
            # Each student takes 2 quizzes per week (7 questions each = 14 attempts/student/week -> 1,512 total)
            for q_turn in range(2):
                subj_id, _title, q_ids = subjects_info[(w_idx + s_idx + q_turn) % len(subjects_info)]
                quiz_id = q_ids[(w_idx + q_turn) % 2]
                quiz_qs = [q for q in subj_questions_map[subj_id] if q["quiz_id"] == quiz_id]

                day_offset = (s_idx + q_turn * 3) % 6  # Mon..Sat (stays <= 2026-12-05 in week 6)
                hour_offset = rng.randint(0, 12)
                sess_start = w_start + timedelta(days=day_offset, hours=hour_offset, minutes=rng.randint(0, 50))
                mode = "tiered" if (w_idx + q_turn) % 2 == 0 else "normal"
                exam_level = ((w_idx % 4) + 1) if mode == "normal" else None

                sess_id = det_uuid(f"session:{w_idx}:{uid}:{q_turn}")
                correct_in_sess = 0
                total_ms_sess = 0

                for q_pos, q in enumerate(quiz_qs):
                    p_correct = min(0.95, max(0.25, week_acc_base[w_idx] + tier_offset[q["tier"]]))
                    is_correct = rng.random() < p_correct
                    is_skipped = (not is_correct) and (rng.random() < 0.04)
                    time_ms = max(1200, int(rng.gauss(week_ms_base[w_idx] + (q["tier"] - 2) * 550, 750)))
                    attempted_at = sess_start + timedelta(seconds=(q_pos + 1) * 18)

                    if is_correct:
                        correct_in_sess += 1
                    total_ms_sess += time_ms

                    att_id = det_uuid(f"attempt:{sess_id}:{q['id']}")
                    attempt_rows.append(
                        (
                            att_id,
                            sess_id,
                            uid,
                            q["id"],
                            q["variant_id"],
                            mode,
                            exam_level,
                            q["tier"],
                            Json({"selected_index": 0 if is_correct else 1}),
                            is_correct,
                            is_skipped,
                            time_ms,
                            None,
                            attempted_at,
                        )
                    )

                accuracy = round(correct_in_sess / len(quiz_qs), 4)
                session_rows.append(
                    (
                        sess_id,
                        uid,
                        quiz_id,
                        mode,
                        exam_level,
                        correct_in_sess,
                        accuracy,
                        max(10, total_ms_sess // 1000),
                        sess_start + timedelta(seconds=len(quiz_qs) * 20),
                        sess_start,
                    )
                )

    execute_values(
        cur,
        """
        INSERT INTO public.quiz_sessions (
          id, user_id, quiz_id, mode, exam_level, score, accuracy,
          elapsed_seconds, completed_at, created_at
        ) VALUES %s;
        """,
        session_rows,
    )
    execute_values(
        cur,
        """
        INSERT INTO public.question_attempts (
          id, session_id, user_id, question_id, variant_id, mode,
          exam_level, tier, submitted_payload, is_correct, is_skipped,
          time_ms, dw_synced_at, attempted_at
        ) VALUES %s;
        """,
        attempt_rows,
    )
    print(f"[P1] Inserted {len(session_rows)} quiz_sessions and {len(attempt_rows)} question_attempts.")

    # 6. Seed 600 feature_event_outbox rows across the 6 weeks
    event_rows = []
    for i in range(600):
        w_idx = i % 6
        uid = cohort_users[i % len(cohort_users)][0]
        subj_id, _title, q_ids = subjects_info[i % len(subjects_info)]
        ev_name, route_tpl = FEATURE_EVENTS[i % len(FEATURE_EVENTS)]
        route = route_tpl.format(sid=subj_id, qid=q_ids[0])
        created_at = week_starts[w_idx] + timedelta(
            days=rng.randint(0, 5),
            hours=rng.randint(0, 14),
            minutes=rng.randint(0, 59),
        )
        ev_id = det_uuid(f"event:{i}")
        event_rows.append(
            (
                ev_id,
                uid,
                subj_id,
                ev_name,
                route,
                Json({"cohort": "plv_bsit", "week": w_idx + 1}),
                None,
                created_at,
            )
        )

    execute_values(
        cur,
        """
        INSERT INTO public.feature_event_outbox (
          id, user_id, subject_id, event_name, route, payload, dw_synced_at, created_at
        ) VALUES %s;
        """,
        event_rows,
    )
    print(f"[P1] Inserted {len(event_rows)} feature_event_outbox rows.")

    return {
        "cohort_students": len(cohort_users),
        "subjects": len(subjects_info),
        "quizzes": 12,
        "questions": len(all_questions),
        "aqg_runs": aqg_run_count,
        "quiz_sessions": len(session_rows),
        "question_attempts": len(attempt_rows),
        "feature_events": len(event_rows),
    }


def drain_etl(op_url: str, anon_key: str, dw_secret: str) -> list[dict]:
    endpoint = f"{op_url.rstrip('/')}/functions/v1/embed-and-sync-dw"
    headers = {
        "Content-Type": "application/json",
        "x-dw-sync-secret": dw_secret,
    }
    if anon_key:
        headers["apikey"] = anon_key
        headers["Authorization"] = f"Bearer {anon_key}"

    batches = []
    for step in range(1, 50):
        req = urllib.request.Request(
            endpoint,
            data=json.dumps({"action": "sync_dw"}).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            err_body = err.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"embed-and-sync-dw HTTP {err.code}: {err_body}") from err

        if not body.get("ok"):
            raise RuntimeError(f"embed-and-sync-dw returned error: {body}")
        synced = body.get("synced", {})
        batches.append({"batch": step, **synced})
        print(
            f"[ETL] Batch {step}: attempts={synced.get('attempts', 0)}, "
            f"events={synced.get('events', 0)}, subjects={synced.get('subjects', 0)}, "
            f"aqgRuns={synced.get('aqgRuns', 0)}"
        )
        if (
            synced.get("attempts", 0) == 0
            and synced.get("events", 0) == 0
            and synced.get("subjects", 0) == 0
            and synced.get("aqgRuns", 0) == 0
        ):
            break
        time.sleep(0.2)
    else:
        raise RuntimeError("ETL drain exceeded 49 batches without reaching 0 new rows.")
    return batches


def fetch_dicts(cur, sql: str) -> list[dict]:
    cur.execute(sql)
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]


def json_default(obj):
    if isinstance(obj, (datetime,)):
        return obj.isoformat()
    if isinstance(obj, Decimal):
        return float(obj)
    if isinstance(obj, uuid.UUID):
        return str(obj)
    return str(obj)


def main() -> int:
    env = load_env(ENV_PATH)
    op_pass = env.get("OP_DB_PASSWORD", "")
    dw_pass = env.get("DW_DB_PASSWORD", "")
    op_url = env.get("NEXT_PUBLIC_SUPABASE_URL") or f"https://{DEFAULT_OP_REF}.supabase.co"
    dw_url = env.get("NEXT_PUBLIC_ADMIN_SUPABASE_URL") or f"https://{DEFAULT_DW_REF}.supabase.co"
    anon_key = env.get("NEXT_PUBLIC_SUPABASE_ANON_KEY", "")
    dw_secret = env.get("DW_SYNC_SHARED_SECRET", "")

    for name, val in [("OP_DB_PASSWORD", op_pass), ("DW_DB_PASSWORD", dw_pass), ("DW_SYNC_SHARED_SECRET", dw_secret)]:
        if not val:
            print(f"ERROR: {name} is missing in .env.local", file=sys.stderr)
            return 1

    op_ref = ref_from_url(op_url, DEFAULT_OP_REF)
    dw_ref = ref_from_url(dw_url, DEFAULT_DW_REF)

    # Phase 1: Cleanup & Seed Project 1 + Cleanup Project 2
    p2_conn = connect_supabase_pg(dw_ref, dw_pass, "Project2-DW")
    try:
        p2_conn.autocommit = False
        with p2_conn.cursor() as cur:
            cleanup_project2(cur)
        p2_conn.commit()
    finally:
        p2_conn.close()

    p1_conn = connect_supabase_pg(op_ref, op_pass, "Project1-OP")
    try:
        p1_conn.autocommit = False
        with p1_conn.cursor() as cur:
            cleanup_project1(cur)
            seed_summary = seed_project1(cur)
        p1_conn.commit()
    finally:
        p1_conn.close()

    # Phase 2: Real ETL Drain
    print("[ETL] Draining Project 1 -> Project 2 via embed-and-sync-dw...")
    batches = drain_etl(op_url, anon_key, dw_secret)

    # Phase 3: Refresh learning velocity & Verify Project 2 live views
    p2_conn = connect_supabase_pg(dw_ref, dw_pass, "Project2-DW-Verify")
    try:
        p2_conn.autocommit = True
        with p2_conn.cursor() as cur:
            cur.execute("SELECT dw.refresh_learning_velocity();")
            print("[P2] Refreshed dw.fact_learning_velocity.")

            dim_date_summary = fetch_dicts(
                cur,
                "SELECT count(*)::int AS row_count, min(full_date) AS min_date, max(full_date) AS max_date FROM dw.dim_date;",
            )[0]
            dim_subjects = fetch_dicts(cur, "SELECT subject_id, title, category FROM dw.dim_subjects ORDER BY title;")
            v_top_features = fetch_dicts(cur, "SELECT * FROM dw.v_top_features;")
            v_learner_velocity = fetch_dicts(cur, "SELECT * FROM dw.v_learner_velocity ORDER BY week_start ASC;")
            v_aqg_version_progress = fetch_dicts(cur, "SELECT * FROM dw.v_aqg_version_progress ORDER BY generation_version ASC;")
            v_subject_mastery = fetch_dicts(cur, "SELECT * FROM dw.v_subject_mastery;")
            v_tier_difficulty = fetch_dicts(cur, "SELECT * FROM dw.v_tier_difficulty ORDER BY tier ASC;")
            dw_sync_watermarks = fetch_dicts(cur, "SELECT * FROM admin_ops.dw_sync_watermarks ORDER BY stream_name ASC;")
    finally:
        p2_conn.close()

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "seed_summary": seed_summary,
        "etl_batches": batches,
        "dim_date": dim_date_summary,
        "dim_subjects": dim_subjects,
        "v_top_features": v_top_features,
        "v_learner_velocity": v_learner_velocity,
        "v_aqg_version_progress": v_aqg_version_progress,
        "v_subject_mastery": v_subject_mastery,
        "v_tier_difficulty": v_tier_difficulty,
        "dw_sync_watermarks": dw_sync_watermarks,
    }

    EVIDENCE_OUT.parent.mkdir(parents=True, exist_ok=True)
    EVIDENCE_OUT.write_text(json.dumps(report, indent=2, default=json_default), encoding="utf-8")
    print(f"[DONE] Wrote live DW reconciliation report to {EVIDENCE_OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
