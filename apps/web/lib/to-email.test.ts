import { describe, expect, it } from 'vitest'
import { toEmail } from './to-email'

describe('toEmail', () => {
  it('maps usernames to quiver.local', () => {
    expect(toEmail('  Bob.Smith ')).toBe('bob.smith@quiver.local')
  })
  it('keeps real emails', () => {
    expect(toEmail(' A@B.com ')).toBe('a@b.com')
  })
  it('rejects invalid usernames', () => {
    expect(toEmail('ab')).toBeNull()
    expect(toEmail('bad name')).toBeNull()
  })
})
