import { describe, expect, it } from 'vitest'
import { memberInput, quizInput, roleSchema, subjectInput, topicInput } from './schemas'

const id = '550e8400-e29b-41d4-a716-446655440000'

describe('schemas', () => {
  it('roleSchema', () => {
    expect(roleSchema.safeParse('editor').success).toBe(true)
    expect(roleSchema.safeParse('admin').success).toBe(false)
  })
  it('subjectInput trims and bounds', () => {
    expect(subjectInput.parse({ title: '  Math ' }).title).toBe('Math')
    expect(subjectInput.safeParse({ title: '   ' }).success).toBe(false)
    expect(subjectInput.safeParse({ title: 'a'.repeat(121) }).success).toBe(false)
    expect(subjectInput.safeParse({ title: 'a', description: 'x'.repeat(2001) }).success).toBe(false)
  })
  it('topicInput', () => {
    expect(topicInput.safeParse({ subjectId: id, title: 'T' }).success).toBe(true)
    expect(topicInput.safeParse({ subjectId: 'nope', title: 'T' }).success).toBe(false)
  })
  it('quizInput allows null/missing topicId', () => {
    expect(quizInput.safeParse({ subjectId: id, title: 'Q' }).success).toBe(true)
    expect(quizInput.safeParse({ subjectId: id, topicId: null, title: 'Q' }).success).toBe(true)
    expect(quizInput.safeParse({ subjectId: id, topicId: 'x', title: 'Q' }).success).toBe(false)
    expect(quizInput.safeParse({ subjectId: id, title: 'a'.repeat(201) }).success).toBe(false)
  })
  it('memberInput', () => {
    expect(memberInput.safeParse({ subjectId: id, email: 'a@b.co', role: 'viewer' }).success).toBe(true)
    expect(memberInput.safeParse({ subjectId: id, email: 'bad', role: 'viewer' }).success).toBe(false)
    expect(memberInput.safeParse({ subjectId: id, email: 'a@b.co', role: 'x' }).success).toBe(false)
  })
})
