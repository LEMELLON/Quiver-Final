import { describe, expect, it } from 'vitest'
import { markSegments, type Mark } from './marks'

const m = (id: string, snippet: string, kind: Mark['kind'] = 'source'): Mark => ({ id, kind, snippet })

describe('markSegments', () => {
  it('returns one plain segment without marks', () => {
    expect(markSegments('abc', [])).toEqual([{ text: 'abc' }])
    expect(markSegments('', [m('a', 'x')])).toEqual([])
  })

  it('marks the first case-insensitive, whitespace-tolerant match', () => {
    const a = m('a', 'the  dog\nIS white')
    expect(markSegments('Look: The Dog is white. The Dog is white.', [a])).toEqual([
      { text: 'Look: ' }, { text: 'The Dog is white', mark: a }, { text: '. The Dog is white.' },
    ])
  })

  it('treats regex characters literally and ignores empty or missing snippets', () => {
    const a = m('a', 'f(x)+1')
    expect(markSegments('so f(x)+1 holds', [a, m('b', '   '), m('c', ''), m('d', 'absent')])).toEqual([
      { text: 'so ' }, { text: 'f(x)+1', mark: a }, { text: ' holds' },
    ])
  })

  it('overlap: the earlier start wins and the rest of the later mark still shows', () => {
    const a = m('a', 'one two three')
    const b = m('b', 'three four', 'question')
    expect(markSegments('one two three four', [b, a])).toEqual([
      { text: 'one two three', mark: a }, { text: ' four', mark: b },
    ])
  })

  it('same start: the shorter mark wins, whatever the input order', () => {
    const long = m('l', 'The Dog is white')
    const short = m('s', 'The Dog', 'question')
    const expected = [{ text: 'The Dog', mark: short }, { text: ' is white', mark: long }]
    expect(markSegments('The Dog is white', [long, short])).toEqual(expected)
    expect(markSegments('The Dog is white', [short, long])).toEqual(expected)
  })
})

describe('markSegments nesting', () => {
  it('a mark fully inside another is rendered; the outer is split around it', () => {
    const outer = m('q', 'The Dog is white', 'question')
    const inner = m('a', 'Dog', 'answer')
    const expected = [{ text: 'The ', mark: outer }, { text: 'Dog', mark: inner }, { text: ' is white', mark: outer }]
    expect(markSegments('The Dog is white', [outer, inner])).toEqual(expected)
    expect(markSegments('The Dog is white', [inner, outer])).toEqual(expected)
  })
})

describe('markSegments edge cases', () => {
  it('matches across differing whitespace, first of two occurrences, and at text end', () => {
    expect(markSegments('a  b\n c x', [m('1', 'b c')]).map((s) => s.text)).toEqual(['a  ', 'b\n c', ' x'])
    const dup = markSegments('cat dog cat', [m('1', 'cat')])
    expect(dup.map((s) => [s.text, !!s.mark])).toEqual([['cat', true], [' dog cat', false]])
    expect(markSegments('see end', [m('1', 'end')]).map((s) => [s.text, !!s.mark])).toEqual([['see ', false], ['end', true]])
  })
})
