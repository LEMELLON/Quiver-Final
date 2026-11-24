import { blankInPlace } from '@quiver/ai-aqg'

export type VariantType = 'mcq' | 'true_false' | 'checkbox' | 'sentence' | 'situational'
export type StemStyle = 'blank' | 'predicate' | 'interrogative' | 'declarative' | 'scenario' | 'custom'
export type Key = { index?: number; indices?: number[]; texts?: string[] }
export type ConvertInput = { stem: string; choices: string[]; key: Key; targetTerm: string; questionSnippet: string }
export type Converted = { variant_type: VariantType; stem_style: StemStyle; question_text: string; choices: string[]; key: Key }

export const VARIANT_TYPES: VariantType[] = ['mcq', 'true_false', 'checkbox', 'sentence', 'situational']
export const TYPE_LABEL: Record<VariantType, string> = {
  mcq: 'MCQ', true_false: 'True/False', checkbox: 'Checkbox', sentence: 'Sentence', situational: 'Situational',
}

const BLANK = /_{3,}/
const SCENARIO = /^Scenario: ([\s\S]*)\nWhich term best applies\?$/
const ITT = /^Is it true that ([\s\S]*)\?$/
const ANSWER_TO = /^"[^"]*" is the answer to: ([\s\S]*)$/
const FILLER = 'None of the above'

const isTrueFalse = (c: string[]) => c.length === 2 && c[0] === 'True' && c[1] === 'False'

/** The answer text plus a choice list (>= 2) that contains it at `index`; `all` = every accepted sentence answer. For multi-key checkbox sources the FIRST listed correct index is used. */
function answerAndChoices({ choices, key, targetTerm }: ConvertInput) {
  if (isTrueFalse(choices)) return { answer: targetTerm, list: [targetTerm, FILLER], index: 0 }
  if (choices.length) {
    const index = Math.min(Math.max(key.index ?? key.indices?.[0] ?? 0, 0), choices.length - 1)
    return { answer: choices[index]!, list: choices.length > 1 ? choices : [...choices, FILLER], index }
  }
  const texts = key.texts?.length ? key.texts : [targetTerm]
  // Extra accepted answers are alternatives, never distractors: mcq-like targets keep only the first.
  return { answer: texts[0]!, list: [texts[0]!, FILLER], index: 0, all: texts.length > 1 ? texts : undefined }
}

/** Deterministic, offline type conversion; the answer always survives a round trip. */
export function convertVariant(src: ConvertInput, target: VariantType): Converted {
  const { answer, list, index, all } = answerAndChoices(src)
  let stem = src.stem.trim()
  stem = SCENARIO.exec(stem)?.[1] ?? ITT.exec(stem)?.[1] ?? ANSWER_TO.exec(stem)?.[1] ?? stem
  if (!BLANK.test(stem)) stem = blankInPlace(stem, answer) ?? stem
  const blanked = BLANK.test(stem)
  const style: StemStyle = blanked ? 'blank' : stem.endsWith('?') ? 'interrogative' : 'custom'

  switch (target) {
    case 'mcq':
      return { variant_type: target, stem_style: style, question_text: stem, choices: list, key: { index } }
    case 'checkbox':
      return { variant_type: target, stem_style: style, question_text: stem, choices: all ?? list, key: { indices: all ? all.map((_, i) => i) : [index] } }
    case 'sentence':
      return { variant_type: target, stem_style: style, question_text: stem, choices: [], key: { texts: [answer] } }
    case 'situational':
      return {
        variant_type: target, stem_style: 'scenario', choices: list, key: { index },
        question_text: `Scenario: ${src.questionSnippet.trim() || stem}\nWhich term best applies?`,
      }
    case 'true_false': {
      const base = { variant_type: target, choices: ['True', 'False'], key: { index: 0 } }
      return blanked
        ? { ...base, stem_style: 'declarative', question_text: stem.replace(BLANK, answer) }
        : { ...base, stem_style: 'declarative', question_text: stem.endsWith('?') ? `"${answer}" is the answer to: ${stem}` : stem }
    }
    default:
      return target satisfies never
  }
}

/** Overlay AI output on an offline conversion; the correct answer stays at its index. */
export function applyAssist(c: Converted, assist: { distractors: string[] } | { scenario: string }): Converted {
  if ('scenario' in assist) return { ...c, question_text: `Scenario: ${assist.scenario}\nWhich term best applies?` }
  if (c.variant_type !== 'mcq' && c.variant_type !== 'checkbox') return c
  const answer = c.choices[c.key.index ?? c.key.indices?.[0] ?? 0]
  if (answer === undefined) return c
  return { ...c, choices: [answer, ...assist.distractors], key: c.variant_type === 'mcq' ? { index: 0 } : { indices: [0] } }
}

/** Arguments for `upsert_variant_answer_key`; unset fields are stored as NULL, so send only the type's own key. */
export function keyArgs(type: VariantType, key: Key) {
  switch (type) {
    case 'sentence':
      return { p_expected_text_answers: (key.texts ?? []).map((t) => t.trim()).filter(Boolean) }
    case 'checkbox':
      return { p_correct_answer_indices: key.indices ?? [] }
    case 'mcq':
    case 'true_false':
    case 'situational':
      return { p_correct_answer_index: key.index ?? 0 }
    default:
      return type satisfies never
  }
}
