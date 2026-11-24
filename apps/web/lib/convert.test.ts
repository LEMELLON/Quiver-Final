import { describe, expect, it } from 'vitest'
import { VARIANT_TYPES, applyAssist, convertVariant, keyArgs, type ConvertInput } from './convert'

const mcq: ConvertInput = {
  stem: 'The ___ is white', choices: ['Cat', 'Dog', 'Bird'], key: { index: 1 }, targetTerm: 'Dog', questionSnippet: '',
}

describe('convertVariant', () => {
  it('blank mcq -> declarative T/F with the answer filled in', () => {
    expect(convertVariant(mcq, 'true_false')).toEqual({
      variant_type: 'true_false', stem_style: 'declarative', question_text: 'The Dog is white', choices: ['True', 'False'], key: { index: 0 },
    })
  })

  it('stem without a blank -> declarative T/F', () => {
    const c = convertVariant({ ...mcq, stem: 'Which animal barks?', choices: ['Cat', 'Dog'], targetTerm: 'Parrot' }, 'true_false')
    expect(c).toMatchObject({ stem_style: 'declarative', question_text: '"Dog" is the answer to: Which animal barks?', key: { index: 0 } })
    expect(convertVariant({ ...mcq, stem: 'Dogs bark loudly', choices: ['Cat', 'Dog'] }, 'true_false').question_text).toBe('Dogs bark loudly')
  })

  it('mcq -> checkbox / sentence / situational', () => {
    expect(convertVariant(mcq, 'checkbox')).toMatchObject({ choices: mcq.choices, key: { indices: [1] } })
    expect(convertVariant(mcq, 'sentence')).toEqual({
      variant_type: 'sentence', stem_style: 'blank', question_text: 'The ___ is white', choices: [], key: { texts: ['Dog'] },
    })
    expect(convertVariant({ ...mcq, questionSnippet: 'The Dog' }, 'situational')).toMatchObject({
      stem_style: 'scenario', question_text: 'Scenario: The Dog\nWhich term best applies?', choices: mcq.choices, key: { index: 1 },
    })
    expect(convertVariant(mcq, 'situational').question_text).toBe('Scenario: The ___ is white\nWhich term best applies?')
  })

  it('sentence -> mcq pads to 2 choices and keeps the answer', () => {
    const c = convertVariant({ ...mcq, choices: [], key: { texts: ['Dog'] } }, 'mcq')
    expect(c.choices).toEqual(['Dog', 'None of the above'])
    expect(c.key).toEqual({ index: 0 })
  })

  it('every type round-trips through T/F back to the blank stem and the same answer', () => {
    for (const t of VARIANT_TYPES) {
      const there = convertVariant(mcq, t)
      const tf = convertVariant({ ...mcq, stem: there.question_text, choices: there.choices, key: there.key }, 'true_false')
      const back = convertVariant({ ...mcq, stem: tf.question_text, choices: tf.choices, key: tf.key }, 'sentence')
      expect(back.key.texts).toEqual(['Dog'])
      expect(back.question_text).toBe('The ___ is white')
    }
  })
})

describe('applyAssist', () => {
  it('puts the answer first followed by distractors, and rewrites scenarios', () => {
    const c = applyAssist(convertVariant(mcq, 'mcq'), { distractors: ['Fox', 'Cow'] })
    expect(c.choices).toEqual(['Dog', 'Fox', 'Cow'])
    expect(c.key).toEqual({ index: 0 })
    expect(applyAssist(convertVariant(mcq, 'situational'), { scenario: 'A pet barks.' }).question_text).toBe('Scenario: A pet barks.\nWhich term best applies?')
  })
})

describe('keyArgs', () => {
  it('sends only the key shape of the type', () => {
    expect(keyArgs('mcq', { index: 2 })).toEqual({ p_correct_answer_index: 2 })
    expect(keyArgs('checkbox', { indices: [0, 2] })).toEqual({ p_correct_answer_indices: [0, 2] })
    expect(keyArgs('sentence', { texts: [' Dog ', ''] })).toEqual({ p_expected_text_answers: ['Dog'] })
  })
})

describe('convertVariant multi-answer checkbox', () => {
  it('uses the first correct index as the single answer for mcq/true_false', () => {
    const cb: ConvertInput = { stem: 'The ___ is white', choices: ['Cat', 'Dog', 'Bird'], key: { indices: [2, 1] }, targetTerm: 'Dog', questionSnippet: '' }
    expect(convertVariant(cb, 'mcq').key).toEqual({ index: 2 })
    expect(convertVariant(cb, 'true_false').question_text).toBe('The Bird is white')
  })
})

describe('convertVariant multi-answer sentence', () => {
  const sa: ConvertInput = { stem: 'The ___ is white', choices: [], key: { texts: ['Dog', 'Hound', 'Pup'] }, targetTerm: 'Dog', questionSnippet: '' }
  it('checkbox keeps every accepted answer as correct', () => {
    expect(convertVariant(sa, 'checkbox')).toMatchObject({ choices: ['Dog', 'Hound', 'Pup'], key: { indices: [0, 1, 2] } })
  })
  it('mcq/situational use the first answer; other answers are not distractors', () => {
    for (const t of ['mcq', 'situational'] as const) {
      expect(convertVariant(sa, t)).toMatchObject({ choices: ['Dog', 'None of the above'], key: { index: 0 } })
    }
  })
})
