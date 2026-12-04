# 4-Domain Representative Comparison: 3-Agent Gold Oracle vs. `Qwen + AQG`

## RIZ-1-Week-3.pptx
- **3-Agent Gold:** 51 total (32 kept: 15 T1_CORE, 19 REJECT)
- **Stage-1 `nl-aqg.js` Unthrottled:** 17 emitted · Kept Recall: **62.5%** · T1 Recall: **66.7%**
- **Stage-2 `Qwen + AQG`:** 6 kept · Matched Gold Kept: **6/6** · Matched Reject: **0**

| # | Page | Gold Tier | `Qwen + AQG` Question | `Qwen + AQG` Answer | 3-Agent Gold Question | 3-Agent Gold Answer |
|---|---:|---|---|---|---|---|
| 1 | p.2 | T1_CORE | Spanish rule for the first 100 years was exercised in most areas through a type of tax farming imported from the Americas and known as the ___. | Encomienda | What type of tax farming imported from the Americas was Spanish rule for the first 100 years exercised through in most areas? | Encomienda |
| 2 | p.2 | T2_DETAIL | ___ government in Manila retained a medieval cast until the 19th century, and the governor-general was so powerful that he was often likened to an independent monarch. | Central | What was the governor-general often likened to because he was so powerful? | an independent monarch |
| 3 | p.2 | T2_DETAIL | Audiencia or high court was dominated by a governor-general ___ dominated the island not only as the political capital. | Manila | What was the Audiencia or high court dominated by? | a governor-general |
| 4 | p.3 | T2_DETAIL | ___ and political institutions were also altered under Spanish impact but less thoroughly than in the religious realm. | Economic | How were economic and political institutions altered under Spanish impact compared to the religious realm? | less thoroughly than in the religious realm |
| 5 | p.3 | T1_CORE | The priest tried to move all the people into pueblos, or villages, ___ the great stone churches. | surrounding | Into what did the priest try to move all the people surrounding the great stone churches? | pueblos, or villages |
| 6 | p.3 | T1_CORE | The datu’s hereditary position became subject to Spanish appointment ___ or the ruling and educated upper class during the Spanish colonial period played an important role in the friar-dominated local government | Principalia | What was the Principalia during the Spanish colonial period that played an important role in the friar-dominated local government? | the ruling and educated upper class |

## Entity-Framework-Core-Database-First-Approach.pptx
- **3-Agent Gold:** 28 total (13 kept: 9 T1_CORE, 15 REJECT)
- **Stage-1 `nl-aqg.js` Unthrottled:** 4 emitted · Kept Recall: **38.5%** · T1 Recall: **33.3%**
- **Stage-2 `Qwen + AQG`:** 4 kept · Matched Gold Kept: **4/4** · Matched Reject: **0**

| # | Page | Gold Tier | `Qwen + AQG` Question | `Qwen + AQG` Answer | 3-Agent Gold Question | 3-Agent Gold Answer |
|---|---:|---|---|---|---|---|
| 1 | p.3 | T1_CORE | What does ORM stand for? | Object Relational Mapper | What does EF Core equal? | ORM (Object Relational Mapper) |
| 2 | p.4 | T1_CORE | What is EF Core? | framework that lets C# apps talk to relational databases without manually writing SQL | What does EF Core let C# apps talk to without manually writing SQL? | relational databases |
| 3 | p.7 | T1_CORE | In which approach do we scaffold models from an existing database? | Database-First | In Database-First, what do we scaffold from an existing database? | models |
| 4 | p.9 | T2_DETAIL | Which mechanism generates models and Db Context? | EF Core | What does the Scaffold-Db Context command generate? | models and Db Context |

## AI-Engineering-Fundamentals-AI-Assisted-Final-Exam.pptx
- **3-Agent Gold:** 81 total (56 kept: 23 T1_CORE, 25 REJECT)
- **Stage-1 `nl-aqg.js` Unthrottled:** 55 emitted · Kept Recall: **78.6%** · T1 Recall: **69.6%**
- **Stage-2 `Qwen + AQG`:** 4 kept · Matched Gold Kept: **4/4** · Matched Reject: **0**

| # | Page | Gold Tier | `Qwen + AQG` Question | `Qwen + AQG` Answer | 3-Agent Gold Question | 3-Agent Gold Answer |
|---|---:|---|---|---|---|---|
| 1 | p.1 | T2_DETAIL | A practical, no-cost lesson for students who have built ASP.NET ___ | APIs | Who is this practical, no-cost lesson for? | Students who have built ASP.NET APIs |
| 2 | p.2 | T2_DETAIL | ___ improve an answer? | How can retrieved documents | What are the three questions for today in Orientation? | What happens when Chat GPT answers? How do we give Chat GPT a useful task? How can retrieved documents improve an answer? |
| 3 | p.3 | T1_CORE | I use the messages and ___ available to generate a response. | context | What does Chat GPT use to generate a response? | The messages and context available |
| 4 | p.4 | T1_CORE | The material the ___ can consider for this answer. | model | What is the context window? | The material the model can consider for this answer. |

## AppDevHanzRoca.pdf
- **3-Agent Gold:** 319 total (243 kept: 61 T1_CORE, 76 REJECT)
- **Stage-1 `nl-aqg.js` Unthrottled:** 89 emitted · Kept Recall: **28.8%** · T1 Recall: **47.5%**
- **Stage-2 `Qwen + AQG`:** 3 kept · Matched Gold Kept: **0/3** · Matched Reject: **3**

| # | Page | Gold Tier | `Qwen + AQG` Question | `Qwen + AQG` Answer | 3-Agent Gold Question | 3-Agent Gold Answer |
|---|---:|---|---|---|---|---|
| 1 | p.1 | REJECT | Application Development and Emerging Technologies - What is the course structure? | 18-Week Course Syllabus | What is the page footer text on Page 1? | Application Development and Emerging Technologies - 18-Week Course Syllabus |
| 2 | p.2 | REJECT | Which of the following is associated with Course Learning Outcomes? | Explain REST, HTTP, JSON, and client-server architecture | What is the second section heading on Page 2? | Course Learning Outcomes |
| 3 | p.4 | REJECT | Week 1 - What is the focus of .NET Core? | Introduction to Web APIs and ASP | What is the weekly heading for Week 1? | Week 1 - Introduction to Web APIs and ASP.NET Core |
