# Cross-Source AQG + Live `qwen3:4b` Scorecard

| Source | Pages | Stage-1 Cands | Stage-2 Kept | Verified | Q!=Src Separated | Stem Leaks | Boilerplate Leaks |
|---|---:|---:|---:|---:|---:|---:|---:|
| SDLC_Methodologies.pdf | 23 | 18 | 5/6 | 4/5 | 1/5 | 0 | 0 |
| PPTx (1).pptx | 14 | 18 | 4/6 | 3/4 | 2/4 | 0 | 0 |
| synthetic-ai-security.txt | 1 | 13 | 6/6 | 4/6 | 2/6 | 0 | 0 |

## Sample Generated MCQs
### SDLC_Methodologies.pdf
- **p.2** (inside, separated=false): the software ___ process. → **development**
- **p.3** (inside, separated=false): Who is responsible for writing and testing the actual code? → **Developers write and test the actual code needed to build the system described in the design**
- **p.5** (inside, separated=false): What is the Waterfall Model? → **A traditional, linear process where each phase must finish before the next begins**
- **p.7** (inside, separated=false): Spiral ___ — A more better than waterfall does. → **Model**
### PPTx (1).pptx
- **p.2** (inside, separated=true): Making ___ by hand from long documents takes hours. → **quizzes**
- **p.2** (inside, separated=true): Teachers spend valuable time reading through pages, identifying key concepts, writing questions, creating answer ___, and marking correct responses all manually. → **choices**
- **p.3** (inside, separated=false): How Our App Works: ___ → **The Big Picture**
- **p.5** (inside, separated=false): ___ access and data mapping for seamless data flow 06 → **Database**
### synthetic-ai-security.txt
- **p.1** (inside, separated=false): What does RBAC stand for? → **Role-Based Access Control**
- **p.1** (inside, separated=false): What does TLS stand for? → **Transport Layer Security**
- **p.1** (inside, separated=true): Hashing converts plaintext passwords into what? → **fixed-length irreversible digests before storage**
- **p.1** (inside, separated=true): What security model ensures central security labels govern access across all subjects and objects? → **Mandatory Access Control**