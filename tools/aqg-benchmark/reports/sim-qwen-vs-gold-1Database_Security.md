# Head-to-Head Simulation: Upgraded `nl-aqg.js` + Live `qwen3:4b` vs. Agent 1+2 Gold Oracle

- **Stage-1 NL-AQG Candidates Sent:** 24
- **Stage-2 Kept by `qwen3:4b`:** 16
- **Matched Kept Gold Facts (`T1_CORE / T2_DETAIL`):** 12 / 16 (75.0%)
- **Header / Boilerplate Leaks (`REJECT`):** 4
- **Stem Leaks / Answer Contradictions:** 0
- **Valid 4-Choice MCQs:** 16 / 16

## Side-by-Side Sample Comparison (First 12 Generated)
| # | Page | Gold Tier | Qwen+AQG Question | Qwen+AQG Answer | Agent 1+2 Gold Question |
|---|---:|---|---|---|---|
| 1 | p.5 | T1_CORE | ___ is handled by creating user accounts and passwords. | Access control | How is Access control handled? |
| 2 | p.5 | T1_CORE | ___ must ensure information about individuals cannot be. | Inference control | What must Inference control ensure? |
| 3 | p.7 | T1_CORE | ___ involves sequence of database operations by a certain. | Login session | What is a Login session? |
| 4 | p.7 | T1_CORE | ___ involves reviewing log to examine all accesses and. | Database audit | What is a Database audit? |
| 5 | p.9 | T2_DETAIL | ___ involves not available when being updated. | Data availability | When is Data availability not available? |
| 6 | p.9 | T2_DETAIL | ___ involves external characteristics of the user. | Authenticity assurance | What does Authenticity assurance check? |
| 7 | p.11 | T1_CORE | What concept involves the ability of individuals to control the terms under? | Concept of privacy goes beyond security | What is Security for privacy? |
| 8 | p.15 | T2_DETAIL | What process involves granting a privilege temporarily? | Revoking of Privileges | What is Revoking of Privileges useful for? |
| 9 | p.17 | T1_CORE | What model involves subject and object classifications? | Bell-La Padula model | What does the Bell-LaPadula model use? |
| 10 | p.20 | T2_DETAIL | What type of policy involves not imposing control on how information is handled? | DAC policies have a high degree of flexibility | What do DAC policies not impose control on? |
| 11 | p.20 | T1_CORE | What mechanism prevents illegal information flow? | protection | What do Mandatory policies prevent? |
| 12 | p.21 | REJECT | Which of the following is associated with Role-Based Access Control? | Permissions associated with organizational roles | What is the heading of Slide 30- 22? |