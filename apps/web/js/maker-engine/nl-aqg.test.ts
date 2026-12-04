import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain JS module
import { buildDocumentTopicOutline, extractNlCandidates, extractPersonMentions, hasStemLeak, isStrictCardTitle, isStrictCardDefinition, resolveLeadingPronoun, VERB_ENDING_PARENT_RE } from './nl-aqg.js';
import { extractWhFacetCandidates, isTruncatedTail, toBaseVerb } from './wh-facet-aqg.js';
// @ts-expect-error plain JS module
import { parseQwenFilterResponse, parseQwenMinimalResponse, META_REFERENCE_STEM_RE } from './scan-pipeline.js';
// @ts-expect-error plain JS module
import { fixExtractedText } from '../text-fixer.js';

interface NlCandidate {
  indicator: string;
  source_page: number;
  source_page_end?: number | null;
  target_term: string;
  source_snippet: string;
  question_snippet: string;
  answer_snippet: string;
  correct_answer: string;
  draft_stem: string;
  tier: number;
  peer_terms: string[];
  answer_scope: string;
  answer_page: number | null;
  definition_type: string;
  variant_type: string;
}

vi.mock('../qwen-local.js', () => ({
  computePageBudgetChars: () => 4000,
  getSelectedQwenPresetKey: () => 'medium',
  planPageChunks: (pages: unknown[]) => [pages],
  QWEN_PRESETS: { medium: { id: 'Qwen2.5-1.5B' } },
  qwenGenerate: vi.fn(),
}));

