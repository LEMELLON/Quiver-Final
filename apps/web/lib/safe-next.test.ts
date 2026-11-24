import { describe, expect, it } from 'vitest'
import { safeNext } from './safe-next'

describe('safeNext', () => {
  it('keeps same-origin paths', () => {
    expect(safeNext('/repo/x')).toBe('/repo/x')
    expect(safeNext('/maker/1?a=b')).toBe('/maker/1?a=b')
  })
  it.each(['//evil', 'https://evil.com', '/\\evil', '\\evil', 'evil', '', null, undefined, '/a\\b', '/\nx', '/\tevil.com', '/\nevil.com', '/\x00x'])(
    'rejects %j',
    (v) => expect(safeNext(v)).toBe('/repo'),
  )
})
