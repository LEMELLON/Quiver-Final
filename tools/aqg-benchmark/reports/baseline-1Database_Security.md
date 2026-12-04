# Baseline AQG Scorecard — 1Database Security.pdf

- **Gold Dataset:** 247 items (T1_CORE: 88, T2_DETAIL: 60, T3_MINOR: 6, REJECT: 93)
- **Immutability Check:** PASSED (0 Agent-1 fields modified by Agent 2)

## 1. Metric Scorecard (Unthrottled vs. Cap@20)

| Metric | Unthrottled (Infinity) | Production Cap (20) |
|---|---|---|
| Total Candidates Emitted | 96 | 20 |
| Precision | 77.1% (74/96) | 85.0% (17/20) |
| Noise FP Rate | 10.4% | 10.0% |
| Recall — T1_CORE | 53.4% (47/88) | 11.4% (10/88) |
| Recall — T2_DETAIL | 45.0% (27/60) | 11.7% (7/60) |
| Recall — T3_MINOR | 0.0% (0/6) | 0.0% (0/6) |
| CapStarvation_T1 | — | 42.0% |
| Span Accuracy (EXACT / OVERLAP / INVERTED / WRONG) | 2 / 11 / 0 / 61 | 0 / 1 / 0 / 16 |
| Nested Inheritance Accuracy (over all required) | 39.6% (53/134) | 9.0% (12/134) |

## 2. Extraction Integrity
- **Glued Words (EXT_GLUED_WORD):** 2
- **Broken Kerning (EXT_BROKEN_KERNING):** 0
- **Bullet Structure Flattened (EXT_FLATTENED_STRUCTURE):** 13/132 (9.8%)