describe('nl-aqg — 25-case Nested Subject-Hierarchy & Overgenerate-and-Rank Matrix', () => {
  const page2Outline = {
    pageNumber: 2,
    text: [
      '30.1 Introduction to Database Security Issues',
      '  Threats to databases',
      '    Loss of integrity',
      '      Improper modification of information',
      '    Loss of availability',
      '      Legitimate user cannot access data objects',
      '    Loss of confidentiality',
      '      Unauthorized disclosure of confidential information',
    ].join('\n'),
  };

  it('T01: extracts enumeration candidate for 3-level parent "Threats to databases"', () => {
    const cands = extractNlCandidates([page2Outline], { maxCandidates: 20 }) as NlCandidate[];
    const threats = cands.find((c) => /Threats to databases/i.test(c.target_term));
    expect(threats).toBeDefined();
    expect(threats?.variant_type).toBe('mcq');
    expect(threats?.peer_terms.length).toBeGreaterThanOrEqual(2);
  });

  it('T02: extracts "Loss of integrity" from grandchild "Improper modification of information"', () => {
    const cands = extractNlCandidates([page2Outline], { maxCandidates: 20 }) as NlCandidate[];
    const integrity = cands.find((c) => c.correct_answer === 'Loss of integrity');
    expect(integrity).toBeDefined();
    expect(integrity?.draft_stem).toContain('___');
    expect(integrity?.draft_stem.toLowerCase()).toContain('improper modification of information');
    expect(integrity?.peer_terms).toContain('Loss of availability');
  });

  it('T03: extracts "Loss of availability" from grandchild "Legitimate user cannot access data objects"', () => {
    const cands = extractNlCandidates([page2Outline], { maxCandidates: 20 }) as NlCandidate[];
    const avail = cands.find((c) => c.correct_answer === 'Loss of availability');
    expect(avail).toBeDefined();
    expect(avail?.draft_stem.toLowerCase()).toContain('legitimate user cannot access data objects');
  });

  it('T04: extracts "Loss of confidentiality" from grandchild "Unauthorized disclosure of confidential information"', () => {
    const cands = extractNlCandidates([page2Outline], { maxCandidates: 20 }) as NlCandidate[];
    const conf = cands.find((c) => c.correct_answer === 'Loss of confidentiality');
    expect(conf).toBeDefined();
    expect(conf?.draft_stem.toLowerCase()).toContain('unauthorized disclosure of confidential information');
  });

  it('T05: binds subjectless child "Used to grant privileges to users" to parent "Discretionary security mechanisms"', () => {
    const p4 = {
      pageNumber: 4,
      text: [
        'Introduction to Database Security Issues (cont’d.)',
        '  Discretionary security mechanisms',
        '    Used to grant privileges to users',
        '  Mandatory security mechanisms',
        '    Used to enforce multilevel security by classifying data and users',
      ].join('\n'),
    };
    const cands = extractNlCandidates([p4], { maxCandidates: 20 }) as NlCandidate[];
    const dac = cands.find((c) => c.correct_answer === 'Discretionary security mechanisms');
    expect(dac).toBeDefined();
    expect(dac?.draft_stem).toBe('___ are used to grant privileges to users.');
  });

  it('T06: binds subjectless child on "Mandatory security mechanisms" without dropping second sibling', () => {
    const p4 = {
      pageNumber: 4,
      text: [
        '  Discretionary security mechanisms',
        '    Used to grant privileges to users',
        '  Mandatory security mechanisms',
        '    Used to enforce multilevel security by classifying data and users',
      ].join('\n'),
    };
    const cands = extractNlCandidates([p4], { maxCandidates: 20 }) as NlCandidate[];
    const mac = cands.find((c) => c.correct_answer === 'Mandatory security mechanisms');
    expect(mac).toBeDefined();
    expect(mac?.draft_stem).toContain('used to enforce multilevel security');
  });

  it('T07: never emits a question for a "(cont’d.)" header', () => {
    const pages = [
      { pageNumber: 25, text: 'SQL Injection Methods\n  SQL manipulation\n    Changes an SQL command' },
      { pageNumber: 26, text: 'SQL Injection Methods (cont’d.)\n  Function call injection\n    Database or OS function call inserted' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /cont['’]?d/i.test(c.draft_stem) || /cont['’]?d/i.test(c.correct_answer))).toBe(false);
  });

  it('T08: carries slide heading context across "(cont’d.)" slides', () => {
    const pages = [
      { pageNumber: 25, text: 'SQL Injection Methods\nSQL injection is a major threat to database systems.' },
      { pageNumber: 26, text: 'SQL Injection Methods (cont’d.)\nIt allows attackers to execute unauthorized commands.' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    const p26 = cands.find((c) => c.source_page === 26);
    expect(p26).toBeDefined();
    expect(p26?.target_term).not.toBe('It');
  });

  it('T09: stitches discontinued cross-page sentences into one logical candidate', () => {
    const pages = [
      { pageNumber: 1, text: 'Access control prevents unauthorized users from' },
      { pageNumber: 2, text: 'reading or modifying sensitive database records.' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    const stitched = cands.find((c) => c.source_page === 1 && c.source_page_end === 2);
    expect(stitched).toBeDefined();
    expect(stitched?.source_snippet).toContain('reading or modifying sensitive database records');
  });

  it('T10: extracts prose definition with acronym as Tier 1 "new"', () => {
    const prose = {
      pageNumber: 5,
      text: 'Discretionary Access Control (DAC) is a security model that restricts access based on user identity. It allows object owners to grant privileges. An Access Control Matrix stores user privileges over objects. This structure can become sparse in large systems. However, DAC remains vulnerable to Trojan horse attacks.',
    };
    const cands = extractNlCandidates([prose], { maxCandidates: 20 }) as NlCandidate[];
    const dac = cands.find((c) => /DAC|Discretionary Access Control/i.test(c.target_term));
    expect(dac).toBeDefined();
    expect(dac?.definition_type).toBe('new');
  });

  it('T11: resolves pronoun "It" in prose paragraph to active subject with answer_scope "outside"', () => {
    const prose = {
      pageNumber: 5,
      text: 'Discretionary Access Control is a security model. It allows object owners to grant privileges to other users.',
    };
    const cands = extractNlCandidates([prose], { maxCandidates: 20 }) as NlCandidate[];
    const ext = cands.find((c) => c.definition_type === 'extension' && c.answer_scope === 'outside');
    expect(ext).toBeDefined();
    expect(ext?.target_term).toBe('Discretionary Access Control');
    expect(ext?.draft_stem).not.toMatch(/^It\b/i);
  });

  it('T12: tracks nested local subject "Access Control Matrix" inside DAC paragraph without losing it', () => {
    const prose = {
      pageNumber: 5,
      text: 'Discretionary Access Control is a security model. Access Control Matrix stores specific privileges each user holds over each object.',
    };
    const cands = extractNlCandidates([prose], { maxCandidates: 20 }) as NlCandidate[];
    const matrix = cands.find((c) => /Access Control Matrix/i.test(c.target_term));
    expect(matrix).toBeDefined();
  });

  it('T13: peels leading discourse frame "However, " before matching rule', () => {
    const prose = {
      pageNumber: 5,
      text: 'However, Flow control prevents information from flowing to unauthorized users.',
    };
    const cands = extractNlCandidates([prose], { maxCandidates: 20 }) as NlCandidate[];
    const fc = cands.find((c) => /Flow control/i.test(c.target_term));
    expect(fc).toBeDefined();
    expect(fc?.target_term).not.toMatch(/^However/i);
  });

  it('T14: extracts acronym expansion "RBAC (Role-Based Access Control)"', () => {
    const cands = extractNlCandidates([{ pageNumber: 1, text: 'RBAC (Role-Based Access Control) assigns permissions to roles.' }]) as NlCandidate[];
    const rbac = cands.find((c) => c.target_term === 'RBAC');
    expect(rbac?.correct_answer).toBe('Role-Based Access Control');
  });

  it('T15: extracts passive voice mechanism', () => {
    const cands = extractNlCandidates([{ pageNumber: 1, text: 'Sensitive data is encrypted by symmetric key algorithms.' }]) as NlCandidate[];
    const p = cands.find((c) => c.indicator === 'passive');
    expect(p).toBeDefined();
    expect(p?.correct_answer).toContain('symmetric key algorithms');
  });

  it('T16: preserves abbreviations like "e.g." and "Fig. 1." without false sentence splits', () => {
    const cands = extractNlCandidates([{ pageNumber: 1, text: 'Database security includes controls, e.g. encryption and audits, to protect data.' }]) as NlCandidate[];
    expect(cands.every((c) => c.source_snippet.length > 20)).toBe(true);
  });

  it('T17: rejects cover slide boilerplate ("CHAPTER 30", "Copyright")', () => {
    const cover = { pageNumber: 1, text: 'CHAPTER 30\nDatabase Security\nCopyright © 2016 Ramez Elmasri' };
    const cands = extractNlCandidates([cover], { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.length).toBe(0);
  });

  it('T18: rejects "Prepared by:" and "Presented by:" metadata lines', () => {
    const meta = { pageNumber: 1, text: 'Presented by: Prof. Navathe\nPrepared by: Gonzales\nDate: 2nd May, 2035' };
    const cands = extractNlCandidates([meta], { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.length).toBe(0);
  });

  it('T19: rejects figure captions ("Figure 30.2 ...")', () => {
    const fig = { pageNumber: 19, text: 'Figure 30.2 A multilevel relation to illustrate multilevel security' };
    const cands = extractNlCandidates([fig], { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.length).toBe(0);
  });

  it('T20: rejects candidates whose answer contains glued CamelCase/long-merged tokens', () => {
    const glued = { pageNumber: 7, text: 'Database audit: examineallaccessesandoperationsappliedduringacertaintimeperiod.' };
    const cands = extractNlCandidates([glued], { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /examineall/i.test(c.correct_answer))).toBe(false);
  });

  it('T21: never emits a candidate whose draft_stem leaks correct_answer verbatim', () => {
    const cands = extractNlCandidates([page2Outline], { maxCandidates: 20 }) as NlCandidate[];
    for (const c of cands) {
      const stemNoBlank = c.draft_stem.replace(/___/g, '').toLowerCase();
      expect(stemNoBlank.includes(c.correct_answer.toLowerCase())).toBe(false);
    }
  });

  it('T22: global Overgenerate-and-Rank prevents Page 1 low-value cloze from starving Page 3 definitions', () => {
    const pages = [
      {
        pageNumber: 1,
        text: [
          'This overview introduces basic concepts in modern enterprise environments.',
          'Many organizations deploy systems across distributed cloud regions today.',
          'Security administrators review logs regularly during routine maintenance.',
          'Various teams collaborate on operational documentation every quarter.',
        ].join(' '),
      },
      {
        pageNumber: 3,
        text: 'Encryption: scrambles plaintext into unreadable ciphertext.\nRBAC (Role-Based Access Control) simplifies permission management.',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 3 }) as NlCandidate[];
    expect(cands.some((c) => c.source_page === 3)).toBe(true);
  });

  it('T23: buildDocumentTopicOutline builds a compact unique heading outline', () => {
    const outline = buildDocumentTopicOutline([
      { pageNumber: 1, text: 'CHAPTER 30\nDatabase Security' },
      { pageNumber: 3, text: 'Introduction to Database Security\n  Access control' },
      { pageNumber: 4, text: 'Introduction to Database Security (cont’d.)\n  Discretionary' },
      { pageNumber: 25, text: '30.4 SQL Injection\n  SQL manipulation' },
    ]);
    expect(outline).toContain('p.3: Introduction to Database Security');
    expect(outline).toContain('p.25: 30.4 SQL Injection');
    expect(outline).not.toContain('cont’d.');
  });

  it('T24: parseQwenFilterResponse rejects stem-leaking or distractor-echoing rewrites and falls back to draft_stem', () => {
    const batch = [
      {
        source_page: 25,
        target_term: 'SQL Injection',
        source_snippet: 'SQL Injection is the most common threat to databases.',
        question_snippet: 'SQL Injection is the most common threat to databases.',
        answer_snippet: 'SQL Injection',
        correct_answer: 'SQL Injection',
        draft_stem: '___ is the most common threat to databases.',
        tier: 1,
        peer_terms: ['Cross-Site Scripting', 'Buffer Overflow', 'Privilege Abuse'],
        answer_scope: 'inside',
        answer_page: null,
        definition_type: 'new',
      },
    ];
    const rawReply = JSON.stringify({
      items: [
        {
          id: 0,
          keep: true,
          question: 'Why is SQL Injection dangerous compared to Cross-Site Scripting?',
          distractors: ['Cross-Site Scripting', 'Buffer Overflow', 'Privilege Abuse'],
        },
      ],
    });
    const out = parseQwenFilterResponse(rawReply, batch, 1, new Map());
    expect(out).toHaveLength(1);
    expect(out[0].question_text).toBe('___ is the most common threat to databases.');
    expect(out[0].variant_type).toBe('mcq');
  });

  it('T25: parseQwenFilterResponse backfills missing distractors from peer_terms and preserves answer_scope="outside"', () => {
    const batch = [
      {
        source_page: 5,
        target_term: 'Discretionary Access Control',
        source_snippet: 'It allows object owners to grant privileges.',
        question_snippet: 'It allows object owners to grant privileges.',
        answer_snippet: 'Discretionary Access Control',
        correct_answer: 'Discretionary Access Control',
        draft_stem: 'Which mechanism allows object owners to grant privileges?',
        tier: 2,
        peer_terms: ['Mandatory Access Control', 'Role-Based Access Control', 'Flow Control'],
        answer_scope: 'outside',
        answer_page: 4,
        definition_type: 'extension',
      },
    ];
    const rawReply = JSON.stringify({
      items: [
        {
          id: 0,
          keep: true,
          question: 'Which access control model allows object owners to grant privileges?',
          distractors: ['Discretionary Access Control', 'Mandatory Access Control'],
        },
      ],
    });
    const out = parseQwenFilterResponse(rawReply, batch, 2, new Map());
    expect(out).toHaveLength(1);
    expect(out[0].choices).toHaveLength(4);
    expect(out[0].choices[out[0].correct_answer_index]).toBe('Discretionary Access Control');
    expect(out[0].answer_scope).toBe('outside');
    expect(out[0].answer_page).toBe(4);
    expect(out[0].definition_type).toBe('extension');
  });

  it('T26: joins soft-wrapped bullet continuation lines into complete stems while keeping verbatim raw snippets', () => {
    const wrappedPages = [
      {
        pageNumber: 5,
        text: [
          '  Inference control',
          '    Must ensure information about individuals cannot be',
          '    accessed',
        ].join('\n'),
      },
      {
        pageNumber: 7,
        text: [
          '  Database audit',
          '    Reviewing log to examine all accesses and',
          '    operations applied during a certain time period',
        ].join('\n'),
      },
    ];
    const cands = extractNlCandidates(wrappedPages, { maxCandidates: 20 }) as NlCandidate[];
    const inf = cands.find((c) => c.correct_answer === 'Inference control');
    expect(inf).toBeDefined();
    expect(inf?.draft_stem).toBe('___ must ensure information about individuals cannot be accessed.');
    expect(inf?.question_snippet).toContain('\n');

    const audit = cands.find((c) => c.correct_answer === 'Database audit');
    expect(audit).toBeDefined();
    expect(audit?.draft_stem).toContain('examine all accesses and operations applied during a certain time period');
  });

  it('T27: separates broad source_snippet (paragraph context) from narrow question_snippet (specific sentence)', () => {
    const prose = {
      pageNumber: 5,
      text: 'Discretionary Access Control is a security model that restricts access based on user identity. Access Control Matrix stores specific privileges each user holds over each object. Flow control prevents information from flowing to unauthorized subjects.',
    };
    const cands = extractNlCandidates([prose], { maxCandidates: 20 }) as NlCandidate[];
    const matrix = cands.find((c) => /Access Control Matrix/i.test(c.target_term));
    expect(matrix).toBeDefined();
    expect(matrix?.question_snippet).toBe('Access Control Matrix stores specific privileges each user holds over each object.');
    expect(matrix?.source_snippet.length).toBeGreaterThan(matrix!.question_snippet.length);
    expect(matrix?.source_snippet).toContain(matrix!.question_snippet);
  });

  it('T28: rejects ALL-CAPS cover titles and clipped dangling-article answers', () => {
    const pages = [
      { pageNumber: 1, text: 'SYSTEM DEVELOPMENT\n  LIFECYCLE AND\n  METHODOLOGIES' },
      { pageNumber: 3, text: 'Planning and Analysis: The team defines the\nAttacker injects a string input through the' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /LIFECYCLE AND/i.test(c.correct_answer))).toBe(false);
    expect(cands.some((c) => /\b(the|a|an|and)$/i.test(c.correct_answer))).toBe(false);
  });

  it('T29: merges soft-wrapped colon definitions into Primary Long-Stem -> Short-Term candidates', () => {
    const pages = [
      { pageNumber: 3, text: 'Planning and Analysis: The team defines the\nproject scope and system requirements.' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    const plan = cands.find((c) => /Planning and Analysis/i.test(c.target_term));
    expect(plan).toBeDefined();
    expect(plan?.correct_answer).toBe('Planning and Analysis');
    expect(plan?.draft_stem).toContain('The team defines the project scope and system requirements');
  });

  it('T30: blocks generic cloze words (Making, questions, protection) and substring-echo distractors', () => {
    const pages = [
      { pageNumber: 2, text: 'Making quizzes by hand from long documents takes hours.' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /^(?:Making|questions|protection)$/i.test(c.correct_answer))).toBe(false);

    const batch = [
      {
        source_page: 28,
        target_term: 'Risks Associated with SQL Injection',
        source_snippet: 'Risks Associated with SQL Injection\nDatabase fingerprinting',
        question_snippet: 'Database fingerprinting',
        answer_snippet: 'Database fingerprinting',
        correct_answer: 'Database fingerprinting',
        draft_stem: 'Which of the following is one of the risks associated with SQL injection?',
        tier: 1,
        peer_terms: ['Denial of service', 'Bypassing authentication', 'Privilege escalation'],
      },
    ];
    const rawReply = JSON.stringify({
      items: [
        {
          id: 0,
          keep: true,
          distractors: ['Session hijacking', 'Data leakage through database fingerprinting', 'Buffer overflow'],
        },
      ],
    });
    const out = parseQwenFilterResponse(rawReply, batch, 1, new Map());
    expect(out).toHaveLength(1);
    expect(out[0].choices.some((c: string) => c === 'Data leakage through database fingerprinting')).toBe(false);
    expect(out[0].choices).toHaveLength(4);
  });

  it('T31: Primary AQG emits Long-Stem -> Short-Term on prose definitions', () => {
    const pages = [
      { pageNumber: 4, text: 'EF Core is a framework that lets C# apps talk to relational databases without manually writing SQL.' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.length).toBeGreaterThanOrEqual(1);
    expect(cands[0].correct_answer).toBe('EF Core');
    expect(cands[0].draft_stem).toContain('framework that lets C# apps talk to relational databases');
  });

  it('T32: Acronym exception keeps "What does ORM stand for?" -> "Object Relational Mapper"', () => {
    const pages = [{ pageNumber: 3, text: 'EF Core = ORM (Object Relational Mapper)' }];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    const acr = cands.find((c) => c.indicator === 'acronym');
    expect(acr).toBeDefined();
    expect(acr?.draft_stem).toBe('What does ORM stand for?');
    expect(acr?.correct_answer).toBe('Object Relational Mapper');
  });

  it('T33: weighAppositivePair blanks specialized term "pueblos" while keeping ", or villages," in stem', () => {
    const pages = [
      { pageNumber: 3, text: 'The priest tried to move all the people into pueblos, or villages, surrounding the great stone churches.' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands[0]?.correct_answer).toBe('pueblos');
    expect(cands[0]?.draft_stem).toContain('or villages');
  });

  it('T34: preserves periodless PPTX line boundaries (no Franken-sentences) and extracts passive agent', () => {
    const pages = [
      {
        pageNumber: 2,
        text: 'Audiencia or high court was dominated by a governor-general\nManila dominated the island not only as the political capital',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /Manila dominated/i.test(c.question_snippet) && /Audiencia/i.test(c.question_snippet))).toBe(false);
    expect(cands.some((c) => /Audiencia|governor-general/i.test(c.correct_answer))).toBe(true);
  });

  it('T35: compound past-passive extracts "an independent monarch" rather than sentence-initial "Central"', () => {
    const pages = [
      {
        pageNumber: 2,
        text: 'Central government in Manila retained a medieval cast until the 19th century, and the governor-general was so powerful that he was often likened to an independent monarch.',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands[0]?.correct_answer).toBe('an independent monarch');
    expect(cands.some((c) => c.correct_answer === 'Central')).toBe(false);
  });

  it('T36: no longer pairs a card-style LABEL with its body (2b removed) — body falls to a plain cloze, never a LABEL answer', () => {
    const pages = [
      { pageNumber: 4, text: 'MODEL BASICS\nCONTEXT WINDOW\nThe material the model can consider for this answer.' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /Context window/i.test(c.correct_answer))).toBe(false);
  });
  it('T37: strictly rejects interrogative lines ending in "?" before Tier C/D', () => {
    const pages = [
      { pageNumber: 2, text: 'ORIENTATION\nHow can retrieved documents improve an answer?' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.length).toBe(0);
  });

  it('T38: strips repeated page footers (>=40%), excludes Week headings, and protects .NET', () => {
    const footer = 'Application Development and Emerging Technologies - 18-Week Course Syllabus';
    const pages = [
      { pageNumber: 1, text: `${footer}\nWeek 1 - Introduction to Web APIs and ASP.NET Core` },
      { pageNumber: 2, text: `${footer}\nCourse Learning Outcomes\n- Explain REST` },
      { pageNumber: 3, text: `${footer}\nASP.NET Core: A cross-platform framework for building modern cloud web APIs.` },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /18-Week Course Syllabus|Course Learning Outcomes|Week 1/i.test(`${c.draft_stem} ${c.correct_answer}`))).toBe(false);
    const asp = cands.find((c) => c.correct_answer === 'ASP.NET Core');
    expect(asp).toBeDefined();
  });

  it('T39: hasStemLeak catches acronym-expansion leaks (ddbms, EIS) while allowing "What does ORM stand for?"', () => {
    expect(hasStemLeak('What is a distributed database management system (DBMS)?', 'ddbms')).toBe(true);
    expect(
      hasStemLeak(
        'DSS (decision-support systems), also known as ___ (or MIS)—executive information systems.',
        'EIS',
      ),
    ).toBe(true);
    expect(hasStemLeak('What does ORM stand for?', 'Object Relational Mapper', { indicator: 'acronym' })).toBe(false);
  });

  it('T40: parseQwenFilterResponse rejects inverted/leaking Qwen rewrite for ddbms and falls back to draft_stem', () => {
    const batch = [
      {
        source_page: 4,
        target_term: 'DDBMS',
        source_snippet: 'DDBMS: Software system that manages a distributed database.',
        question_snippet: 'DDBMS: Software system that manages a distributed database.',
        answer_snippet: 'DDBMS',
        correct_answer: 'ddbms',
        draft_stem: '___: Software system that manages a distributed database.',
        tier: 1,
        peer_terms: ['RDBMS', 'NoSQL', 'OLAP'],
      },
    ];
    const rawReply = JSON.stringify({
      items: [
        {
          id: 0,
          keep: true,
          question: 'What is a distributed database management system (DBMS)?',
          distractors: ['RDBMS', 'NoSQL', 'OLAP'],
        },
      ],
    });
    const out = parseQwenFilterResponse(rawReply, batch, 1, new Map());
    expect(out).toHaveLength(1);
    expect(out[0].question_text).toBe('___: Software system that manages a distributed database.');
  });

  it('T41: extractNlCandidates attaches leak-free deterministic variations for Definition, Appositive, and Enumeration', () => {
    const pages = [
      {
        pageNumber: 3,
        text: 'EF Core is a framework that lets C# apps talk to relational databases without manually writing SQL.',
      },
      {
        pageNumber: 4,
        text: 'The priest tried to move all the people into pueblos, or villages, surrounding the great stone churches.',
      },
      {
        pageNumber: 5,
        text: 'Threats to databases\n- Loss of integrity\n- Loss of availability\n- Loss of confidentiality',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as Array<NlCandidate & { variation?: { stem: string; correct_answer: string } | null }>;
    const ef = cands.find((c) => c.correct_answer === 'EF Core');
    expect(ef?.variation?.stem).toBe('What is EF Core?');
    expect(ef?.variation?.correct_answer).toContain('framework that lets C# apps talk to relational databases');

    const pueblos = cands.find((c) => c.correct_answer === 'pueblos');
    expect(pueblos?.variation?.correct_answer).toBe('villages');
    expect(pueblos?.variation?.stem).toContain('pueblos');

    const threats = cands.find((c) => c.target_term === 'Threats to databases');
    expect(threats?.variation?.correct_answer).toBe('Threats to databases');
    expect(threats?.variation?.stem).toContain('Loss of integrity');
  });

  it('T42: extractNlCandidates blocks EIS cloze when executive information systems appears in the stem', () => {
    const pages = [
      {
        pageNumber: 2,
        text: 'DSS (decision-support systems), also known as EIS (or MIS)—executive information systems (or management information systems), support higher-level decisions.',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => c.correct_answer === 'EIS')).toBe(false);
  });

  it('T43: preserves FERDINAND MAGELLAN (mixed-case def) and November 17, 1869 Suez Canal definition', () => {
    const pages = [
      {
        pageNumber: 2,
        text: 'FERDINAND MAGELLAN – the Portuguese navigator and explorer who headed the first Spanish foray to the Philippines.',
      },
      {
        pageNumber: 6,
        text: 'Opening of Suez Canal\nNovember 17, 1869 – the opening of Suez Canal in Egypt, one of the most important artificial sea-level waterways in the world.',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => c.correct_answer === 'Ferdinand Magellan')).toBe(true);
    expect(cands.some((c) => c.correct_answer === 'November 17, 1869')).toBe(true);
  });

  it('T44: leadOrMatch variation does not clip mid-word ("govern") and Suez Canal is often called targets Suez Canal', () => {
    const pages = [
      {
        pageNumber: 2,
        text: 'Audiencia or high court was dominated by a governor-general',
      },
      {
        pageNumber: 7,
        text: 'Suez Canal is often called the “crossroads of Europe, Africa, and Asia” because the route was used to transport goods.',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as Array<NlCandidate & { variation?: { correct_answer: string } | null }>;
    const aud = cands.find((c) => c.correct_answer === 'Audiencia');
    expect(aud?.variation?.correct_answer).toBe('high court');
    expect(cands.some((c) => c.correct_answer === 'Suez Canal')).toBe(true);
  });

  it('T45: hasStemLeak catches multi-word content overlap and rejects non-question declarative rewrites', () => {
    expect(
      hasStemLeak(
        'The opening of the Suez Canal paved the way for Filipino ilustrados to send children to Europe.',
        'Opening of Suez Canal',
      ),
    ).toBe(true);
    const batch = [
      {
        source_page: 7,
        target_term: 'Suez Canal',
        source_snippet: 'Suez Canal is often called the crossroads of Europe, Africa, and Asia.',
        question_snippet: 'Suez Canal is often called the crossroads of Europe, Africa, and Asia.',
        answer_snippet: 'Suez Canal',
        correct_answer: 'Suez Canal',
        draft_stem: '___ is often called the crossroads of Europe, Africa, and Asia.',
        tier: 1,
        peer_terms: ['Panama Canal', 'Strait of Malacca', 'Cape of Good Hope'],
      },
    ];
    const rawReply = JSON.stringify({
      items: [
        {
          id: 0,
          keep: true,
          question: 'The Suez Canal connects Europe, Africa, and Asia.',
          distractors: ['Panama Canal', 'Strait of Malacca', 'Cape of Good Hope'],
        },
      ],
    });
    const out = parseQwenFilterResponse(rawReply, batch, 1, new Map());
    expect(out[0].question_text).toBe('___ is often called the crossroads of Europe, Africa, and Asia.');
  });

  it('T46: normalizes PUA bullet \\uf0b7 to "- " and keeps DbContext / Scaffold-DbContext intact', () => {
    const fixed = fixExtractedText('\uf0b7 Entity Framework Core\n\uf0b7 Scaffold-DbContext and DbContext\n\uf0b7 DbSet<T>');
    expect(fixed).toContain('- Entity Framework Core');
    expect(fixed).toContain('Scaffold-DbContext');
    expect(fixed).toContain('DbContext');
    expect(fixed).toContain('DbSet<T>');
  });

  it('T47: rejects OCR gibberish ("Ly Ne", "GOL") and strips leading "In " from Database-First', () => {
    const pages = [
      { pageNumber: 1, text: '9 GOL -— 3 ii] it 3 : & /\nFey i 4 i / 4 Ly Ne' },
      { pageNumber: 7, text: 'In Database-First, we scaffold models from an existing database.' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /GOL|Ly Ne/i.test(c.correct_answer))).toBe(false);
    expect(cands.some((c) => c.correct_answer === 'In Database-First')).toBe(false);
  });

  it('T48: backfillDistractors rejects space/suffix collisions ("Scaffold-DbContext" vs "Scaffold-Db Context")', () => {
    const batch = [
      {
        source_page: 9,
        target_term: 'Scaffold-Db Context',
        source_snippet: 'This command generates models and DbContext.',
        question_snippet: 'This command generates models and DbContext.',
        answer_snippet: 'Scaffold-Db Context',
        correct_answer: 'Scaffold-Db Context',
        draft_stem: 'Which command generates models and DbContext?',
        tier: 2,
        peer_terms: ['Add-Migration', 'Update-Database', 'dotnet ef'],
      },
    ];
    const rawReply = JSON.stringify({
      items: [
        {
          id: 0,
          keep: true,
          distractors: ['Scaffold-DbContext', 'Add-Migration', 'Update-Database'],
        },
      ],
    });
    const out = parseQwenFilterResponse(rawReply, batch, 2, new Map());
    expect(out[0].choices.some((c: string) => c === 'Scaffold-DbContext')).toBe(false);
    expect(out[0].choices).toContain('dotnet ef');
  });

  it('T49: wh-facet-aqg extracts multiple WH facets (WHO + WHEN + WHERE) from Ferdinand Magellan sentence', () => {
    const pages = [
      {
        pageNumber: 2,
        text: 'FERDINAND MAGELLAN – the Portuguese navigator and explorer who headed the first Spanish foray to the Philippines when he made landfall on Homonhon Island on March 17, 1521',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => c.correct_answer === 'Ferdinand Magellan')).toBe(true);
    const whenQ = cands.find((c) => c.correct_answer === 'March 17, 1521');
    const whereQ = cands.find((c) => c.correct_answer === 'Homonhon Island');
    expect(whenQ?.draft_stem).toBe('When did Ferdinand Magellan make landfall on Homonhon Island?');
    expect(whereQ?.draft_stem).toBe('Where did Ferdinand Magellan make landfall on March 17, 1521?');
  });

  it('T50: extracts WHEN and WHERE facets from standalone date-dash Suez Canal event', () => {
    const pages = [
      {
        pageNumber: 6,
        text: 'November 17, 1869 – the opening of Suez Canal in Egypt, one of the most important artificial sea-level waterways in the world.',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => c.correct_answer === 'November 17, 1869' && /^When was/i.test(c.draft_stem))).toBe(true);
    expect(cands.some((c) => c.correct_answer === 'Egypt' && /^Where did/i.test(c.draft_stem))).toBe(true);
  });

  it('T51: extracts HOW LONG duration facet ("30 days") from travel time sentence', () => {
    const pages = [
      {
        pageNumber: 6,
        text: 'Travel time from the Philippines to Spain and vice versa was shortened to 30 days from more than two months.',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => c.correct_answer === '30 days')).toBe(true);
  });

  it('T52: rejects URL answers and comma-ending prose lines as heading_bullet headers', () => {
    const pages = [
      {
        pageNumber: 6,
        text: 'Information is data that is organized,\n  - has meaning, and is useful\n  - Examples are reports\nResources\n  - https://en.wikipedia.org/wiki/EDVAC\n  - https://example.com/2',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /^https?:\/\//i.test(c.correct_answer))).toBe(false);
    expect(cands.some((c) => /Information is data that is organized,/i.test(c.draft_stem))).toBe(false);
  });

  it('T53: strips digit-normalized running textbook footers and rejects standalone edition numbers', () => {
    const pages = [
      { pageNumber: 1, text: 'Database System Concepts - 7th Edition 26.14\n7th\nBlockchain provides immutable transaction logs.' },
      { pageNumber: 2, text: 'Database System Concepts - 7th Edition 26.15\nSmart contracts execute deterministic business rules automatically.' },
      { pageNumber: 3, text: 'Database System Concepts - 7th Edition 26.16\nDistributed consensus ensures agreement across untrusted nodes.' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /7th Edition|26\.1|^\s*7th\s*$/i.test(`${c.draft_stem} ${c.correct_answer}`))).toBe(false);
  });

  it('T54: blocks CSS, PHP, relational algebra formulas, and truth table lines', () => {
    const pages = [
      {
        pageNumber: 1,
        text: [
          'animation: slideIn 2s ease-in-out;',
          '$total = 10; echo $total;',
          'σ dept_name="Comp. Sci." (instructor)',
          'Input A Input B Multiply (M)',
        ].join('\n'),
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.length).toBe(0);
  });

  it('T55: rejects truncated stems ending in dangling words/hyphens and 20XX placeholders', () => {
    const pages = [
      { pageNumber: 1, text: '20XX\nOther functions include-\nIntroduction\nLesson 3 will focus on System Software and its' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.length).toBe(0);
  });

  it('T56: rejects ordinal labels (First..Seventh), section numbers (1.3.1), and generic Introduction cards', () => {
    const pages = [
      { pageNumber: 1, text: 'First\nThe council must approve the charter.\n1.3.1 objectives ofos\nAn operating system controls program execution.' },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /^(?:First|1\.3\.1)/i.test(c.correct_answer))).toBe(false);
  });

  it('T57: toBaseVerb lemmatizes irregular and -ied/-ed past verbs via compromise', () => {
    expect(['declared', 'carried', 'began', 'led', 'studied', 'stopped'].map(toBaseVerb)).toEqual([
      'declare', 'carry', 'begin', 'lead', 'study', 'stop',
    ]);
  });

  it('T58: acronym initials must align with the expansion (DBMS ok, XYZ rejected)', () => {
    const ok = extractNlCandidates(
      [{ pageNumber: 1, text: 'DBMS (Database Management System) is software that manages stored data.' }],
      { maxCandidates: 20 },
    ) as NlCandidate[];
    expect(ok.some((c) => c.indicator === 'acronym' && c.correct_answer === 'Database Management System')).toBe(true);
    const bad = extractNlCandidates(
      [{ pageNumber: 1, text: 'XYZ (Database Management System) is software that manages stored data.' }],
      { maxCandidates: 20 },
    ) as NlCandidate[];
    expect(bad.some((c) => c.indicator === 'acronym')).toBe(false);
  });

  it('T59: TIER_C_VERBS_RE skips an optional modal so "can grant" / "may restrict" keep the subject clean', () => {
    const cands = extractNlCandidates(
      [{ pageNumber: 1, text: 'Access Control\nThe Owner can grant privileges to other users on the table.\nA firewall may restrict inbound network traffic from hosts.' }],
      { maxCandidates: 20 },
    ) as NlCandidate[];
    const answers = cands.map((c) => c.correct_answer);
    expect(answers.some((a) => /\b(?:can|may)\b/i.test(a))).toBe(false);
    expect(answers).toContain('A firewall');
  });

  it('T60: wh-facet dateDash fires only for finite-verb-free events', () => {
    const run = (s: string) =>
      extractWhFacetCandidates(s, { pageNo: 1, sourceSnippet: s, makeCandidate: (o: unknown) => o }) as { draftStem: string }[];
    expect(run('June 12, 1898 - Aguinaldo declared Philippine independence in Kawit.')).toEqual([]);
    const stems = run('November 17, 1869 - the opening of Suez Canal in Egypt').map((c) => c.draftStem);
    expect(stems.some((s) => /^When /.test(s))).toBe(true);
    expect(stems.some((s) => /^Where /.test(s))).toBe(true);
  });

  it('T61: nested_3level leaf fragments with comma runs are not emitted as enumeration answers', () => {
    const cands = extractNlCandidates(
      [{ pageNumber: 1, text: 'Threats to databases\n- Loss of integrity\n  - Improper modification of information\n  - Used to, and with, and, or, maybe\n- Loss of availability\n  - Legitimate user cannot access data objects' }],
      { maxCandidates: 20 },
    ) as NlCandidate[];
    const en = cands.filter((c) => c.indicator === 'enumeration');
    expect(en.length).toBeGreaterThan(0);
    expect(en.some((c) => /^Used to/i.test(c.correct_answer))).toBe(false);
  });});


describe('strict 2b card extractor', () => {
  it('emits "___: <def>" => <term> for title + definitional-verb line pairs', () => {
    const text = [
      'Galleon Trade',
      'Refers to the trade route connecting Manila and Acapulco.',
      'Bourbon Reforms',
      'Aimed to strengthen Spanish control over the colonies.',
      'Chinese Mestizo',
      'Rose to prominence as a wealthy merchant class in the colony.',
      'Database-First Approach',
      'Start from an existing database and generate the model classes.',
    ].join('\n');
    const cands = extractNlCandidates([{ pageNumber: 1, text }], { maxCandidates: 20 }) as NlCandidate[];
    for (const [term, defStart] of [
      ['Galleon Trade', 'Refers to'],
      ['Bourbon Reforms', 'Aimed to'],
      ['Chinese Mestizo', 'Rose to'],
      ['Database-First Approach', 'Start from'],
    ]) {
      const hit = cands.find((c) => c.correct_answer === term && c.draft_stem.startsWith(`___: ${defStart}`));
      expect(hit, term).toBeTruthy();
    }
  });

  it('rejects generic labels, dates, punctuated titles, questions and short definitions', () => {
    expect(isStrictCardTitle('Overview')).toBe(false);
    expect(isStrictCardTitle('September 14, 1815')).toBe(false);
    expect(isStrictCardTitle('Title:')).toBe(false);
    expect(isStrictCardTitle('- Galleon Trade')).toBe(false);
    expect(isStrictCardTitle('One two three four five six')).toBe(false);
    expect(isStrictCardDefinition('Refers to what exactly in this context?')).toBe(false);
    expect(isStrictCardDefinition('Refers to trade.')).toBe(false);
    expect(isStrictCardDefinition('The trade route connected Manila and Acapulco.')).toBe(false);
    const cands = extractNlCandidates(
      [{ pageNumber: 1, text: 'Overview\nRefers to the main ideas covered in this lesson today.' }],
      { maxCandidates: 20 },
    ) as NlCandidate[];
    expect(cands.some((c) => c.correct_answer === 'Overview')).toBe(false);
  });
});

describe('wh_facet dateDash relative clause', () => {
  it('strips trailing relative clause before the finite-verb check', () => {
    const out = extractWhFacetCandidates(
      'September 14, 1815 – official termination of the trade that had connected the Philippines and Mexico for over two centuries',
      { pageNo: 1, sourceSnippet: '', makeCandidate: (o: Record<string, unknown>) => o },
    ) as Array<{ draftStem: string; answerSnippet: string }>;
    expect(out.some((c) =>
      c.draftStem === 'When was the official termination of the trade that had connected the Philippines and Mexico for over two centuries?' &&
      c.answerSnippet === 'September 14, 1815')).toBe(true);
  });
});

describe('nested parent verb-ending rejection', () => {
  it('never uses a parent ending in a verb as the answer', () => {
    expect(VERB_ENDING_PARENT_RE.test('Data Warehouse processing involves')).toBe(true);
    expect(VERB_ENDING_PARENT_RE.test('Data Warehouse processing')).toBe(false);
    const cands = extractNlCandidates(
      [{ pageNumber: 1, text: 'Data Warehouse\n  - Data Warehouse processing involves\n    - extracting data from operational sources\n    - loading cleaned records into storage' }],
      { maxCandidates: 20 },
    ) as NlCandidate[];
    expect(cands.some((c) => c.correct_answer === 'Data Warehouse processing involves')).toBe(false);
  });
});

describe('v10 logical-consistency fixes', () => {
  const run = (text: string, pageNumber = 1) =>
    extractNlCandidates([{ pageNumber, text }], { maxCandidates: Infinity }) as NlCandidate[];

  it('nested_3level rejects clipped (>5 words), duplicated, and generic single-word list parents', () => {
    const clipped = run('Data Marts\n  - The design should harmonize dimensions acr\n    - Used to align conformed data across marts');
    expect(clipped.some((c) => /harmonize/.test(c.correct_answer))).toBe(false);
    const dup = run('Interfaces\n  - External External\n    - Used to connect outside systems securely');
    expect(dup.some((c) => /External External/.test(c.correct_answer))).toBe(false);
    const nonce = run('Bitcoin Mining\n  - Nonce\n    - light and full nodes');
    expect(nonce.some((c) => c.indicator.startsWith('nested') && c.correct_answer === 'Nonce')).toBe(false);
    const ok = run('Access Control\n  - Role-based access control\n    - Used to assign permissions by job role');
    expect(ok.some((c) => c.indicator === 'nested_3level' && c.correct_answer === 'Role-based access control')).toBe(true);
  });

  it('heading_bullet rejects boilerplate headings, captions, numbered TOC items, and strips PUA glyphs', () => {
    const review = run('Review Terms\n- Primary key\n- Foreign key\n- Candidate key');
    expect(review.some((c) => /Review Terms/i.test(c.target_term))).toBe(false);
    const toc = run('Table of Contents\n- Introduction to warehousing\n- Data marts');
    expect(toc.some((c) => /Table of Contents/i.test(c.target_term))).toBe(false);
    const olap = run('OLAP Operations\n- Figure 29.5 The roll-up operation\n- 1 Purpose of Data Warehousing\n- Drill-down\n- Slice and dice');
    const lists = olap.filter((c) => c.indicator === 'heading_bullet' || c.indicator === 'enumeration');
    expect(lists.length).toBeGreaterThan(0);
    expect(lists.some((c) => /^(?:Figure|\d+\s+[A-Z])/.test(c.correct_answer))).toBe(false);
    const pua = run('Security Goals \uE0A1\n- Confidentiality\n- Integrity \uF020\n- Availability');
    expect(pua.length).toBeGreaterThan(0);
    expect(pua.some((c) => /[\uE000-\uF8FF]/.test(`${c.draft_stem}${c.correct_answer}${c.target_term}`))).toBe(false);
  });

  it('rejects dangling auxiliaries, single-letter OCR subjects, chapter cross-refs, and unanchored pronoun cloze', () => {
    const cands = run([
      'He took an entrance examination at the university and was!',
      'L was born in Calamba, Laguna during the colonial period of Spain.',
      'The normalization algorithm is described in Chapter 5 of the database textbook.',
      'They walked slowly across the quiet empty field together at dusk.',
      'Roses bloom in the garden today.',
    ].join('\n'));
    expect(cands.some((c) => /\b(?:was|is|be)\s*[.!?]?$/i.test(c.draft_stem))).toBe(false);
    expect(cands.some((c) => /^L\s+was\b/.test(c.draft_stem))).toBe(false);
    expect(cands.some((c) => /Chapter\s+\d+/i.test(c.draft_stem) || c.correct_answer === 'Chapter')).toBe(false);
    expect(cands.some((c) => c.indicator === 'cloze' && /^(?:They|Roses)\b/.test(c.question_snippet))).toBe(false);
  });

  it('wh_facet skips chapter cross-refs and truncated tails', () => {
    const mk = (o: unknown) => o;
    expect(extractWhFacetCandidates('As shown in Chapter 3, Rizal studied when he arrived in Madrid on May 3, 1882 to study.', { pageNo: 1, sourceSnippet: '', primarySubject: 'Rizal', makeCandidate: mk })).toEqual([]);
    expect(isTruncatedTail('harmonize dimensions ac')).toBe(true);
    expect(isTruncatedTail('sailed to Europe')).toBe(false);
    expect(isTruncatedTail('returned home to')).toBe(false);
  });

  it('causal pronouns bind only to the immediately preceding same-page sentence', () => {
    const crossPage = extractNlCandidates([
      { pageNumber: 1, text: 'EF Core generates SQL queries from LINQ expressions.' },
      { pageNumber: 2, text: 'It stores the session values in server memory for later requests.' },
    ], { maxCandidates: Infinity }) as NlCandidate[];
    expect(crossPage.some((c) => c.source_page === 2 && c.target_term === 'EF Core')).toBe(false);

    const gap = run('EF Core generates SQL queries from LINQ expressions. The weather was pleasant during the morning hours. It stores the session values in server memory.');
    expect(gap.some((c) => c.indicator === 'causal' && /^It stores/.test(c.question_snippet))).toBe(false);

    const heading = run('Quarter\nIt stores the session values in server memory for later requests.');
    expect(heading.some((c) => c.target_term === 'Quarter')).toBe(false);

    const adjacent = run('Discretionary Access Control is a security model. It allows object owners to grant privileges to other users.');
    expect(adjacent.some((c) => c.indicator === 'causal' && c.target_term === 'Discretionary Access Control')).toBe(true);
  });
});

describe('atomic multi-facet decomposition & active person retention', () => {
  const TEODORA = 'Teodora, the mother of Jose Rizal, was a business-minded, religious and hard-working individual who was born in Santa Cruz, Manila on November 14, 1827.';
  const all = (pages: Array<{ pageNumber: number; text: string }>) =>
    extractNlCandidates(pages, { maxCandidates: Infinity }) as Array<NlCandidate & { resolvedFromTopic?: boolean }>;

  it('wh-facet-aqg emits 3 atomic facets (role, birth date, birth place) from the Teodora sentence', () => {
    const mk = (o: unknown) => o;
    const facets = extractWhFacetCandidates(TEODORA, { pageNo: 1, sourceSnippet: TEODORA, primarySubject: '', makeCandidate: mk }) as Array<{ draftStem: string; answerSnippet: string }>;
    const byStem = Object.fromEntries(facets.map((f) => [f.draftStem, f.answerSnippet]));
    expect(byStem['___ is the mother of Jose Rizal.']).toBe('Teodora');
    expect(byStem['Teodora was born on ___.']).toBe('November 14, 1827');
    expect(byStem['Teodora was born in ___, Manila.']).toBe('Santa Cruz');
  });

  it('extractNlCandidates keeps all 3 Teodora facets alongside other extractions', () => {
    const cands = all([{ pageNumber: 1, text: TEODORA }]);
    const pairs = cands.map((c) => `${c.draft_stem} => ${c.correct_answer}`);
    expect(pairs).toContain('___ is the mother of Jose Rizal. => Teodora');
    expect(pairs).toContain('Teodora was born on ___. => November 14, 1827');
    expect(pairs).toContain('Teodora was born in ___, Manila. => Santa Cruz');
    for (const c of cands.filter((x) => x.indicator === 'wh_facet')) expect(c.question_snippet).toBe(TEODORA);
  });

  it('resolveLeadingPronoun maps He/She/His/Her to the gender-matching active person', () => {
    const persons = extractPersonMentions(TEODORA);
    expect(persons[0]).toMatchObject({ name: 'Teodora', gender: 'f' });
    expect(persons.some((p: { name: string; gender: string }) => p.name === 'Jose Rizal' && p.gender === 'm')).toBe(true);
    expect(resolveLeadingPronoun('She was born in Santa Cruz, Manila on November 14, 1827.', persons)?.text).toBe('Teodora was born in Santa Cruz, Manila on November 14, 1827.');
    expect(resolveLeadingPronoun('He studied medicine at the University of Santo Tomas.', persons)?.text).toBe('Jose Rizal studied medicine at the University of Santo Tomas.');
    expect(resolveLeadingPronoun('His mother was Teodora Alonso.', persons)?.text).toBe("Jose Rizal's mother was Teodora Alonso.");
    expect(resolveLeadingPronoun('Her family owned a store.', persons)?.text).toBe("Teodora's family owned a store.");
    expect(resolveLeadingPronoun('She sailed away.', [{ name: 'Ferdinand Magellan', gender: 'm', leading: true }])).toBeNull();
    expect(resolveLeadingPronoun('It sailed away.', persons)).toBeNull();
  });

  it('retains the active person across sentences on the same slide and preserves the verbatim snippet', () => {
    const sheSent = 'She was born in Santa Cruz, Manila on November 14, 1827.';
    const heSent = 'He was born in Calamba, Laguna on June 19, 1861.';
    const cands = all([
      { pageNumber: 1, text: `Teodora Alonso was a business-minded and religious woman. ${sheSent}` },
      { pageNumber: 2, text: `Jose Rizal was the national hero of the Philippines. ${heSent}` },
    ]);
    const she = cands.filter((c) => c.question_snippet === sheSent);
    expect(she.some((c) => c.draft_stem === 'Teodora Alonso was born on ___.' && c.correct_answer === 'November 14, 1827')).toBe(true);
    expect(she.some((c) => c.draft_stem === 'Teodora Alonso was born in ___, Manila.' && c.correct_answer === 'Santa Cruz')).toBe(true);
    expect(she.every((c) => c.resolvedFromTopic === true)).toBe(true);
    const he = cands.filter((c) => c.question_snippet === heSent);
    expect(he.some((c) => c.draft_stem === 'Jose Rizal was born on ___.' && c.correct_answer === 'June 19, 1861')).toBe(true);
    expect(he.some((c) => c.draft_stem === 'Jose Rizal was born in ___, Laguna.' && c.correct_answer === 'Calamba')).toBe(true);
    expect(cands.some((c) => /Teodora/.test(c.draft_stem) && c.source_page === 2)).toBe(false);
  });

  it('never resolves pronouns across slides or to a gender-mismatched person', () => {
    const cands = all([
      { pageNumber: 1, text: 'Jose Rizal was the national hero of the Philippines.' },
      { pageNumber: 2, text: 'He was born in Calamba, Laguna on June 19, 1861.' },
      { pageNumber: 3, text: 'Ferdinand Magellan was a Portuguese explorer. She was born in Lisbon on March 3, 1480.' },
    ]);
    expect(cands.some((c) => c.resolvedFromTopic)).toBe(false);
    expect(cands.some((c) => /Jose Rizal was born/.test(c.draft_stem))).toBe(false);
    expect(cands.some((c) => /Magellan was born/.test(c.draft_stem))).toBe(false);
  });
});

describe('META_REFERENCE_STEM_RE', () => {
  it('matches reading-comprehension meta stems only', () => {
    for (const s of [
      'Which security goal is ensured, as described in the text?',
      'According to the passage, what protects data?',
      'Which control is specifically mentioned?',
      'What are the key components of a database system?',
      'Which of the following is part of the network of services?',
    ]) expect(META_REFERENCE_STEM_RE.test(s), s).toBe(true);
    expect(META_REFERENCE_STEM_RE.test('___ ensures that only authorized users can access data.')).toBe(false);
  });

  it('filter keeps Stage-1 stem when Qwen rewrite is a meta-reference', () => {
    const batch = [{
      draft_stem: '___ ensures that only authorized users can access data.',
      correct_answer: 'Access control',
      target_term: 'Access control',
      answer_snippet: 'Access control',
      source_page: 1,
      source_snippet: 'Access control ensures that only authorized users can access data.',
      question_snippet: 'Access control ensures that only authorized users can access data.',
      peer_terms: [],
      tier: 1,
    }];
    const raw = JSON.stringify({ items: [{ id: 0, keep: true, question: 'As described in the text, what ensures only authorized users can access data?', distractors: ['Encryption', 'Auditing', 'Backup'] }] });
    const out = parseQwenFilterResponse(raw, batch, 1, new Map()) as Array<{ question_text: string }>;
    expect(out).toHaveLength(1);
    expect(out[0].question_text).toBe(batch[0].draft_stem);
  });

  it('minimal parser drops meta-reference questions', () => {
    const raw = JSON.stringify({ questions: [
      { sourceSnippet: 'Encryption protects data at rest.', question: 'According to the text, what protects data at rest?', answer: 'Encryption', distractors: ['Auditing', 'Backup', 'Logging'] },
    ] });
    const out = parseQwenMinimalResponse(raw, [{ pageNumber: 1, text: 'Encryption protects data at rest.' }], [], 1, new Map()) as unknown[];
    expect(out ?? []).toHaveLength(0);
  });
});

describe('v15 Prototype Predicate Mode & Anti-Trivia Gates', () => {
  it('emits subject-first predicate stem matching prototype format for Query optimization', () => {
    const pages = [{
      pageNumber: 1,
      text: 'Query optimization is the process of selecting the most efficient query-evaluation plan from among many strategies for processing a given query.',
    }];
    const cands = extractNlCandidates(pages, { maxCandidates: 20, stemStyle: 'predicate' }) as Array<NlCandidate & { stem_style?: string }>;
    const q = cands.find((c) => c.correct_answer === 'Query optimization');
    expect(q).toBeDefined();
    expect(q?.stem_style).toBe('predicate');
    expect(q?.draft_stem).toBe('is the process of selecting the most efficient query-evaluation plan from among many strategies for processing a given query.');
  });

  it('skips TOC/Section roadmap pages when real content pages exist', () => {
    const pages = [
      {
        pageNumber: 1,
        text: 'Chapter 30 Database Security\nSection 30.1 introduces threats\nSection 30.2 covers privileges\nSection 30.3 covers MAC\nSection 30.4 covers SQL injection.',
      },
      {
        pageNumber: 2,
        text: 'Mandatory access control is a mechanism that enforces multiple levels of security by classifying data and users.',
      },
    ];
    const cands = extractNlCandidates(pages, { maxCandidates: 20, stemStyle: 'predicate' }) as NlCandidate[];
    expect(cands.some((c) => /Section 30\./i.test(`${c.draft_stem} ${c.correct_answer}`))).toBe(false);
    expect(cands.some((c) => c.correct_answer === 'Mandatory access control')).toBe(true);
  });

  it('rejects double-negative inversions and bare ALL-CAPS rule badges', () => {
    const pages = [{
      pageNumber: 1,
      text: [
        'NO INDIVIDUAL SUBMISSION',
        'UNIQUE',
        'Data Warehouse keeps no transactional data in operational tables.',
        'Discretionary Access Control is a model that restricts access based on user identity.',
      ].join('\n'),
    }];
    const cands = extractNlCandidates(pages, { maxCandidates: 20 }) as NlCandidate[];
    expect(cands.some((c) => /^(?:UNIQUE|NO INDIVIDUAL SUBMISSION)$/.test(c.correct_answer))).toBe(false);
    expect(cands.some((c) => /^no\b/i.test(c.correct_answer) && /\bno\b/i.test(c.draft_stem))).toBe(false);
  });

  it('optional trace hook preserves exact output parity and records sentToAi, passedCapped, blocked, and skippedPages', () => {
    const pages = [
      {
        pageNumber: 1,
        text: 'Chapter 30 Database Security\nSection 30.1 introduces threats\nSection 30.2 covers privileges\nSection 30.3 covers MAC\nSection 30.4 covers SQL injection.',
      },
      {
        pageNumber: 2,
        text: [
          'Query optimization is the process of selecting the most efficient query-evaluation plan from among many strategies.',
          'Mandatory access control is a mechanism that enforces multiple levels of security by classifying data and users.',
          'Query optimization is described in Chapter 5 of the textbook.',
          'Data Warehouse keeps no transactional data in operational tables.',
        ].join('\n'),
      },
    ];
    const withoutTrace = extractNlCandidates(pages, { maxCandidates: 20, stemStyle: 'predicate' });
    const fullTrace: Record<string, unknown> = {};
    const withTrace = extractNlCandidates(pages, { maxCandidates: 20, stemStyle: 'predicate', trace: fullTrace });
    expect(withTrace).toEqual(withoutTrace);
    expect(Array.isArray(fullTrace.skippedPages)).toBe(true);
    expect((fullTrace.skippedPages as Array<{ page: number }>).some((p) => p.page === 1)).toBe(true);

    const cappedTrace: {
      sentToAi?: Array<{ bucket: string }>;
      passedCapped?: Array<{ bucket: string; block_code: string }>;
      blocked?: Array<{ block_code: string; block_reason: string }>;
      counts?: { rawTotal: number; sentToAi: number; passedCapped: number; blocked: number };
    } = {};
    const cappedOut = extractNlCandidates(pages, { maxCandidates: 1, stemStyle: 'predicate', trace: cappedTrace });
    expect(cappedOut).toHaveLength(1);
    expect(cappedTrace.sentToAi).toHaveLength(1);
    expect(cappedTrace.passedCapped?.length).toBeGreaterThanOrEqual(1);
    expect(cappedTrace.passedCapped?.[0]?.bucket).toBe('passed_capped');
    expect(cappedTrace.passedCapped?.[0]?.block_code).toBe('capped_overflow');
    expect(cappedTrace.blocked?.length).toBeGreaterThanOrEqual(1);
    expect(cappedTrace.blocked?.every((b) => Boolean(b.block_code && b.block_reason))).toBe(true);
    expect(cappedTrace.counts?.rawTotal).toBe(
      (cappedTrace.counts?.sentToAi ?? 0) + (cappedTrace.counts?.passedCapped ?? 0) + (cappedTrace.counts?.blocked ?? 0),
    );
  });
});

describe('v16 Prototype Alignment & Misbind Elimination', () => {
  it('strips leading bullet markers on definitions and avoids blanking trailing interior verbs ("monitor")', () => {
    const pages = [{
      pageNumber: 1,
      text: '- A utility or software utility is a computer system program intended to analyze and configure.\n- Firmware is a type of permanent software programmed into read-only memory.',
    }];
    const cands = extractNlCandidates(pages, { maxCandidates: 20, stemStyle: 'predicate' }) as NlCandidate[];
    expect(cands.some((c) => /^[-–—:]/.test(c.draft_stem))).toBe(false);
    expect(cands.some((c) => c.correct_answer === 'monitor')).toBe(false);
    expect(cands.some((c) => c.correct_answer === 'Firmware' && c.draft_stem.startsWith('is a type of permanent software'))).toBe(true);
  });

  it('predicate mode converts "___: <def>" without leaving a leading colon', () => {
    const pages = [{
      pageNumber: 1,
      text: 'FERDINAND MAGELLAN – the Portuguese navigator and explorer who headed the first Spanish foray to the Philippines.',
    }];
    const cands = extractNlCandidates(pages, { maxCandidates: 20, stemStyle: 'predicate' }) as NlCandidate[];
    const mag = cands.find((c) => c.correct_answer === 'Ferdinand Magellan');
    expect(mag).toBeDefined();
    expect(mag?.draft_stem).toBe('is the Portuguese navigator and explorer who headed the first Spanish foray to the Philippines.');
  });

  it('blocks leading-conjunction fragments, URLs, relative-clause bullets, and grade-table noise', () => {
    const pages = [{
      pageNumber: 1,
      text: [
        'Asynch 3',
        '  - use this link for your typing practice: https://www.typing.academy/typing-tutor/typing-test.',
        'That can accept data',
        '  - produce results (output).',
        'Chemistry ... Excellent',
        '  - History ... Good.',
        'If a single organization controls the entire distributed system, then two-phase commit can be used.',
        'But because a DVD-ROM uses a shorter wave length laser with tighter compacted pits, the disk capacity is increased.',
      ].join('\n'),
    }];
    const trace: { blocked?: Array<{ block_code: string }> } = {};
    const cands = extractNlCandidates(pages, { maxCandidates: 20, stemStyle: 'predicate', trace }) as NlCandidate[];
    expect(cands.some((c) => /^(?:Asynch 3|That can accept data|If a single|But because)/.test(c.correct_answer))).toBe(false);
    expect(cands.some((c) => /https?:\/\/|Excellent/.test(`${c.draft_stem} ${c.correct_answer}`))).toBe(false);
    expect((trace.blocked || []).length).toBeGreaterThanOrEqual(1);
  });
});
