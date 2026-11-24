import { describe, expect, it } from 'vitest'
import { parseVersionParam } from './version-param'

describe('parseVersionParam', () => {
  it('decodes once', () => {
    expect(parseVersionParam('qa-v1%3Atest%3Amodel')).toBe('qa-v1:test:model')
    expect(parseVersionParam('a%2520b')).toBe('a%20b')
  })
  it('leaves plain values unchanged', () => expect(parseVersionParam('qa-v1:test:model')).toBe('qa-v1:test:model'))
  it('null on malformed or over 200 chars', () => {
    expect(parseVersionParam('%E0%A4%A')).toBeNull()
    expect(parseVersionParam('x'.repeat(201))).toBeNull()
  })
})
