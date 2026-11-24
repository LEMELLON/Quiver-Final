import { describe, expect, it } from 'vitest'
import { quizExportSchema } from '@quiver/db'
import { buildExport, exportFilename, parseImport, type ExportSource } from './quiz-json'

const src: ExportSource = {
  quiz: { title: 'Cells', description: 'Bio unit' },
  sections: [
    { id: 'sB', title: 'Second', description: null, sort_order: 1 },
    { id: 'sA', title: 'First', description: 'Intro', sort_order: 0 },
  ],
  keys: [
    { variant_id: 'v1', correct_answer_index: 1, correct_answer_indices: null, expected_text_answers: null },
    { variant_id: 'v2', correct_answer_index: null, correct_answer_indices: [0, 2], expected_text_answers: null },
    { variant_id: 'v3', correct_answer_index: null, correct_answer_indices: null, expected_text_answers: ['mitochondria'] },
  ],
  questions: [
    {
      section_id: 'sB', sort_order: 0, tier: 2, source_page: 4, target_term: 'ATP', source_snippet: 'ss', question_snippet: 'qs', answer_snippet: 'as',
      question_variants: [
        { id: 'v2b', variant_type: 'sentence', stem_style: 'blank', question_text: 'alt', choices: [], is_default: false, sort_order: 1 },
        { id: 'v2', variant_type: 'checkbox', stem_style: 'blank', question_text: 'Pick', choices: ['a', 'b', 'c'], is_default: true, sort_order: 0 },
      ],
    },
    {
      section_id: 'sA', sort_order: 0, tier: 1, source_page: 1, target_term: 'Cell', source_snippet: '', question_snippet: '', answer_snippet: '',
      question_variants: [{ id: 'v1', variant_type: 'mcq', stem_style: 'blank', question_text: 'Which?', choices: ['x', 'y'], is_default: true, sort_order: 0 }],
    },
    {
      section_id: null, sort_order: 0, tier: 3, source_page: 2, target_term: 'Organelle', source_snippet: '', question_snippet: '', answer_snippet: '',
      question_variants: [{ id: 'v3', variant_type: 'sentence', stem_style: 'blank', question_text: 'The ___ is the powerhouse', choices: [], is_default: true, sort_order: 0 }],
    },
  ],
}

describe('buildExport', () => {
  const out = buildExport(src)
  it('emits formatVersion 2 with ordered sections and refs', () => {
    expect(out.formatVersion).toBe(2)
    expect(out.sections).toEqual([{ ref: 's0', title: 'First', description: 'Intro' }, { ref: 's1', title: 'Second' }])
  })
  it('orders unsectioned, then by section, with default variant first and answers inlined', () => {
    expect(out.questions.map((q) => q.sectionRef)).toEqual([undefined, 's0', 's1'])
    expect(out.questions[0].variants[0]).toMatchObject({ type: 'sentence', answer: { texts: ['mitochondria'] } })
    expect(out.questions[1].variants[0].answer).toEqual({ index: 1 })
    expect(out.questions[2].variants.map((v) => v.text)).toEqual(['Pick', 'alt'])
    expect(out.questions[2].variants[0].answer).toEqual({ indices: [0, 2] })
  })
})

describe('round trip', () => {
  it('export -> file text -> import payload is identical', () => {
    const out = buildExport(src)
    const back = parseImport(JSON.stringify(out))
    expect(back).toEqual({ ok: true, data: out })
    // Re-exporting what was imported is stable.
    if (back.ok) expect(JSON.parse(JSON.stringify(back.data))).toEqual(out)
  })
})

describe('parseImport', () => {
  it('rejects bad JSON, wrong version and oversize files', () => {
    expect(parseImport('{nope')).toMatchObject({ ok: false })
    expect(parseImport(JSON.stringify({ formatVersion: 1, title: 'x', sections: [], questions: [] }))).toMatchObject({ ok: false })
    expect(parseImport('x'.repeat(2_000_001))).toMatchObject({ ok: false, error: expect.stringContaining('large') })
  })
})

describe('exportFilename', () => {
  it('sanitizes the title', () => expect(exportFilename('a/b: c?')).toBe('a_b_c_.quiz.json'))
})

describe('key gating and import shape', () => {
  it('omits every answer when the keys RPC returned nothing (non-editor)', () => {
    const out = buildExport({ ...src, keys: [] })
    expect(out.questions.flatMap((q) => q.variants).every((v) => Object.keys(v.answer).length === 0)).toBe(true)
  })
  it('accepts a minimal checkbox + sentence import payload', () => {
    const payload = {
      formatVersion: 2, title: 'T', sections: [],
      questions: [{ variants: [
        { type: 'checkbox', text: 'Pick', choices: ['a', 'b', 'c'], answer: { indices: [0, 2] } },
        { type: 'sentence', text: 'The ___ is white', choices: [], answer: { texts: ['Dog'] } },
      ] }],
    }
    expect(quizExportSchema.safeParse(payload).success).toBe(true)
    expect(parseImport(JSON.stringify(payload))).toMatchObject({ ok: true })
  })
})
